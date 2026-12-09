'use client';
import { useEffect, useState } from 'react';
import { uiAuthHeaders } from '@/lib/client-auth';

type Policy={enabled:boolean;instance_ids:string[];revision:number};
type Connection={id:string;label:string;device_id:string};
export function ContextPolicyPanel({taskId}:{taskId:string}) {
  const [policy,setPolicy]=useState<Policy>();
  const [connections,setConnections]=useState<Connection[]>([]);
  const [inherited,setInherited]=useState(false);
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const url=`/api/v1/tasks/${encodeURIComponent(taskId)}/context-policy`;
  useEffect(()=>{
    let disposed=false;
    setPolicy(undefined);setStatus('');
    fetch(url,{headers:uiAuthHeaders()}).then(async r=>{
      const data=await r.json();if(!r.ok)throw Error(data.error);
      if(!disposed){setPolicy({enabled:data.policy.enabled,instance_ids:data.policy.instance_ids,revision:data.policy.revision});setConnections(data.connections);setInherited(data.inherited);}
    }).catch(e=>{if(!disposed)setStatus(e.message);});
    return ()=>{disposed=true;};
  },[url]);
  async function save(){
    setBusy(true);setStatus('');
    try {
      const r=await fetch(url,{method:'PUT',headers:{...uiAuthHeaders(),'Content-Type':'application/json'},body:JSON.stringify(policy)});
      const data=await r.json();if(!r.ok)throw Error(data.error);
      setPolicy({enabled:data.policy.enabled,instance_ids:data.policy.instance_ids,revision:data.policy.revision});setInherited(false);setStatus('Context sharing saved. Agents refresh on their next prompt.');
    }catch(e){setStatus(e instanceof Error?e.message:'Unable to save context sharing: task context / policy request - network request failed');}finally{setBusy(false);}
  }
  return <section className="space-y-3 rounded-md border border-slate-200 p-4 dark:border-slate-800">
    <h2 className="font-semibold">Shared task context</h2>
    <p className="text-sm text-slate-500">Selected connections can read this task’s goals, ancestor context within this boundary, and immediate sibling history. Session writes stay in their own session.</p>
    {inherited && <p className="text-sm">No policy on this task; a parent policy may apply. Saving creates a boundary here.</p>}
    {policy && <>
      <label className="flex gap-2"><input type="checkbox" checked={policy.enabled} onChange={e=>setPolicy({...policy,enabled:e.target.checked})}/>Enable for this task and its descendants</label>
      {connections.map(c=><label className="flex gap-2 text-sm" key={c.id}><input type="checkbox" checked={policy.instance_ids.includes(c.id)} onChange={e=>setPolicy({...policy,instance_ids:e.target.checked?[...policy.instance_ids,c.id]:policy.instance_ids.filter(id=>id!==c.id)})}/>{c.label} ({c.device_id})</label>)}
      {!connections.length && <p className="text-sm">Connect an upload agent in Settings first.</p>}
      <button type="button" disabled={busy || (policy.enabled && !policy.instance_ids.length)} onClick={save} className="rounded border px-3 py-1.5 text-sm disabled:opacity-50">{busy?'Saving…':'Save sharing'}</button>
    </>}
    {status && <p role="status" className="text-sm">{status}</p>}
  </section>;
}
