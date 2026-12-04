import { hostname, homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { VERSION, CAPABILITIES, atomic, origin, publicCall, load, json, locked } from './instance.mjs';
import { cycle } from './poll.mjs';

export async function bind(base, file, { request = fetch, announce = console.info, openBrowser = true, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const baseUrl = origin(base);
  return locked(`${file}.bind.lock`, async () => {
    const existing = await load(file).catch(e => { if(e.code==='ENOENT')return null;throw e; });
    if(existing) {
      if(origin(existing.baseUrl)!==baseUrl)throw Error('ALREADY_BOUND_TO_DIFFERENT_PCP');
      await cycle(existing,request); announce('This Codex instance is already connected.');return;
    }
    const legacy = await json(join(homedir(), '.config/pcp/codex.json'), {});
    const deviceId = legacy.deviceId || `${process.platform}-${randomBytes(8).toString('hex')}`;
    const pendingFile = `${file}.pending`;
    let pending = await json(pendingFile,null);
    if(!pending || pending.baseUrl!==baseUrl || Date.parse(pending.expires_at)<=Date.now()) {
      const token = `pcpi_${randomBytes(32).toString('hex')}`;
      const local = await readFile(join(process.env.CODEX_HOME || join(homedir(),'.codex'),'config.toml'),'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e;});
      const root = local.split(/^\s*\[/m)[0];
      const model = root.match(/^model\s*=\s*["']([^"']+)["']/m)?.[1];
      const effort = root.match(/^model_reasoning_effort\s*=\s*["']([^"']+)["']/m)?.[1];
      const suggested_config = model && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/.test(model) && ['none','minimal','low','medium','high','xhigh','max'].includes(effort)
        ? {schema_version:1,model,reasoning_effort:effort,sync_enabled:true,poll_seconds:30} : undefined;
      const result = await publicCall(baseUrl,'bind/request', {suggested_config,device_id:deviceId,label:`Codex on ${hostname()}`.slice(0,80),plugin_version:VERSION,platform:process.platform,capabilities:CAPABILITIES,credential_hash:createHash('sha256').update(token).digest('hex')},request);
      const approval = new URL(result.approval_url);
      if(approval.origin!==baseUrl || approval.pathname!=='/settings/plugin-bind' || !/^[a-f0-9]{64}$/.test(result.poll_code || '') || !Number.isFinite(Date.parse(result.expires_at)))throw Error('INVALID_BIND_RESPONSE');
      pending={...result,baseUrl,token};await atomic(pendingFile,JSON.stringify(pending));
    }
    announce(`Approve this Codex installation (expires ${pending.expires_at}):\n${pending.approval_url}\nOnly approve the device you just installed.`);
    if(openBrowser) {
      const command=process.platform==='darwin'?'open':process.platform==='win32'?'rundll32':'xdg-open';
      const args=process.platform==='win32'?['url.dll,FileProtocolHandler',pending.approval_url]:[pending.approval_url];
      const child=spawn(command,args,{detached:true,stdio:'ignore'});child.on('error',()=>{});child.unref();
    }
    let failures=0;
    while(Date.now()<Date.parse(pending.expires_at)) {
      await wait(Math.min(30000,3000 * 2**failures));
      let result;
      try {result=await publicCall(baseUrl,'bind/poll',{bind_id:pending.bind_id,poll_code:pending.poll_code},request);failures=0;}
      catch(e){if([400,403,409,410].includes(e.status))throw e;failures=Math.min(failures+1,4);continue;}
      if(result.state!=='approved')continue;
      await atomic(file,JSON.stringify({baseUrl,token:pending.token,...(process.env.PCP_STATE_DIR ? {stateDir:process.env.PCP_STATE_DIR} : {})}));
      const {unlink}=await import('node:fs/promises');await unlink(pendingFile);
      await cycle(await load(file),request);
      announce('PCP connected. Settings and transcript sync are ready. Restart Codex to load the installed hooks.');return;
    }
    throw Error('BIND_APPROVAL_TIMEOUT');
  });
}
