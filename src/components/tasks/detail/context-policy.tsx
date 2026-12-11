'use client';
import { useEffect, useState } from 'react';
import { uiAuthHeaders } from '@/lib/client-auth';
import { Send } from 'lucide-react';

type Policy={enabled:boolean;instance_ids:string[];revision:number;launch_key:string|null};
function fields(p:Policy){return {enabled:p.enabled,instance_ids:p.instance_ids,revision:p.revision,launch_key:p.launch_key ?? null};}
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
      if(!disposed){setPolicy(fields(data.policy));setConnections(data.connections);setInherited(data.inherited);}
    }).catch(e=>{if(!disposed)setStatus(e.message);});
    return ()=>{disposed=true;};
  },[url]);
  async function save(){
    setBusy(true);setStatus('');
    try {
      const r=await fetch(url,{method:'PUT',headers:{...uiAuthHeaders(),'Content-Type':'application/json'},body:JSON.stringify(policy)});
      const data=await r.json();if(!r.ok)throw Error(data.error);
      setPolicy(fields(data.policy));setInherited(false);setStatus('Context sharing saved. Agents refresh on their next prompt.');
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
      <label className="block text-sm">Parent for new sessions in repository
        <input className="mt-1 w-full rounded border bg-transparent p-2" placeholder="git:github.com/owner/repository" value={policy.launch_key ?? ''} onChange={e=>setPolicy({...policy,launch_key:e.target.value || null})}/>
      </label>
      <button type="button" disabled={busy || (policy.enabled && !policy.instance_ids.length)} onClick={save} className="rounded border px-3 py-1.5 text-sm disabled:opacity-50">{busy?'Saving…':'Save sharing'}</button>
    </>}
    {status && <p role="status" className="text-sm">{status}</p>}
    {policy && <BriefEditor key={taskId} taskId={taskId}/>}
  </section>;
}

function BriefEditor({taskId}:{taskId:string}){
  const url=`/api/v1/tasks/${encodeURIComponent(taskId)}/brief`;
  const [revision,setRevision]=useState<number>();
  const [body,setBody]=useState({goal:'',constraints:'',acceptance:'',sources:''});
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    fetch(url,{headers:uiAuthHeaders()}).then(async r=>{
      const data=await r.json();if(!r.ok)throw Error(data.error);
      if(data.body)setBody({...data.body,sources:data.body.sources.join('\n')});
      setRevision(data.revision);
    }).catch(()=>setStatus('Unable to load task brief: publication request failed.'));
  },[url]);
  async function publish(){
    setBusy(true);setStatus('');
    try {
      const payload={...body,revision,sources:body.sources.split(/\s+/).filter(Boolean)};
      const r=await fetch(url,{method:'PUT',headers:{...uiAuthHeaders(),'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const data=await r.json();if(!r.ok)throw Error(data.error);
      setRevision(data.revision);setStatus(`Published revision ${data.revision}.`);
    }catch(e){setStatus(e instanceof Error?e.message:'Unable to publish brief: network request failed.');}finally{setBusy(false);}
  }
  return <details className="border-t pt-3 text-sm">
    <summary className="cursor-pointer font-medium">Owner brief {revision?`(revision ${revision})`:''}</summary>
    <fieldset disabled={busy || revision===undefined} className="mt-3 space-y-2">
      {([['goal','Goal'],['constraints','Constraints'],['acceptance','Acceptance criteria'],['sources','Source message IDs (one per line)']] as const).map(([key,label])=>
        <label key={key} className="block">{label}<textarea className="mt-1 block w-full rounded border bg-transparent p-2" maxLength={key==='sources'?2412:1500} value={body[key]} onChange={e=>setBody({...body,[key]:e.target.value})}/></label>)}
      <button type="button" disabled={!body.goal.trim()} className="inline-flex items-center gap-2 rounded border px-3 py-1.5 disabled:opacity-50" onClick={publish}><Send size={14}/>Publish brief</button>
    </fieldset>
    <p role="status">{status}</p>
  </details>;
}
