export const LEASE_MS = 65_000; // Also supports older reporters sending every 20 seconds.
export type Light = 'live' | 'problem';
export type Connection = 'working' | 'idle' | 'connected' | 'lost' | 'closed';
export type Lights = {
  sessions: Record<string, Light>; // Sync health, for the session table.
  connection: Record<string, Connection>;
  sync: Record<string, SyncSummary>;
  tasks: Record<string, 'live'>;
  sessionSeenAt: Record<string, number>;
  taskSeenAt: Record<string, number>;
  asOf: number;
};
export type SyncSummary = { state: 'synced' | 'queued' | 'failed' | 'conflict' | 'never'; cursor: number; confirmedAt: number | null; attemptedAt: number | null; lastError: string | null };
type Report = { id: string; taskId: string | null; state: string; seenAt: Date; activity?: 'working' | 'idle' | null; sync?: SyncSummary | null };

export function sessionActivityLight(lights: Lights, id: string): 'live' | undefined {
  const seen = lights.sessionSeenAt[id];
  return seen !== undefined && lights.asOf - seen < LEASE_MS ? 'live' : undefined;
}

export function presenceLights(reports: Report[], parents: { id: string; parentId: string | null }[], now: number): Lights {
  const result: Lights = { sessions: {}, connection: {}, sync: {}, tasks: {}, sessionSeenAt: {}, taskSeenAt: {}, asOf: now };
  const rank: Record<Connection, number> = { closed: 0, lost: 0, connected: 1, idle: 2, working: 3 };
  const connectionSeen = new Map<string, number>();
  const parent = new Map(parents.map((t) => [t.id, t.parentId]));
  for (const row of reports) {
    if (row.sync) result.sync[row.id] = row.sync;
    else if (!result.sync[row.id]) result.sync[row.id] = { state: 'never', cursor: 0, confirmedAt: null, attemptedAt: null, lastError: null };
    const seen = row.seenAt.getTime();
    const fresh = now - seen < LEASE_MS;
    const connection = row.state === 'closed' ? 'closed' : fresh ? row.activity ?? 'connected' : 'lost';
    const previous = result.connection[row.id];
    if (!previous || rank[connection] > rank[previous] || (rank[connection] === rank[previous] && seen > (connectionSeen.get(row.id) ?? -Infinity))) {
      result.connection[row.id] = connection;
      connectionSeen.set(row.id, seen);
    }
    if (row.state === 'closed') continue;
    if (!fresh || row.state !== 'synced') result.sessions[row.id] = 'problem';
    // Idle renews the connection, not the activity of this task or its ancestors.
    // Legacy reporters without an activity field still use heartbeat freshness.
    if (row.activity === 'idle') continue;
    result.sessionSeenAt[row.id] = Math.max(result.sessionSeenAt[row.id] ?? -Infinity, seen);
    if (result.sessions[row.id] !== 'problem') result.sessions[row.id] = 'live';
    let task = row.taskId;
    while (task && parent.has(task) && (result.taskSeenAt[task] ?? -Infinity) < seen) {
      result.taskSeenAt[task] = seen;
      if (fresh) result.tasks[task] = 'live';
      task = parent.get(task) ?? null;
    }
  }
  return result;
}
