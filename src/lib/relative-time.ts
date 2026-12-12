/** Elapsed whole units only. A clock slightly ahead of ours starts at zero. */
export function relativeTime(value: string | null | undefined, now: number, fallback = 'never'): string {
  const then = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(then)) return fallback;
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}
