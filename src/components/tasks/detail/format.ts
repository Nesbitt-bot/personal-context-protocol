/**
 * Small display helpers for the task detail page. Pure functions, no React.
 */

/** Value for a native <input type="date"> from an ISO-8601 timestamp (UTC date). */
export function toDateInputValue(iso: string | null): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

/** ISO-8601 UTC timestamp to submit as `due_at` for a date-only input value. */
export function fromDateInputValue(value: string): string {
  return new Date(`${value}T23:59:59.000Z`).toISOString();
}
