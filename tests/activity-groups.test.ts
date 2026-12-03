import { expect, it } from 'vitest';
import { activityGroups } from '../src/lib/activity-groups';
it('orders by the maximum over every member, including multi-project tasks, independent of row sort', () => {
  const groups = ['Empty','Older','Z newest','Unassigned'].map(title => ({id:title,title}));
  const rows = [{ groups:['Z newest'], time:1 }, {groups:['Older'],time:4}, {groups:['Z newest','Unassigned'],time:9}];
  for (const items of [rows, [...rows].reverse()]) {
    const ordered = activityGroups(groups, items, r => r.groups, r => r.time);
    expect(ordered.map(g => g.id)).toEqual(['Unassigned','Z newest','Older','Empty']);
    expect(ordered[1].items).toEqual(items.filter(r => r.groups.includes('Z newest')));
  }
});
