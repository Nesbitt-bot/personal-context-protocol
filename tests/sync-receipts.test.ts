import { describe, expect, it } from 'vitest';
import { syncReceiptJson } from '../src/lib/sync-receipts';

describe('sync receipt contract', () => {
  it('returns a neutral never state when no confirmed receipt exists', () => {
    expect(syncReceiptJson(undefined)).toEqual({
      state: 'never', cursor: 0, confirmed_at: null, attempted_at: null, last_error: null,
    });
  });

  it('exposes confirmation metadata without transcript content', () => {
    const row = {
      sessionId: 'ses_1', sourceKey: 'dev:codex:thread', provider: 'codex', deviceId: 'dev',
      sourceFingerprint: '10:20', sourceUpdatedAt: new Date('2026-12-03T18:00:00Z'), cursor: 10,
      state: 'synced', lastError: null, attemptedAt: new Date('2026-12-03T18:01:00Z'),
      confirmedAt: new Date('2026-12-03T18:01:00Z'), deploymentVersion: '0.4.12', updatedAt: new Date('2026-12-03T18:01:00Z'),
    } as never;
    expect(syncReceiptJson(row)).toMatchObject({
      state: 'synced', provider: 'codex', device_id: 'dev', source_fingerprint: '10:20', cursor: 10,
    });
    expect(syncReceiptJson(row)).not.toHaveProperty('content');
  });
});
