'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { uiAuthHeaders } from '@/lib/client-auth';
import type { Connection, Light, Lights } from '@/lib/presence';

const empty: Lights = { sessions: {}, connection: {}, sync: {}, tasks: {}, sessionSeenAt: {}, taskSeenAt: {}, asOf: 0 };
const Presence = createContext(empty);
const POLL_MS = 5_000;

/** One lightweight poll per page, independent of task drafts and the transcript. */
export function PresenceProvider({ children }: { children: ReactNode }) {
  const [lights, setLights] = useState(empty);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let pending: AbortController | undefined;
    async function refresh() {
      if (pending) return;
      const controller = new AbortController();
      pending = controller;
      const timeout = window.setTimeout(() => controller.abort(), POLL_MS - 500);
      try {
        const res = await fetch('/api/v1/presence', {
          headers: uiAuthHeaders(),
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) throw Error('Unavailable');
        const data: Lights = await res.json();
        if (pending === controller) {
          setLights(data);
          setUnavailable(false);
        }
      } catch {
        if (pending === controller) {
          setLights(empty);
          setUnavailable(true);
        }
      } finally {
        clearTimeout(timeout);
        pending = undefined;
      }
    }
    function resume() {
      if (!document.hidden) void refresh();
    }
    void refresh();
    const timer = window.setInterval(refresh, POLL_MS);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', resume);
      pending?.abort();
      pending = undefined;
    };
  }, []);
  return (
    <Presence.Provider value={lights}>
      {unavailable && (
        <p role="status" className="text-center text-xs text-amber-700">
          Live activity unavailable: presence refresh failed. Retrying in 5 seconds.
        </p>
      )}
      {children}
    </Presence.Provider>
  );
}

export function useLights() {
  return useContext(Presence);
}
export function PresenceLight({ state, task = false }: { state?: Light; task?: boolean }) {
  if (!state) return null;
  const label = state === 'problem' ? 'Out of sync or heartbeat lost' : 'Live activity';
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`pcp-light ${state === 'problem' ? 'pcp-problem' : task ? 'pcp-task-live' : 'pcp-session-live'}`}
    />
  );
}

const connectionLabels: Record<Connection, string> = {
  working: 'Working', idle: 'Idle', connected: 'Connected', lost: 'Connection lost', closed: 'Closed',
};

export function SessionConnectionStatus({ connection }: { connection?: Connection }) {
  if (!connection) return null;
  return <span className={`text-xs ${connection === 'lost' ? 'text-rose-700 dark:text-rose-300' : 'text-slate-600 dark:text-slate-300'}`}>
    {connectionLabels[connection]}
  </span>;
}
