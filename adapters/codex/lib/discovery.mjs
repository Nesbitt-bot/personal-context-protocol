import { open, readdir, readlink, realpath, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { atomic, diagnostic, json } from './instance.mjs';
import { source, spawnParent } from './transcript.mjs';
import { runLifecycle, lifecycleFile } from './lifecycle.mjs';
import { writerIsLive } from './local-activity.mjs';
import { repositoryKey } from './launch.mjs';
import { threadTitle } from './task-title.mjs';

// A detached watcher is not a child of the editor. Match the native lock and
// rollout held by the same Codex process, never scan historical transcripts.
export async function* liveRollouts(home) {
  if(process.platform!=='linux')return;
  const root=await realpath(home);
  for(const pid of await readdir('/proc')) {
    if(!/^\d+$/.test(pid))continue;
    const dir=`/proc/${pid}`;
    const exe=await readlink(`${dir}/exe`).catch(()=>'');
    if(basename(exe)!=='codex')continue;
    const locks=new Map(), files=new Map();
    for(const fd of await readdir(`${dir}/fd`).catch(()=>[])) {
      const handle=`${dir}/fd/${fd}`;
      const path=await readlink(handle).catch(()=>'');
      if(!path.startsWith(root+'/'))continue;
      const id=path.match(/([a-f0-9-]{36})\.(lock|jsonl)$/i)?.[1];
      if(!id)continue;
      if(path===join(root,'thread-writer-locks',id+'.lock'))locks.set(id,{fd:handle,path});
      if(path.startsWith(join(root,'sessions')+'/') && path.endsWith(`-${id}.jsonl`))files.set(id,path);
    }
    for(const [id,path] of files)if(locks.has(id))yield {id,path,owner:locks.get(id)};
  }
}

async function launchMetadata(file) {
  const handle=await open(file,'r');
  try {
    const buffer=Buffer.alloc(256*1024);
    const {bytesRead}=await handle.read(buffer,0,buffer.length,0);
    const first=JSON.parse(buffer.subarray(0,bytesRead).toString('utf8').split('\n',1)[0]);
    return first.type==='session_meta'?first.payload:null;
  }finally{await handle.close();}
}

const ruleFile=cfg=>join(cfg.stateDir,'recover-workspace.json');
const canDiscover=settings=>settings?.instance_id && settings.config?.sync_enabled===true &&
  settings.purpose==='upload' && !settings.session_id;

export async function configureRecovery(cfg,mode,cwd=process.cwd(),git) {
  if(mode==='off')return rm(ruleFile(cfg),{force:true});
  if(mode!=='on' || process.platform!=='linux')throw Error('RECOVERY_NEEDS_LINUX_AND_ON_OR_OFF');
  const settings=await json(join(cfg.stateDir,'settings.json'),null);
  if(!canDiscover(settings))throw Error('RECOVERY_NEEDS_BOUND_UPLOAD_SYNC');
  cwd=await realpath(cwd);
  const projectKey=await repositoryKey(cwd,git);
  if(!projectKey)throw Error('RECOVERY_NEEDS_GIT_ORIGIN');
  const rule={instanceId:settings.instance_id,baseUrl:cfg.baseUrl,projectKey,cwd,since:Date.now()};
  await atomic(ruleFile(cfg),JSON.stringify(rule));
}

export async function recoverLaunches(cfg,settings,request=fetch,{candidates=liveRollouts,git}={}) {
  if(!canDiscover(settings) || settings.instance_id!==cfg.instanceId)return;
  const rule=await json(ruleFile(cfg),null);
  if(!rule || rule.instanceId!==cfg.instanceId || rule.baseUrl!==cfg.baseUrl || !rule.projectKey || !Number.isFinite(rule.since))return;
  for await(const {id,path,owner} of candidates(cfg.codexHome)) {
    try {
      if(await json(lifecycleFile(cfg,id),null))continue;
      const hook={session_id:id,transcript_path:path,hook_event_name:'SessionStart'};
      const meta=await launchMetadata(await source(cfg,hook));
      const parent=spawnParent(meta);
      if(meta?.id!==id || (!parent && !['vscode','cli'].includes(meta.source)) || !(Date.parse(meta.timestamp)>=rule.since))continue;
      if(meta.cwd!==rule.cwd || await repositoryKey(meta.cwd,git)!==rule.projectKey || (!parent && !await threadTitle(cfg,id)))continue;
      if(!await writerIsLive(owner))continue;
      hook.cwd=meta.cwd;
      await runLifecycle(cfg,hook,request,{recover:{projectKey:rule.projectKey,owner}});
    }catch(error){
      // A writer can disappear or still be flushing the first metadata line.
      if(error.code!=='ENOENT' && !(error instanceof SyntaxError))await diagnostic(cfg,'LOCAL_DRIFT');
    }
  }
}
