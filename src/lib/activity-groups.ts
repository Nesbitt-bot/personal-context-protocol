/** Order groups by their newest member. Preserve member order (including manual task sorts). */
export function activityGroups<T>(definitions: { id: string; title: string }[], items: T[], keys: (item: T) => string[], activity: (item: T) => number) {
  const groups = new Map(definitions.map(group => [group.id, { ...group, items: [] as T[], latest: -Infinity }]));
  for (const item of items) {
    for (const id of keys(item)) {
      const group = groups.get(id);
      if (!group) continue;
      group.items.push(item);
      group.latest = Math.max(group.latest, activity(item));
    }
  }
  return [...groups.values()].sort((a, b) => b.latest - a.latest || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}
