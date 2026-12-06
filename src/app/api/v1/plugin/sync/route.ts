import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/lib/db';
import { sessions, tasks, events, messageSyncKeys, messages, connectionSessions, pluginInstances } from '@/lib/schema';
import { authenticatePlugin, authorizeConnectionSession, pluginError } from '@/lib/plugin-auth';
import { pluginConfigSchema } from '@/lib/plugin-contract';
import { createId } from '@/lib/auth';
import { mergeSessionMessages } from '@/lib/sync-store';
import { lastImportOrdinal } from '@/lib/import-receipts';
import { mergeMessagesSchema } from '@/lib/project-validations';
import { upsertSyncReceipt, syncReceiptJson } from '@/lib/sync-receipts';

export const dynamic = 'force-dynamic';
const bodySchema = z.object({ native_id: z.string().uuid().optional(), session_id: z.string().min(1).optional(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  messages: mergeMessagesSchema.shape.messages.min(0),
  expected_hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  expected_ids: z.array(z.string().min(1).max(200)).min(1).max(20000).optional(),
}).strict().refine(body => Boolean(body.expected_ids) === Boolean(body.expected_hash) && (!body.expected_ids || body.messages.length === 0));
export async function POST(request: NextRequest) {
  const instance = await authenticatePlugin(request);
  if (!instance) return pluginError('INSTANCE_CREDENTIAL_REJECTED', 401);
  if (instance.purpose !== 'upload') return pluginError('UPLOAD_PURPOSE_REQUIRED', 403);
  if (!pluginConfigSchema.parse(instance.desiredConfig).sync_enabled) return pluginError('SYNC_DISABLED', 409);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return pluginError('INVALID_TRANSCRIPT_BATCH', 400);
  const b = parsed.data;
  if (!instance.scopeSessionId && !b.native_id) return pluginError('NATIVE_ID_REQUIRED', 400);
  if (b.session_id && b.session_id !== instance.scopeSessionId) return pluginError('SESSION_OUTSIDE_CONNECTION_SCOPE', 403);
  const localKey = `${instance.deviceId}:codex:${b.native_id}`;
  let key = localKey;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
    const [binding] = await tx.select().from(connectionSessions).where(and(eq(connectionSessions.instanceId, instance.id), eq(connectionSessions.localKey, localKey))).limit(1);
    const target = instance.scopeSessionId || binding?.sessionId;
    let [session] = await tx.select().from(sessions).where(target ? eq(sessions.id, target) : eq(sessions.externalKey, key)).for('update');
    if (target && !session) return pluginError('SESSION_NOT_FOUND', 404);
    if (!session) {
      const taskId = createId('tsk'), sessionId = createId('ses');
      await tx.insert(tasks).values({ id: taskId, title: 'Codex session', ownerUserId: instance.ownerUserId });
      [session] = await tx.insert(sessions).values({ id: sessionId, taskId, title: 'Codex session', externalKey: key,
        ownerUserId: instance.ownerUserId, sessionClass: 'trusted', agentName: 'codex', deviceId: instance.deviceId }).returning();
      await tx.insert(connectionSessions).values({ instanceId: instance.id, sessionId, purpose: 'upload', localKey });
      await tx.insert(events).values({ id: createId('evt'), sessionId, action: 'session.created', actor: `plugin:${instance.id}` });
    }
    // Even an administrator's instance credential has only its owner's scope.
    if (!await authorizeConnectionSession(instance, session, 'upload', tx)) return pluginError('SESSION_OUTSIDE_CONNECTION_SCOPE', 403);
    key = session.externalKey || session.id;
    const recorded = await tx.select().from(messages).where(eq(messages.sessionId, session.id));
    const aliases = await tx.select().from(messageSyncKeys).where(eq(messageSyncKeys.sessionId, session.id));
    const byId = new Map(recorded.map(row => [row.id, row]));
    const byExternal = new Map(recorded.filter(row => row.externalMessageId).map(row => [row.externalMessageId!, row]));
    for (const alias of aliases) { const row = byId.get(alias.messageId); if (row) byExternal.set(alias.externalId, row); }
    const incoming = new Map<string, string>();
    const collision = b.messages.some(message => {
      const row = byExternal.get(message.external_id);
      const shape = JSON.stringify([message.role, message.content]);
      const duplicate = incoming.has(message.external_id) && incoming.get(message.external_id) !== shape;
      incoming.set(message.external_id, shape);
      return duplicate || (row && (row.role !== message.role || row.content !== message.content));
    });
    if (collision) {
      await upsertSyncReceipt({sessionId:session.id,sourceKey:key,provider:'codex',deviceId:instance.deviceId,
        state:'conflict',lastError:'MESSAGE_ID_CONTENT_CONFLICT'},tx);
      return pluginError('MESSAGE_ID_CONTENT_CONFLICT',409);
    }
    const merged = await mergeSessionMessages(session.id, b.messages, instance.deviceId, `plugin:${instance.id}`, new Date(), tx);
    if (!merged.ok) return pluginError(merged.code, merged.status);
    let verified = false;
    if (b.expected_ids) {
      const aliases = await tx.select({ id: messageSyncKeys.externalId }).from(messageSyncKeys).where(eq(messageSyncKeys.sessionId, session.id));
      const originals = await tx.select({ id: messages.externalMessageId }).from(messages).where(eq(messages.sessionId, session.id));
      const present = new Set([...aliases, ...originals].map(x => x.id));
      const expected = b.expected_ids.map(id => { const row = byExternal.get(id); return row ? [id, row.role, row.content] : null; });
      verified = b.expected_ids.every(id => present.has(id)) && createHash('sha256').update(JSON.stringify(expected)).digest('hex') === b.expected_hash;
    }
    const snapshot = verified ? await tx.select({ role: messages.role, content: messages.content, ordinal: messages.ordinal }).from(messages).where(eq(messages.sessionId, session.id)).orderBy(asc(messages.ordinal)) : null;
    const snapshotHash = snapshot ? createHash('sha256').update(JSON.stringify(snapshot)).digest('hex') : null;
    const mismatch = Boolean(b.expected_ids && !verified);
    const receipt = await upsertSyncReceipt({ sessionId: session.id, sourceKey: key, provider: 'codex', deviceId: instance.deviceId,
      sourceFingerprint: b.fingerprint, snapshotHash, cursor: await lastImportOrdinal(tx, session.id),
      state: mismatch ? 'failed' : verified ? 'synced' : 'queued', lastError: mismatch ? 'REMOTE_TRANSCRIPT_MISMATCH' : null }, tx);
    if (mismatch) return pluginError('REMOTE_TRANSCRIPT_MISMATCH', 409);
    if (verified) await tx.update(pluginInstances).set({ lastConfirmedSyncAt: new Date() }).where(eq(pluginInstances.id, instance.id));
    return NextResponse.json({ session_id: session.id, external_key: key, verified, appended: merged.appended, sync: syncReceiptJson(receipt) });
  });
}
