export const LEASE_MS = 65_000; // Three missed 20-second plugin heartbeats, plus jitter.
export type Light = 'live' | 'problem' | 'mixed';
export type Lights = { sessions: Record<string, Light>; tasks: Record<string, Light> };
type Report = { id: string; taskId: string | null; state: string; seenAt: Date };

/** No reports or a clean close means neutral, not a failed historical import. */
export function presenceLights(
  reports: Report[],
  parents: { id: string; parentId: string | null }[],
  now: number,
): Lights {
  const result: Lights = { sessions: {}, tasks: {} };
  const parent = new Map(parents.map((t) => [t.id, t.parentId]));
  for (const row of reports) {
    if (row.state === 'closed') continue;
    const fresh = now - row.seenAt.getTime() < LEASE_MS;
    const synced = row.state === 'synced';
    const sessionLight = fresh && synced ? 'live' : 'problem';
    if (result.sessions[row.id] !== 'problem') result.sessions[row.id] = sessionLight;

    // A fresh heartbeat confirms activity even when the transcript is behind.
    // Preserve the sync warning separately and propagate both through collapsed branches.
    const light: Light = fresh && !synced ? 'mixed' : sessionLight;
    let task = row.taskId;
    while (task && parent.has(task)) {
      const prev: Light | undefined = result.tasks[task];
      if (prev === light || prev === 'mixed') break;
      result.tasks[task] = prev ? 'mixed' : light;
      task = parent.get(task) ?? null;
    }
  }
  return result;
}
