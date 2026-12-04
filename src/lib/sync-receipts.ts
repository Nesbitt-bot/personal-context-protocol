import { db } from '@/lib/db';
import { syncReceipts } from '@/lib/schema';

export const SYNC_STATES = ['synced', 'queued', 'failed', 'conflict', 'never'] as const;
export type SyncState = typeof SYNC_STATES[number];

export async function upsertSyncReceipt(input: {
  snapshotHash?: string | null;
  sessionId: string;
  sourceKey: string;
  provider: string;
  deviceId?: string | null;
  sourceFingerprint?: string | null;
  sourceUpdatedAt?: Date | null;
  cursor?: number;
  state: SyncState;
  lastError?: string | null;
  deploymentVersion?: string | null;
  now?: Date;
}, executor: Pick<typeof db, 'insert'> = db) {
  const now = input.now ?? new Date();
  const confirmedAt = input.state === 'synced' ? now : null;
  const [row] = await executor.insert(syncReceipts).values({
    sessionId: input.sessionId,
    snapshotHash: input.snapshotHash ?? null,
    sourceKey: input.sourceKey,
    provider: input.provider,
    deviceId: input.deviceId ?? null,
    sourceFingerprint: input.sourceFingerprint ?? null,
    sourceUpdatedAt: input.sourceUpdatedAt ?? null,
    cursor: input.cursor ?? 0,
    state: input.state,
    lastError: input.lastError ?? null,
    attemptedAt: now,
    confirmedAt,
    deploymentVersion: input.deploymentVersion ?? null,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: syncReceipts.sessionId,
    set: {
      snapshotHash: input.snapshotHash ?? null,
      sourceKey: input.sourceKey,
      provider: input.provider,
      deviceId: input.deviceId ?? null,
      sourceFingerprint: input.sourceFingerprint ?? null,
      sourceUpdatedAt: input.sourceUpdatedAt ?? null,
      cursor: input.cursor ?? 0,
      state: input.state,
      lastError: input.lastError ?? null,
      attemptedAt: now,
      confirmedAt,
      deploymentVersion: input.deploymentVersion ?? null,
      updatedAt: now,
    },
  }).returning();
  return row;
}

export function syncReceiptJson(row: typeof syncReceipts.$inferSelect | null | undefined) {
  if (!row) return { state: 'never' as const, cursor: 0, confirmed_at: null, attempted_at: null, last_error: null };
  return {
    state: row.state as SyncState,
    provider: row.provider,
    device_id: row.deviceId,
    source_fingerprint: row.sourceFingerprint,
    source_updated_at: row.sourceUpdatedAt,
    cursor: row.cursor,
    attempted_at: row.attemptedAt,
    confirmed_at: row.confirmedAt,
    last_error: row.lastError,
    deployment_version: row.deploymentVersion,
  };
}
