export const LEASE_MS = 65_000; // Three missed 20-second plugin heartbeats, plus jitter.
export type Light = 'live' | 'problem';
export type Lights = {
  sessions: Record<string, Light>; // Sync health, for the session table.
  sync: Record<string, SyncSummary>;
  tasks: Record<string, 'live'>;
  sessionSeenAt: Record<string, number>;
  taskSeenAt: Record<string, number>;
  asOf: number;
};
export type SyncSummary = { state: 'synced' | 'queued' | 'failed' | 'conflict' | 'never'; cursor: number; confirmedAt: number | null; attemptedAt: number | null; lastError: string | null };
type Report = { id: string; taskId: string | null; state: string; seenAt: Date; sync?: SyncSummary | null };

export function sessionActivityLight(lights: Lights, id: string): 'live' | undefined {
  const seen = lights.sessionSeenAt[id];
  return seen !== undefined && lights.asOf - seen < LEASE_MS ? 'live' : undefined;
}

export function presenceLights(reports: Report[], parents: { id: string; parentId: string | null }[], now: number): Lights {
  const result: Lights = { sessions: {}, sync: {}, tasks: {}, sessionSeenAt: {}, taskSeenAt: {}, asOf: now };
  const parent = new Map(parents.map((t) => [t.id, t.parentId]));
  for (const row of reports) {
    if (row.sync) result.sync[row.id] = row.sync;
    else if (!result.sync[row.id]) result.sync[row.id] = { state: 'never', cursor: 0, confirmedAt: null, attemptedAt: null, lastError: null };
    if (row.state === 'closed') continue;
    const seen = row.seenAt.getTime();
    const fresh = now - seen < LEASE_MS;
    result.sessionSeenAt[row.id] = Math.max(result.sessionSeenAt[row.id] ?? -Infinity, seen);
    if (result.sessions[row.id] !== 'problem') result.sessions[row.id] = fresh && row.state === 'synced' ? 'live' : 'problem';
    let task = row.taskId;
    while (task && parent.has(task) && (result.taskSeenAt[task] ?? -Infinity) < seen) {
      result.taskSeenAt[task] = seen;
      if (fresh) result.tasks[task] = 'live';
      task = parent.get(task) ?? null;
    }
  }
  return result;
}
