'use client';
import { useCallback, useEffect, useState } from 'react';
import { uiAuthHeaders } from '@/lib/client-auth';
import type { PluginConfig } from '@/lib/plugin-contract';

type Instance = { id: string; label: string; device_id: string; revision: number; revoked: boolean;
  desired_config: PluginConfig; last_seen_at: string | null;
  report: { plugin_version?: string; agent_version?: string; applied_revision?: number; config_state?: string;
    sync_pending?: number; effective_model?: string; capabilities?: string[]; diagnostics?: { code: string; at: string; session_id?: string }[] } };
const initial: PluginConfig = { schema_version: 1, model: null, reasoning_effort: null, sync_enabled: true, poll_seconds: 30 };
const input = 'w-full rounded border border-slate-300 bg-transparent p-2 dark:border-slate-700';
export function PluginInstances() {
  const [instances, setInstances] = useState<Instance[]>([]);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightVisible = instances.some(row => row.id === highlightId);
  const [release, setRelease] = useState<{version:string;url:string} | null>(null);
  const [selected, setSelected] = useState<Instance | null>(null);
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(''); const [device, setDevice] = useState('');
  const [config, setConfig] = useState(initial); const [token, setToken] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    const response = await fetch('/api/v1/plugin-instances', { headers: uiAuthHeaders(), cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw Error(data.error);
    setInstances(data.instances); setRelease(data.release);
  }, []);
  useEffect(() => {
    const run = () => { void refresh().catch(e => setError(e.message)); };
    run(); const timer = setInterval(run, 15000); return () => clearInterval(timer);
  }, [refresh]);
  useEffect(() => {
    // Consume the approval marker in this tab. Reloads and later visits do not
    // replay the highlight, even if the new instance has not checked in yet.
    const marker = sessionStorage.getItem('pcp.plugin.just-bound');
    sessionStorage.removeItem('pcp.plugin.just-bound');
    if (!marker) return;
    try {
      const added = JSON.parse(marker);
      if (typeof added.id === 'string' && typeof added.at === 'number' && Date.now() - added.at < 60000) setHighlightId(added.id);
    } catch { /* A stale browser marker must not prevent listing instances. */ }
  }, []);
  useEffect(() => {
    if (!highlightId || !highlightVisible) return;
    document.getElementById(`plugin-${highlightId}`)?.scrollIntoView({ block: 'center' });
    const timer = setTimeout(() => setHighlightId(null), 8000);
    return () => clearTimeout(timer);
  }, [highlightId, highlightVisible]);
  async function save(revoke = false) {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/v1/plugin-instances', { method: selected ? 'PATCH' : 'POST',
        headers: { ...uiAuthHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(selected
          ? { id: selected.id, revision: selected.revision, ...(revoke ? { revoke: true } : {config}) }
          : { label, device_id: device, config }) });
      const data = await response.json(); if (!response.ok) throw Error(data.error);
      if (data.token) setToken(data.token);
      setEditing(false); setSelected(null); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save settings: installed plugins / request - connection failed'); }
    finally { setBusy(false); }
  }
  return <section id="installed-plugins" className="scroll-mt-20 space-y-4 rounded-md border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
    <div className="flex items-center justify-between"><h1 className="text-xl font-semibold">Installed plugins</h1>
      <button className="rounded bg-sky-700 px-3 py-2 text-white" onClick={() => {setEditing(true);setSelected(null);setConfig(initial);setLabel('');setDevice('');}}>Manual connection</button></div>
    <p className="text-sm">Install the release to connect through browser approval. Manage sync settings here. Model and reasoning stay local to each Codex profile or session. Your local plugin checks for changes every 30–300 seconds.</p>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {token && <div className="space-y-2 rounded border p-3"><p>Copy this instance credential now; it is shown once. Install the release, then run <code>node bin/pcp-instance.mjs enroll</code> locally and paste it at the prompt.</p>
      <input aria-label="New instance credential" className={input} readOnly type="password" value={token}/><button onClick={() => void navigator.clipboard.writeText(token)}>Copy credential</button>
      <button className="ml-4" onClick={()=>setToken('')}>Dismiss</button></div>}
    {release && <p className="text-sm">Recommended plugin: {release.version} · <a className="underline" href={release.url} target="_blank" rel="noreferrer">Release and install instructions</a></p>}
    {!instances.length && <p>No instances connected. Install the Codex release and approve the browser link to connect automatically.</p>}
    <p className="text-xs text-slate-500 dark:text-slate-400">Most recently active first. Instances that have not checked in appear last.</p>
    {instances.map(row => {
      const stale = !row.last_seen_at || Date.now() - Date.parse(row.last_seen_at) > row.desired_config.poll_seconds * 3000;
      const applied = row.report.applied_revision === row.revision && row.report.config_state === 'applied';
      return <article id={`plugin-${row.id}`} className={`scroll-mt-20 space-y-2 rounded border p-3 ${row.id === highlightId ? 'border-sky-500 bg-sky-50 ring-2 ring-sky-500 dark:bg-sky-950/40' : 'dark:border-slate-700'}`} key={row.id}>
        {row.id === highlightId && <p role="status" className="text-sm font-semibold text-sky-700 dark:text-sky-300">Just added</p>}
        <div className="flex justify-between"><strong>{row.label}</strong><span>{row.revoked ? 'Revoked' : stale ? 'Offline / not yet seen' : 'Connected'}</span></div>
        <p className="text-sm">{row.device_id} · Codex {row.report.agent_version || 'unknown'} · Plugin {row.report.plugin_version || 'not reported'} {row.report.plugin_version && row.report.plugin_version !== release?.version ? '(update available)' : ''}</p>
        <p className="text-sm">Settings revision {row.revision}: {applied ? 'applied locally' : 'pending or failed'} · Model unknown · Reasoning unknown</p>
        <p className="text-sm">Last contact: {row.last_seen_at ? new Date(row.last_seen_at).toLocaleString() : 'never'}</p>
        <p className="text-sm">Unresolved sync failures: {row.report.sync_pending ?? 0}</p>
        <details><summary>Capabilities and sync diagnostics</summary><p className="text-xs">{row.report.capabilities?.join(', ') || 'No capability report yet'}</p>
          <ul className="space-y-1 text-xs">{(row.report.diagnostics || []).slice(-10).reverse().map((d,i)=><li key={i}>{new Date(d.at).toLocaleString()} — {d.code}{d.session_id ? ` · ${d.session_id}` : ''}</li>)}</ul></details>
        {!row.revoked && <button className="underline" onClick={()=>{setSelected(row);setConfig(row.desired_config);setEditing(true);}}>Edit settings</button>}
      </article>;
    })}
    {editing && <form className="space-y-3 border-t pt-4" onSubmit={e=>{e.preventDefault();void save();}}>
      <h2 className="font-semibold">{selected ? `Settings for ${selected.label}` : 'Connect this computer'}</h2>
      {!selected && <><label className="block">Name<input required className={input} value={label} onChange={e=>setLabel(e.target.value)}/></label>
      <label className="block">Device ID<input required pattern="[a-zA-Z0-9._-]{1,80}" className={input} value={device} onChange={e=>setDevice(e.target.value)}/></label></>}
      <p className="text-xs">Model and reasoning are unknown to PCP in this MVP and remain controlled by the local Codex profile or session. Provider credentials remain on this computer.</p>
      <label className="block">Check interval (seconds)<input type="number" min={30} max={300} className={input} value={config.poll_seconds} onChange={e=>setConfig({...config,poll_seconds:Number(e.target.value)})}/></label>
      <label className="block"><input type="checkbox" checked={config.sync_enabled} onChange={e=>setConfig({...config,sync_enabled:e.target.checked})}/> Sync transcripts</label>
      <button disabled={busy} className="rounded bg-sky-700 px-4 py-2 text-white">{busy ? 'Saving…' : 'Save settings'}</button>
      <button type="button" className="ml-4" onClick={()=>setEditing(false)}>Cancel</button>
      {selected && <button type="button" disabled={busy} className="ml-4 text-red-600" onClick={()=>void save(true)}>Revoke connection</button>}
    </form>}
  </section>;
}
