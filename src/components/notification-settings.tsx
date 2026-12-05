'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { uiAuthHeaders } from '@/lib/client-auth';
import { notificationEvents, type NotificationEvent, type NotificationHistoryRow, type NotificationSettings } from '@/lib/notification-types';

const HISTORY_BUTTON = 'rounded-md border border-slate-200 px-3 py-1.5 text-sm disabled:opacity-40 dark:border-slate-700 dark:text-slate-200';

const STATUS_STYLE: Record<NotificationHistoryRow['status'], string> = {
  sent: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  retrying: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  failed: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300',
  skipped: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
};

export function NotificationSettingsPanel() {
  const [configured, setConfigured] = useState(false);
  const [subscriptions, setSubscriptions] = useState<NotificationEvent[]>([]);
  const [deviceKey, setDeviceKey] = useState('');
  const [history, setHistory] = useState<NotificationHistoryRow[]>([]);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState('');
  const historyScroll = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    async function loadHistory() {
      setHistoryLoading(true);
      setHistoryError('');
      const params = new URLSearchParams({ limit: '20' });
      const before = cursors.at(-1);
      if (before) params.set('before', before);
      try {
        const response = await fetch(`/api/v1/notifications/history?${params}`, {
          headers: uiAuthHeaders(), cache: 'no-store', signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not load notification history.');
        if (controller.signal.aborted) return;
        setHistory(result.history);
        setNextCursor(result.next_cursor);
        if (historyScroll.current) historyScroll.current.scrollTop = 0;
      } catch (failure) {
        if (controller.signal.aborted) return;
        setHistoryError(failure instanceof Error ? failure.message : 'Could not load notification history.');
        setHistory([]);
        setNextCursor(null);
      } finally {
        if (!controller.signal.aborted) setHistoryLoading(false);
      }
    }
    void loadHistory();
    return () => controller.abort();
  }, [cursors]);

  function refreshHistory() {
    setCursors([null]);
  }

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/v1/notifications', { headers: uiAuthHeaders(), signal: controller.signal });
        if (!response.ok) throw new Error('Could not load notification settings.');
        const settings: NotificationSettings = await response.json();
        setConfigured(settings.configured);
        setSubscriptions(settings.subscriptions);
        setLoaded(true);
      } catch {
        if (!controller.signal.aborted) setError('Could not load notification settings. Reload the page to try again.');
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  async function update(method: 'PUT' | 'DELETE' | 'POST') {
    setBusy(true);
    setStatus('');
    setError('');
    try {
      const response = await fetch(`/api/v1/notifications${method === 'POST' ? '/test' : ''}`, {
        method, headers: { 'Content-Type': 'application/json', ...uiAuthHeaders() },
        body: method === 'PUT' ? JSON.stringify({ device_key: deviceKey.trim() || undefined, subscriptions }) : undefined,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update notifications.');
      if (method === 'POST') {
        if (!result.sent) throw new Error('Test notification failed.');
        setStatus('Test notification sent. Bark accepted the request.');
      } else {
        setDeviceKey('');
        setConfigured(result.configured);
        setSubscriptions(result.subscriptions);
        setStatus(method === 'PUT' ? 'Notification settings saved.' : 'Bark device removed.');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update notifications.');
    } finally {
      if (method === 'POST') refreshHistory();
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void update('PUT');
  }

  return (
    <section aria-labelledby="notification-settings-heading" className="rounded-md border border-slate-200 bg-white p-5 shadow-soft dark:border-slate-800 dark:bg-slate-900">
      <h2 id="notification-settings-heading" className="mb-2 text-lg font-semibold text-slate-950 dark:text-white">Bark notifications</h2>
      <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">Get silent pushes about sessions and tasks you can access in PCP.</p>
      {error && <p role="alert" className="mb-3 text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {status && <p role="status" className="mb-3 text-sm text-emerald-700 dark:text-emerald-300">{status}</p>}
      {loaded && <form onSubmit={save}>
        <fieldset disabled={busy} className="space-y-4">
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">
            {configured ? 'Replace Bark device key' : 'Bark device key'}
            <input type="password" autoComplete="off" value={deviceKey} maxLength={128} required={!configured}
              onChange={event => setDeviceKey(event.target.value)} placeholder={configured ? 'A device key is saved' : 'Copy the key from the Bark app'}
              className="mt-1 w-full rounded-md border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
          </label>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">Subscribed events</legend>
            {notificationEvents.map(([id, label]) => (
              <label key={id} className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
                <input className="mt-0.5 accent-sky-600" type="checkbox" checked={subscriptions.includes(id)} onChange={event => {
                  const checked = event.target.checked;
                  setSubscriptions(current => checked ? [...current, id] : current.filter(value => value !== id));
                }} />
                <span>{label}{id === 'task.updated' && <span className="block text-xs text-slate-500 dark:text-slate-400">Deadline, importance, stage, description, expected turns, or projects</span>}</span>
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-2 text-sm">
            <button type="submit" className="rounded-md bg-slate-950 px-4 py-2 font-medium text-white disabled:opacity-50 dark:bg-sky-400 dark:text-slate-950">Save notifications</button>
            {configured && <>
              <button type="button" onClick={() => void update('POST')} className="rounded-md border border-slate-200 px-4 py-2 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200">Send test</button>
              <button type="button" onClick={() => void update('DELETE')} className="rounded-md px-3 py-2 text-rose-700 disabled:opacity-50 dark:text-rose-300">Remove device</button>
            </>}
          </div>
        </fieldset>
      </form>}

      <div className="mt-6 border-t border-slate-200 pt-4 dark:border-slate-800" aria-busy={historyLoading}>
        <div className="mb-2 flex items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-slate-950 dark:text-white">Notification history</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">Delivery attempts, including tests.</p>
          </div>
          <button type="button" onClick={refreshHistory} disabled={historyLoading} aria-label="Refresh notification history" className={HISTORY_BUTTON}>
            <RefreshCw size={14} className={historyLoading ? 'animate-spin' : ''} />
          </button>
        </div>
        {historyError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{historyError}</p>}
        {!historyError && !history.length && (
          <p className="text-sm text-slate-500 dark:text-slate-400">{historyLoading ? 'Loading delivery history…' : 'No delivery attempts recorded.'}</p>
        )}
        {history.length > 0 && (
          <div ref={historyScroll} className="max-h-80 overflow-y-auto rounded-md border border-slate-200 dark:border-slate-800">
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {history.map(row => <li key={row.id}>
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
                    <ChevronRight aria-hidden size={14} className="shrink-0 text-slate-500 group-open:rotate-90" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-slate-800 dark:text-slate-200">{row.title}</span>
                      <time className="text-xs text-slate-500 dark:text-slate-400" dateTime={row.created_at}>{new Date(row.created_at).toLocaleString()}</time>
                    </span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[row.status]}`}>{row.status}</span>
                  </summary>
                  <div className="space-y-2 border-t border-slate-100 bg-slate-50 px-4 py-3 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono">{row.kind}</span>
                      <span>Attempt {row.attempt}</span>
                      <span>Delivery #{row.id}</span>
                    </div>
                    {row.detail && <p>{row.detail}</p>}
                    {row.body && <p className="whitespace-pre-wrap break-words">{row.body}</p>}
                  </div>
                </details>
              </li>)}
            </ul>
          </div>
        )}
        {(cursors.length > 1 || nextCursor) && (
          <div className="mt-2 flex items-center justify-between gap-2">
            <button type="button" disabled={historyLoading || cursors.length === 1} onClick={() => setCursors(current => current.slice(0, -1))} className={HISTORY_BUTTON}>Newer</button>
            <span className="text-xs text-slate-500 dark:text-slate-400">Page {cursors.length}</span>
            <button type="button" disabled={historyLoading || !nextCursor} onClick={() => nextCursor && setCursors(current => [...current, nextCursor])} className={HISTORY_BUTTON}>Older</button>
          </div>
        )}
      </div>
    </section>
  );
}
