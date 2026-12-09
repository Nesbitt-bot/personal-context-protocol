import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runLifecycle,lifecycleFile } from './lib/lifecycle.mjs';
import { refreshContext,hookContext } from './lib/context.mjs';
import { parseTranscript } from './lib/transcript.mjs';
const id='01a23d4e-3900-75b1-a4b1-98cfb79a3aef';
async function fixture(){
  const root=await mkdtemp(join(tmpdir(),'pcp-life-'));
  const cfg={stateDir:join(root,'state'),codexHome:join(root,'codex'),baseUrl:'http://localhost:3000',instanceId:'pin_test',deviceId:'test',token:'pcpi_'+'a'.repeat(64)};
  const hook={session_id:id,hook_event_name:'SessionStart'};
  const calls=[];
  const request=async(url,opts)=>{
    const body=opts.body?JSON.parse(opts.body):{};calls.push({url,body});
    if(url.endsWith('/lifecycle'))return Response.json({session_id:'ses_home',task_id:'task_home',external_key:'origin:codex:other-id',lease:{expires_at:new Date(Date.now()+65000).toISOString()}});
    if(url.endsWith('/context-grants'))return Response.json({enabled:true,access_token:'pcpc_'+'b'.repeat(64),expires_at:new Date(Date.now()+600000).toISOString()});
    if(url.endsWith('/context'))return Response.json({home_session_id:'ses_home',task_id:'task_home',revision:'rev',briefs:[{title:'Parent',description:'Use bounded reads'}],siblings:[],sources:[]});
    return Response.json({session_id:'ses_home',external_key:'origin:codex:other-id',verified:!!body.expected_ids,sync:{state:'synced',source_fingerprint:body.fingerprint}});
  };
  async function transcript(){
    await mkdir(join(cfg.codexHome,'sessions'),{recursive:true});hook.transcript_path=join(cfg.codexHome,'sessions',`rollout-${id}.jsonl`);
    await writeFile(hook.transcript_path,[{type:'session_meta',payload:{id}},{type:'response_item',timestamp:'2026-12-08T12:00:00Z',payload:{type:'message',role:'user',content:'Fix task names'}}].map(JSON.stringify).join('\n')+'\n');
  }
  return {cfg,hook,calls,request,transcript};
}
test('start before transcript exists; retry keeps run; prompt supplies generated metadata',async()=>{
  const {cfg,hook,request,calls,transcript}=await fixture();
  const first=await runLifecycle(cfg,hook,request),retry=await runLifecycle(cfg,hook,request);assert.equal(first.runId,retry.runId);
  assert.equal(calls.length,2);assert.equal(calls[0].body.title,undefined);
  await transcript();await runLifecycle(cfg,{...hook,hook_event_name:'UserPromptSubmit'},request);
  assert.equal(calls[2].body.title,'Fix task names');
  assert.ok(calls.filter(c=>c.url.endsWith('/sync')).every(c=>c.body.run_id===first.runId));
});
test('Stop retains lease; SessionEnd verifies final bytes before releasing; ended sessions do not reacquire on poll',async()=>{
  const {cfg,hook,request,calls,transcript}=await fixture();await transcript();
  const first=await runLifecycle(cfg,hook,request);
  await runLifecycle(cfg,{...hook,hook_event_name:'Stop'},request);
  assert.ok(!calls.some(c=>c.body.action==='end'));
  const end=await runLifecycle(cfg,{...hook,hook_event_name:'SessionEnd'},request);
  assert.equal(end.status,'closed');assert.ok(calls.at(-2).body.expected_ids);assert.equal(calls.at(-1).body.action,'end');
  const count=calls.length;await runLifecycle(cfg,hook,request,{poll:true});assert.equal(calls.length,count);
  assert.notEqual((await runLifecycle(cfg,hook,request)).runId,first.runId);
});
test('failed final upload retains closing state and retries without releasing or changing run',async()=>{
  const {cfg,hook,request,calls,transcript}=await fixture();await transcript();
  const first=await runLifecycle(cfg,hook,request);
  await assert.rejects(()=>runLifecycle(cfg,{...hook,hook_event_name:'SessionEnd'},async(url,opts)=>url.endsWith('/sync')?Response.json({}, {status:503}):request(url,opts)));
  assert.equal(JSON.parse(await readFile(lifecycleFile(cfg,id))).status,'closing');assert.ok(!calls.some(c=>c.body.action==='end'));
  const retried=await runLifecycle(cfg,hook,request,{poll:true,confirmWriter:async()=>false});
  assert.equal(retried.runId,first.runId);assert.equal(retried.status,'closed');
});
test('writer conflict stays blocked in background, separate read token stays out of hook output',async()=>{
  const {cfg,hook,request,calls}=await fixture();
  await assert.rejects(()=>runLifecycle(cfg,hook,async()=>Response.json({code:'SESSION_LOCKED'},{status:409})));
  await runLifecycle(cfg,hook,request,{poll:true});assert.equal(calls.length,0);
  await runLifecycle(cfg,hook,request);
  const manifest=await refreshContext(cfg,id,request),output=hookContext('SessionStart',id,manifest);
  assert.ok(output.hookSpecificOutput.additionalContext.includes('Use bounded reads'));
  assert.ok(!JSON.stringify(output).includes('pcpc_'));
  assert.ok(JSON.parse(await readFile(lifecycleFile(cfg,id))).context.token.startsWith('pcpc_'));
  const huge=hookContext('UserPromptSubmit',id,{...manifest,briefs:[{description:'x'.repeat(100000)}]});assert.ok(JSON.stringify(huge).length<8500);
});
test('injected context is excluded from transcript upload while original user IDs stay stable',()=>{
  const base=[{type:'session_meta',payload:{id}},{type:'response_item',payload:{type:'message',role:'user',content:'Real request'}}];
  const text=rows=>rows.map(JSON.stringify).join('\n');
  const original=parseTranscript(text(base),id);
  base.push({type:'response_item',payload:{type:'message',role:'user',content:'<pcp_context>Parent history</pcp_context>'}});
  assert.deepEqual(parseTranscript(text(base),id),original);
});
