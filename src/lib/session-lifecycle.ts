import { and, eq, sql } from 'drizzle-orm';
import { createId } from './auth';
import { connectionSessions, sessions, tasks, events } from './schema';
import { authorizeConnectionSession, type Connection } from './plugin-auth';
import { LifecycleError, type LifecycleTx, lockSession } from './session-writer-lock';

export type SessionIdentity = {native_id?: string; session_id?: string};
export async function resolveLifecycleSession(tx: LifecycleTx, instance: Connection, body: SessionIdentity, create = false, ending = false) {
  if (instance.purpose !== 'upload') throw new LifecycleError('UPLOAD_PURPOSE_REQUIRED',403);
  if (!instance.scopeSessionId && !body.native_id) throw new LifecycleError('NATIVE_ID_REQUIRED',400);
  if (body.session_id && body.session_id !== instance.scopeSessionId) throw new LifecycleError('SESSION_OUTSIDE_CONNECTION_SCOPE',403);
  const key = `${instance.deviceId}:codex:${body.native_id}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
  const [binding] = await tx.select().from(connectionSessions).where(and(eq(connectionSessions.instanceId,instance.id),eq(connectionSessions.localKey,key),eq(connectionSessions.purpose,'upload'))).limit(1);
  const target = instance.scopeSessionId || binding?.sessionId;
  let [session] = await tx.select().from(sessions).where(target ? eq(sessions.id,target) : eq(sessions.externalKey,key)).for('update');
  if (!session && !target && create) {
    const taskId = createId('tsk'), id = createId('ses');
    await tx.insert(tasks).values({id:taskId,title:'Codex session',generatedTitle:'Codex session',externalKey:key,ownerUserId:instance.ownerUserId});
    [session] = await tx.insert(sessions).values({id,taskId,title:'Codex session',generatedTitle:'Codex session',externalKey:key,ownerUserId:instance.ownerUserId,sessionClass:'trusted',agentName:'codex',deviceId:instance.deviceId}).returning();
    await tx.insert(connectionSessions).values({instanceId:instance.id,sessionId:id,purpose:'upload',localKey:key});
    await tx.insert(events).values({id:createId('evt'),sessionId:id,action:'session.created',actor:`plugin:${instance.id}`});
  }
  if (!session || !await authorizeConnectionSession(instance,session,'upload',tx)) throw new LifecycleError('SESSION_OUTSIDE_CONNECTION_SCOPE',403);
  if (!ending && session.mode === 'locked') throw new LifecycleError('SESSION_READ_ONLY');
  return session;
}

/** Automatic naming follows only generated values; human and consolidated task names survive sync. */
export async function updateLifecycleMetadata(tx: LifecycleTx, id: string, metadata: {title?: string; summary?: string}, actor: string) {
  const session = await lockSession(tx,id);
  const title = metadata.title?.trim().replace(/\s+/g,' ').slice(0,200);
  const summary = metadata.summary?.trim().slice(0,4000);
  const generic = (v: string) => /^(Codex session|Codex: .+|New Session(?: \d+)?)$/.test(v);
  const titleAllowed = session.title === session.generatedTitle || (!session.generatedTitle && generic(session.title));
  const summaryAllowed = session.contextSummary === session.generatedSummary || !session.contextSummary;
  const patch: Partial<typeof sessions.$inferInsert> = {};
  if (title && titleAllowed && title !== session.title) Object.assign(patch,{title,contextTitle:title,generatedTitle:title});
  if (summary && summaryAllowed && summary !== session.contextSummary) Object.assign(patch,{contextSummary:summary,generatedSummary:summary});
  if (Object.keys(patch).length) {
    await tx.update(sessions).set({...patch,updatedAt:new Date()}).where(eq(sessions.id,id));
    await tx.insert(events).values({id:createId('evt'),sessionId:id,action:'session.metadata_generated',actor,detailsJson:{fields:Object.keys(patch)}});
  }
  if (session.taskId) {
    const [task] = await tx.select().from(tasks).where(eq(tasks.id,session.taskId)).for('update');
    const [count] = await tx.execute<{n:number}>(sql`SELECT count(*)::int AS n FROM sessions WHERE task_id=${session.taskId}`);
    if (task && count.n === 1 && (!task.externalKey || task.externalKey === session.externalKey)) {
      const taskPatch: Partial<typeof tasks.$inferInsert> = {};
      if (title && (task.title === task.generatedTitle || (!task.generatedTitle && generic(task.title)))) Object.assign(taskPatch,{title,generatedTitle:title});
      if (summary && (!task.description || task.description === task.generatedDescription)) Object.assign(taskPatch,{description:summary,generatedDescription:summary});
      if (Object.keys(taskPatch).length && (taskPatch.title !== task.title || taskPatch.description !== task.description)) {
        await tx.execute(sql`SELECT set_config('pcp.actor',${actor},true)`);
        await tx.update(tasks).set({...taskPatch,updatedAt:new Date()}).where(eq(tasks.id,task.id));
      }
    }
  }
  return lockSession(tx,id);
}
