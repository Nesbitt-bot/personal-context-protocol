import { it, expect } from 'vitest';
import { LEASE_MS, presenceLights, sessionActivityLight } from '../src/lib/presence';
const now = 100_000;
const tree = [{ id: 'child', parentId: 'root' }, { id: 'root', parentId: null }];
const report = (state: string, age = 0, id = 'session') => ({ id, taskId: 'child', state, seenAt: new Date(now - age) });

it('keeps sync warnings on sessions and only shows fresh activity on tasks and the dashboard', () => {
  for (const state of ['synced', 'unsynced']) {
    for (const age of [LEASE_MS - 1, LEASE_MS]) {
      const fresh = age < LEASE_MS;
      const result = presenceLights([report(state, age)], tree, now);
      expect(result.sessions.session).toBe(fresh && state === 'synced' ? 'live' : 'problem');
      expect(sessionActivityLight(result, 'session')).toBe(fresh ? 'live' : undefined);
    expect(result.tasks).toEqual(fresh ? { child: 'live', root: 'live' } : {});
    expect(result.sync.session.state).toBe('never');
      expect(result.taskSeenAt.root).toBe(now - age);
    }
  }
});
it('preserves latest heartbeat, sync warnings and live ancestors regardless of report order', () => {
  const reports = [report('synced'), report('unsynced', LEASE_MS), report('closed', 0, 'other')];
  for (const rows of [reports, [...reports].reverse()]) {
    const result = presenceLights(rows, tree, now);
    expect(result.sessions).toEqual({ session: 'problem' });
    expect(result.sessionSeenAt).toEqual({ session: now });
    expect(result.taskSeenAt.root).toBe(now);
    expect(result.tasks.root).toBe('live');
  }
  expect(presenceLights(reports, [], now).taskSeenAt).toEqual({});
  expect(presenceLights(reports, [{ id: 'child', parentId: 'child' }], now).tasks.child).toBe('live');
});
