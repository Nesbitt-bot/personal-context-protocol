'use client';

import { useSyncExternalStore } from 'react';
import { relativeTime } from '@/lib/relative-time';

// Share one clock across the board and drawer. Only changed labels re-render.
const listeners = new Set<() => void>();
let timer: number;
function tick() {
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  if (!listeners.size) {
    timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    }
  };
}

export function LiveTime({ value, fallback = 'never' }: { value?: string | null; fallback?: string }) {
  const label = useSyncExternalStore(subscribe, () => relativeTime(value, Date.now(), fallback), () => fallback);
  return <time dateTime={value ?? undefined} className="whitespace-nowrap tabular-nums">{label}</time>;
}
