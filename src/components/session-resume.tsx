'use client';

import { useEffect, useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { uiAuthHeaders } from '@/lib/client-auth';
import { LiveTime } from '@/components/live-time';

type Resume = {
  parent: {id:string;title:string}|null;
  last?: {platform:string;created_at:string;destination_id:string};
  revision:string;
  state:string|null;
};

export async function resumeDetails(id:string) {
  const response=await fetch(`/api/v1/sessions/${encodeURIComponent(id)}?resume=1`,{headers:uiAuthHeaders(),cache:'no-store'});
  const data=await response.json();
  if(!response.ok || data.id!==id || !data.resume) throw Error('Resume unavailable: session access requires an active session and task owned by your account.');
  const resume:Resume=data.resume;
  return {...resume,prompt:`PCP-RESUME ${id} ${resume.parent?.id ?? '-'} ${resume.revision}`};
}

export function SessionResume({id}:{id:string}) {
  const [info,setInfo]=useState<Awaited<ReturnType<typeof resumeDetails>>>();
  const [status,setStatus]=useState('');
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let active=true;
    resumeDetails(id).then(data=>{if(active)setInfo(data);}).catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[id]);
  if(!info)return <p className="text-sm text-slate-500">{failed?'Resume unavailable. Check session ownership and archive status.':'Loading parent task…'}</p>;
  const {parent,last}=info;
  const platforms:Record<string,string>={win32:'Windows',darwin:'macOS',linux:'Linux'};
  return <div className="space-y-2 border-b pb-4 text-sm dark:border-slate-700">
    <h3 className="font-semibold">Resume on another device</h3>
    <p className="break-words">Parent task: {parent?<a className="underline" href={`/tasks/${encodeURIComponent(parent.id)}`}>{parent.title}</a>:'Create from this session'}</p>
    <p className="text-xs text-slate-500 dark:text-slate-400">New child task · Read-only source history · Same account</p>
    {last && <p>Last resumed on <a className="underline" href={`/dashboard?session=${encodeURIComponent(last.destination_id)}`}>{platforms[last.platform] ?? 'another device'}</a> · <LiveTime value={last.created_at}/></p>}
    {info.state!=='synced' && <p role="status" className="text-amber-700 dark:text-amber-300">Sync unconfirmed. Recent turns may be missing.</p>}
    <button type="button" className="inline-flex items-center gap-2 rounded border px-3 py-1.5" onClick={async()=>{
      try {await navigator.clipboard.writeText(info.prompt);setStatus('copied');} catch {setStatus('manual');}
    }}>{status==='copied'?<Check size={15}/>:<Copy size={15}/>} {status==='copied'?'Copied for a new chat':'Copy resume prompt'}</button>
    {status==='manual' && <input aria-label="Resume prompt" className="w-full text-xs" readOnly autoFocus onFocus={e=>e.target.select()} value={info.prompt}/>}
  </div>;
}
