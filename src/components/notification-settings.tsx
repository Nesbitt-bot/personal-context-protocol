'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { uiAuthHeaders } from '@/lib/client-auth';
import { notificationEvents, type NotificationEvent, type NotificationSettings } from '@/lib/notification-types';

export function NotificationSettingsPanel() {
  const [configured, setConfigured] = useState(false);
  const [subscriptions, setSubscriptions] = useState<NotificationEvent[]>([]);
  const [deviceKey, setDeviceKey] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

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
      if (method === 'POST') setStatus('Bark accepted the test notification.');
      else {
        setDeviceKey('');
        setConfigured(result.configured);
        setSubscriptions(result.subscriptions);
        setStatus(method === 'PUT' ? 'Notification settings saved.' : 'Bark device removed.');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update notifications.');
    } finally {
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
    </section>
  );
}
