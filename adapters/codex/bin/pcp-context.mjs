#!/usr/bin/env node
import { load, json } from '../lib/instance.mjs';
import { join } from 'node:path';
import { refreshContext, readContext } from '../lib/context.mjs';
import { lifecycleFile } from '../lib/lifecycle.mjs';
import { parseArgs } from 'node:util';
const {positionals,values}=parseArgs({allowPositionals:true,options:{offset:{type:'string'},search:{type:'string'}}});
const [id,source,after='0',snapshot]=positionals;
try {
  if(!/^[a-f0-9-]{36}$/i.test(id || ''))throw Error('INVALID_SESSION_ID');
  const cfg=await load();
  const settings=await json(join(cfg.stateDir,'settings.json'),null);
  cfg.instanceId=settings?.instance_id;cfg.deviceId=settings?.device_id;
  let state=await json(lifecycleFile(cfg,id),null),manifest;
  if(!state?.context || Date.parse(state.context.expires_at)<Date.now()+10000) {
    manifest=await refreshContext(cfg,id);state=await json(lifecycleFile(cfg,id),null);
  }
  if(!state?.context)throw Error('CONTEXT_NOT_ENABLED');
  const path=source?`/api/v1/agent/context/sources/${encodeURIComponent(source)}/messages?after=${encodeURIComponent(after)}${snapshot?`&snapshot=${encodeURIComponent(snapshot)}`:''}`:`/api/v1/agent/context?offset=${encodeURIComponent(values.offset || '0')}`;
  const result=values.search?await readContext(cfg,state.context.token,`/api/v1/agent/context/search?q=${encodeURIComponent(values.search)}`):
    !source && !values.offset && manifest?manifest:await readContext(cfg,state.context.token,path);
  console.log(JSON.stringify(result));
}catch{
  console.error('Unable to read task context: PCP context CLI / authorization - policy, active run or read grant is unavailable; refresh on the next prompt.');process.exitCode=1;
}
