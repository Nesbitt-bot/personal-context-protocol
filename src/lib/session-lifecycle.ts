import { and, eq, sql } from 'drizzle-orm';
import { createId } from './auth';
import { connectionSessions, sessions, tasks, events, messages } from './schema';
import { redactSecrets } from './ingest-export';
import { normalizeTitle } from './naming';
import { uniqueSessionTitle } from './session-store';
import { authorizeConnectionSession, type Connection } from './plugin-auth';
import { LifecycleError, type LifecycleTx, lockSession } from './session-writer-lock';

export type SessionIdentity = {native_id?: string; session_id?: string};

const provisional = (id: string) => `Codex #${id.slice(-8)}`;
const placeholder = (title: string) => /^(?:Codex session|New Session|Codex #[\da-f]{8})(?: \d+)?$/i.test(title);
const generated = (row: {title: string; generatedTitle: string | null}) =>
  row.title === row.generatedTitle || (!row.generatedTitle && (placeholder(row.title) || /^Codex: .+/.test(row.title)));

function requestTitle(text?: string) {
  if (!text) return;
  const title = normalizeTitle(redactSecrets(text).text);
  if (!title || placeholder(title) || /^<(environment_context|subagent_notification|permissions instructions|system-reminder|turn_aborted|user_instructions|pcp_context)[ >]/i.test(title)) return;
  return title;
}

export function needsPromptTitle(session: typeof sessions.$inferSelect) {
  return session.agentName === 'codex' && generated(session) && placeholder(session.title);
}

export function firstPromptTitle(prompts: Iterable<{role:string; content:string}>) {
  for (const prompt of prompts) {
    if (prompt.role !== 'user') continue;
    const title = requestTitle(prompt.content);
    if (title) return title.slice(0, 120);
  }
}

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
    const title = await uniqueSessionTitle(tx, provisional(id), { pairedTaskId: taskId });
    const common = {title, generatedTitle:title, externalKey:key, ownerUserId:instance.ownerUserId};
    await tx.insert(tasks).values({id:taskId,...common});
    [session] = await tx.insert(sessions).values({id,taskId,...common,sessionClass:'trusted',agentName:'codex',deviceId:instance.deviceId}).returning();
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
  let requested = requestTitle(metadata.title);
  if (!requested && needsPromptTitle(session)) {
    const prompts = await tx.select({role:messages.role, content:messages.content}).from(messages)
      .where(and(eq(messages.sessionId, id), eq(messages.role, 'user'))).orderBy(messages.ordinal);
    requested = firstPromptTitle(prompts);
    if (!requested && !session.title.startsWith(provisional(id))) requested = provisional(id);
  }
  const summary = metadata.summary?.trim().slice(0,4000);
  if (!requested && !summary) return session;

  let task: typeof tasks.$inferSelect | undefined;
  if (session.taskId) {
    const [linked] = await tx.select().from(tasks).where(eq(tasks.id,session.taskId)).for('update');
    const [count] = await tx.execute<{n:number}>(sql`SELECT count(*)::int AS n FROM sessions WHERE task_id=${session.taskId}`);
    if (linked && count.n === 1 && (!linked.externalKey || linked.externalKey === session.externalKey)) task = linked;
  }
  const titleAllowed = generated(session);
  const pairedTaskId = task && generated(task) ? task.id : undefined;
  const title = requested && (titleAllowed || pairedTaskId)
    ? await uniqueSessionTitle(tx, requested, {sessionId:id, pairedTaskId})
    : undefined;
  const summaryAllowed = session.contextSummary === session.generatedSummary || !session.contextSummary;
  const patch: Partial<typeof sessions.$inferInsert> = {};
  if (title && titleAllowed && title !== session.title) Object.assign(patch,{title,contextTitle:title,generatedTitle:title});
  if (summary && summaryAllowed && summary !== session.contextSummary) Object.assign(patch,{contextSummary:summary,generatedSummary:summary});
  if (Object.keys(patch).length) {
    await tx.update(sessions).set({...patch,updatedAt:new Date()}).where(eq(sessions.id,id));
    await tx.insert(events).values({id:createId('evt'),sessionId:id,action:'session.metadata_generated',actor,detailsJson:{fields:Object.keys(patch)}});
  }
  if (task) {
    const taskPatch: Partial<typeof tasks.$inferInsert> = {};
    if (title && pairedTaskId && title !== task.title) Object.assign(taskPatch,{title,generatedTitle:title});
    if (summary && summary !== task.description && (!task.description || task.description === task.generatedDescription)) Object.assign(taskPatch,{description:summary,generatedDescription:summary});
    if (Object.keys(taskPatch).length) {
      await tx.execute(sql`SELECT set_config('pcp.actor',${actor},true)`);
      await tx.update(tasks).set({...taskPatch,updatedAt:new Date()}).where(eq(tasks.id,task.id));
    }
  }
  return lockSession(tx,id);
}
