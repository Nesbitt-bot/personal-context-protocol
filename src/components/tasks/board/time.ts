/** `yyyy-MM-dd` value for a date input, or '' when unset. */
export function dueDateInput(iso: string | null): string {
  if (!iso) return '';
  const match = /^\d{4}-\d{2}-\d{2}/.exec(iso);
  return match ? match[0] : '';
}

/** Convert a `yyyy-MM-dd` input value into the ISO-8601 datetime the API expects. */
export function toDueIso(date: string): string {
  return `${date}T00:00:00.000Z`;
}
