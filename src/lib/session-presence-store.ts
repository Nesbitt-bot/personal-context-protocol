import { and, eq, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './db';
import { sessionPresence, syncReceipts } from './schema';

export const completionId = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:-]+$/);
export const presenceReport = z.object({
  run: z.string().uuid(),
  start: z.boolean(),
  state: z.enum(['synced', 'unsynced', 'closed']),
  activity: z.enum(['working', 'idle']).optional(),
});
export const validLease = (report: z.infer<typeof presenceReport>) => !(report.start && report.state === 'closed');

type Report = {
  reporter: 'codex' | 'opencode';
  lease?: z.infer<typeof presenceReport>;
  completions: string[];
  // Bound clients can claim sync only for the revision acknowledged by PCP.
  sourceFingerprint?: string;
  verifyReceipt?: boolean;
};

export async function recordSessionPresence(sessionId: string, report: Report) {
  return db.transaction(async tx => {
    const { lease, reporter } = report;
    let leaseAccepted = true;
    if (lease) {
      let state = lease.state;
      if (report.verifyReceipt && state === 'synced') {
        const [receipt] = await tx.select({ fingerprint: syncReceipts.sourceFingerprint }).from(syncReceipts)
          .where(and(eq(syncReceipts.sessionId, sessionId), eq(syncReceipts.state, 'synced')));
        if (!report.sourceFingerprint || receipt?.fingerprint !== report.sourceFingerprint) state = 'unsynced';
      }
      const set = { runId: lease.run, state, activity: lease.activity ?? null, seenAt: sql`now()`, expiredAt: null };
      const changed = lease.start
        ? await tx.insert(sessionPresence).values({ sessionId, reporter, ...set }).onConflictDoUpdate({
          target: [sessionPresence.sessionId, sessionPresence.reporter], set,
          where: or(ne(sessionPresence.runId, lease.run), ne(sessionPresence.state, 'closed')),
        }).returning({ id: sessionPresence.sessionId })
        : await tx.update(sessionPresence).set(set).where(and(
          eq(sessionPresence.sessionId, sessionId), eq(sessionPresence.reporter, reporter),
          eq(sessionPresence.runId, lease.run), ne(sessionPresence.state, 'closed'),
        )).returning({ id: sessionPresence.sessionId });
      leaseAccepted = Boolean(changed.length);
    }
    // Logical turn completion is idempotent and can be replayed even after a lease ends.
    for (const id of report.completions) {
      await tx.execute(sql`WITH recorded AS (
        INSERT INTO notification_completions (session_id, reporter, completion_id) VALUES (${sessionId}, ${reporter}, ${id})
        ON CONFLICT DO NOTHING RETURNING session_id
      ) SELECT pcp_queue_notification('session.completed', session_id) FROM recorded`);
    }
    return leaseAccepted;
  });
}
