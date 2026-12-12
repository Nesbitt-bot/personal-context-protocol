import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, symlink, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { atomic, json } from './lib/instance.mjs';
import { configureRecovery, recoverLaunches } from './lib/discovery.mjs';
import { lifecycleFile, runLifecycle } from './lib/lifecycle.mjs';

const id='01a26797-4086-7f02-919f-aa29fb245140';
const linux={skip:process.platform!=='linux'};
async function fixture(t){
  const cwd=await realpath(await mkdtemp(join(tmpdir(),'pcp-discover-')));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  const cfg={stateDir:join(cwd,'state'),codexHome:cwd,instanceId:'pin_test',baseUrl:'http://localhost:3000'};
  const settings={instance_id:cfg.instanceId,purpose:'upload',config:{sync_enabled:true}};
  await atomic(join(cfg.stateDir,'settings.json'),JSON.stringify(settings));
  const git=async()=>({stdout:'git@example.test:Owner/PCP.git'});
  const enable=()=>configureRecovery(cfg,'on',cwd,git);
  const owner={fd:join(cwd,'fd'),path:join(cwd,'lock')};
  await symlink(owner.path,owner.fd);
  const path=join(cwd,'sessions',`rollout-${id}.jsonl`);
  const name=()=>atomic(join(cwd,'session_index.jsonl'),JSON.stringify({id,thread_name:'Repair missing session'}));
  const write=(overrides={})=>atomic(path,[
    {type:'session_meta',payload:{id,cwd,source:'vscode',timestamp:new Date().toISOString(),...overrides}},
    {type:'response_item',payload:{type:'message',role:'user',content:'Fix the watcher'}},
  ].map(JSON.stringify).join('\n')+'\n');
  const calls=[];
  const request=async(url,opts)=>{
    const body=JSON.parse(opts.body);calls.push(body);
    return Response.json({session_id:'ses_test',task_id:'tsk_child',external_key:'native',lease:{},
      verified:!!body.expected_ids,sync:{state:'synced',source_fingerprint:body.fingerprint}});
  };
  const scan=(policy=settings,send=request,repo=git)=>recoverLaunches(cfg,policy,send,{git:repo,candidates:()=>[{id,owner,path}]});
  const state=()=>json(lifecycleFile(cfg,id),null);
  return {cfg,settings,owner,enable,write,name,scan,calls,state,request};
}

test('a new live thread waits for its name, registers under its repository and verifies sync once',linux,async t=>{
  const f=await fixture(t);await f.enable();await f.write();await f.scan();
  assert.equal(await f.state(),null);
  await f.name();await f.scan();await f.scan();
  assert.equal(f.calls.filter(c=>c.action==='start').length,1);
  assert.equal(f.calls[0].project_key,'git:example.test/owner/pcp');
  assert.equal(f.calls[0].title,'Repair missing session');
  assert.equal(f.calls.at(-1).expected_ids.length,1);
  assert.equal((await f.state()).taskId,'tsk_child');
  assert.equal((await json(join(f.cfg.stateDir,'receipts',id+'.json'))).turns,1);
});

test('recovery requires local opt-in, matching upload scope, fresh checkout metadata and live owner',linux,async t=>{
  const f=await fixture(t);await f.name();await f.write();await f.scan();
  await f.enable();await f.write();
  for(const change of [{config:{sync_enabled:false}},{purpose:'resume'},{session_id:'ses_x'},{instance_id:'other'}]){
    await f.scan({...f.settings,...change});
  }
  await f.scan(undefined,undefined,async()=>({stdout:'git@example.test:other/project.git'}));
  for(const change of [{timestamp:'2020-01-01T00:00:00Z'},{cwd:'/other'},{source:'subagent'},{id:'other'}]){
    await f.write(change);await f.scan();
  }
  await f.write();await unlink(f.owner.fd);await f.scan();
  await configureRecovery(f.cfg,'off');await symlink(f.owner.path,f.owner.fd);await f.scan();
  assert.equal(await f.state(),null);assert.equal(f.calls.length,0);
});

test('a concurrent start and failed registration keep one run for the poll retry',linux,async t=>{
  const f=await fixture(t);await f.enable();await f.name();await f.write();
  let run;
  await f.scan(undefined,async(url,opts)=>{
    run=JSON.parse(opts.body).run_id;
    await runLifecycle(f.cfg,{session_id:id,hook_event_name:'SessionStart'},f.request);
    return Response.json({},{status:503});
  });
  assert.ok(run);assert.equal(f.calls.length,0);
  const hook=await json(join(f.cfg.stateDir,'sessions',id+'.json'));
  await runLifecycle({...f.cfg,instanceId:'other'},hook,f.request,{poll:true});
  assert.equal(f.calls.length,0);
  await runLifecycle(f.cfg,hook,f.request,{poll:true});
  assert.equal(f.calls[0].run_id,run);assert.equal(f.calls[0].project_key,'git:example.test/owner/pcp');
  assert.equal((await f.state()).status,'active');
});

test('the watcher never reopens closed or fenced runs',linux,async t=>{
  const f=await fixture(t);await f.enable();await f.name();await f.write();
  for(const status of ['closed','blocked']){
    await atomic(lifecycleFile(f.cfg,id),JSON.stringify({status}));await f.scan();
    assert.deepEqual(await f.state(),{status});
  }
  assert.equal(f.calls.length,0);
});
