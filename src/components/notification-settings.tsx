'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { uiAuthHeaders } from '@/lib/client-auth';
import { notificationEvents, type BarkDevice, type NotificationEvent } from '@/lib/notification-types';
import { NotificationHistory } from './notification-history';

const DEVICES_URL = '/api/v1/notifications/devices';
const BUTTON = 'rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium disabled:opacity-50 dark:border-slate-700 dark:text-slate-200';
const PRIMARY = 'rounded-md bg-slate-950 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-sky-400 dark:text-slate-950';
const INPUT = 'mt-1 w-full rounded-md border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950';

export function NotificationSettingsPanel() {
  const [devices, setDevices] = useState<BarkDevice[] | null>(null);
  const [selected, setSelected] = useState<BarkDevice | 'new' | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    async function loadDevices() {
      try {
        const response = await fetch(DEVICES_URL, { headers: uiAuthHeaders(), signal: controller.signal });
        if (!response.ok) throw new Error('Could not load Bark devices.');
        const result = await response.json();
        if (!controller.signal.aborted) setDevices(result.devices);
      } catch {
        if (!controller.signal.aborted) setError('Could not load Bark devices. Reload the page to try again.');
      }
    }
    void loadDevices();
    return () => controller.abort();
  }, []);

  function saveDevice(device: BarkDevice) {
    setDevices(current => [...(current ?? []).filter(item => item.id !== device.id), device]
      .sort((first, second) => first.nickname.localeCompare(second.nickname)));
    setSelected(device);
  }

  function removeDevice(device: BarkDevice) {
    setDevices(current => current?.filter(item => item.id !== device.id) ?? []);
    setSelected(null);
    setStatus(`${device.nickname} removed.`);
  }

  return (
    <section aria-labelledby="notification-settings-heading" className="min-w-0 rounded-md border border-slate-200 bg-white p-5 shadow-soft dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="notification-settings-heading" className="text-lg font-semibold text-slate-950 dark:text-white">Bark notifications</h2>
        <button type="button" disabled={!devices} onClick={() => { setStatus(''); setSelected('new'); }} className={`${PRIMARY} inline-flex items-center gap-1.5`}>
          <Plus size={15} aria-hidden /> Add device
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {status && <p role="status" className="mb-2 text-sm text-emerald-700 dark:text-emerald-300">{status}</p>}
      {!error && !devices && <p className="text-sm text-slate-500 dark:text-slate-400">Loading Bark devices…</p>}
      {devices?.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">Add a Bark device and choose the events it should receive.</p>}
      {devices && devices.length > 0 && <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
        {devices.map(device => <li key={device.id} className="flex items-center justify-between gap-3 px-3 py-2">
          <div className="min-w-0">
            <p className="break-words text-sm font-medium text-slate-950 dark:text-white">{device.nickname}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {notificationEvents.filter(([id]) => device.subscriptions.includes(id)).map(([, label]) => label).join(' · ') || 'No subscribed events'}
            </p>
          </div>
          <button type="button" aria-label={`Edit ${device.nickname}`} onClick={() => { setStatus(''); setSelected(device); }} className={`${BUTTON} shrink-0`}>Edit</button>
        </li>)}
      </ul>}
      <NotificationHistory revision={historyRevision} />
      {selected && <DeviceDialog
        device={selected === 'new' ? undefined : selected}
        onSave={saveDevice} onRemove={removeDevice} onClose={() => setSelected(null)}
        onTest={() => setHistoryRevision(value => value + 1)}
      />}
    </section>
  );
}

type DialogProps = {
  device?: BarkDevice;
  onSave: (device: BarkDevice) => void;
  onRemove: (device: BarkDevice) => void;
  onClose: () => void;
  onTest: () => void;
};

function DeviceDialog({ device, onSave, onRemove, onClose, onTest }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [nickname, setNickname] = useState(device?.nickname ?? '');
  const [subscriptions, setSubscriptions] = useState<NotificationEvent[]>(device?.subscriptions ?? []);
  const [deviceKey, setDeviceKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [historyRevision, setHistoryRevision] = useState(0);
  const url = device ? `${DEVICES_URL}/${encodeURIComponent(device.id)}` : DEVICES_URL;

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  async function update(action: 'save' | 'test' | 'remove') {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const response = await fetch(action === 'test' ? `${url}/test` : url, {
        method: action === 'remove' ? 'DELETE' : action === 'save' && device ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', ...uiAuthHeaders() },
        body: action === 'save' ? JSON.stringify({ nickname, subscriptions, device_key: deviceKey.trim() || undefined }) : undefined,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update Bark device.');
      if (action === 'save') {
        setDeviceKey('');
        setNickname(result.device.nickname);
        setSubscriptions(result.device.subscriptions);
        onSave(result.device);
        setStatus('Bark device saved.');
      } else if (action === 'remove' && device) {
        onRemove(device);
      } else if (action === 'test') {
        setStatus('Test notification sent. Bark accepted the request.');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update Bark device.');
    } finally {
      if (action === 'test') {
        setHistoryRevision(value => value + 1);
        onTest();
      }
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void update('save');
  }

  return <dialog ref={dialog} aria-labelledby="bark-device-heading" onClose={onClose}
    onCancel={event => { if (busy) event.preventDefault(); }}
    className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 text-slate-950 shadow-xl backdrop:bg-slate-950/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <div className="mb-4 flex items-start justify-between gap-3">
      <h2 id="bark-device-heading" className="break-words text-lg font-semibold">{device ? `Edit ${device.nickname}` : 'Add Bark device'}</h2>
      <button type="button" disabled={busy} onClick={() => dialog.current?.close()} aria-label="Close Bark device settings" className={`${BUTTON} shrink-0`}>
        <X size={16} />
      </button>
    </div>
    {error && <p role="alert" className="mb-3 text-sm text-rose-700 dark:text-rose-300">{error}</p>}
    {status && <p role="status" className="mb-3 text-sm text-emerald-700 dark:text-emerald-300">{status}</p>}
    <form onSubmit={save}>
      <fieldset disabled={busy || confirmRemove} className="space-y-4">
        <label className="block text-sm font-medium">
          Device nickname
          <input required maxLength={60} value={nickname} onChange={event => setNickname(event.target.value)} placeholder="e.g. Work iPhone" className={INPUT} />
        </label>
        <label className="block text-sm font-medium">
          {device ? 'Replace Bark device key' : 'Bark device key'}
          <input type="password" autoComplete="off" required={!device} minLength={8} maxLength={128} value={deviceKey} onChange={event => setDeviceKey(event.target.value)}
            placeholder={device ? 'Leave blank to keep the saved key' : 'Copy the key from the Bark app'} className={INPUT} />
        </label>
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">Subscribed events</legend>
          {notificationEvents.map(([id, label]) => <label key={id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={subscriptions.includes(id)} className="mt-0.5 accent-sky-600" onChange={event => {
              const checked = event.target.checked;
              setSubscriptions(current => checked ? [...current, id] : current.filter(value => value !== id));
            }} />
            <span>{label}{id === 'task.updated' && <span className="block text-xs text-slate-500 dark:text-slate-400">Deadline, importance, stage, description, expected turns, or projects</span>}</span>
          </label>)}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={PRIMARY}>Save device</button>
          {device && <>
            <button type="button" onClick={() => void update('test')} className={BUTTON}>Send test to saved key</button>
            <button type="button" onClick={() => setConfirmRemove(true)} className="rounded-md px-3 py-1.5 text-sm font-medium text-rose-700 disabled:opacity-50 dark:text-rose-300">Remove device</button>
          </>}
        </div>
      </fieldset>
    </form>
    {confirmRemove && <div className="mt-3 rounded-md border border-rose-200 p-3 text-sm dark:border-rose-900">
      <p>Remove {device?.nickname} and cancel its queued notifications?</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void update('remove')} className="rounded-md bg-rose-700 px-3 py-1.5 font-medium text-white disabled:opacity-50">Confirm removal</button>
        <button type="button" disabled={busy} onClick={() => setConfirmRemove(false)} className={BUTTON}>Cancel</button>
      </div>
    </div>}
    {device && <NotificationHistory deviceId={device.id} revision={historyRevision} />}
  </dialog>;
}
