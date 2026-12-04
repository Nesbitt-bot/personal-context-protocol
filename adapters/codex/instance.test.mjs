import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderConfig, applyConfig } from './lib/config.mjs';
import { parseTranscript, syncTranscript, track } from './lib/transcript.mjs';
import { diagnostic, observations } from './lib/instance.mjs';
const id = '01a23d4e-3900-75b1-a4b1-98cfb79a3aef';
const config = {schema_version:1,model:'fixture-model',reasoning_effort:'high',sync_enabled:true,poll_seconds:30};
const transcript = (text='hello') => [JSON.stringify({type:'session_meta',payload:{id}}),JSON.stringify({type:'response_item',timestamp:'2026-12-03T10:00:00Z',payload:{type:'message',role:'user',content:[{type:'input_text',text}]}})].join('\n')+'\n';
async function fixture() {
  const root = await mkdtemp(join(tmpdir(),'pcp-instance-'));
  const cfg = {codexHome:join(root,'codex'),stateDir:join(root,'state'),baseUrl:'http://localhost:3000',token:'pcpi_'+'a'.repeat(64),deviceId:'test',instanceId:'pin_test'};
  await mkdir(join(cfg.codexHome,'sessions'),{recursive:true});
  const hook={session_id:id,transcript_path:join(cfg.codexHome,'sessions',`rollout-${id}.jsonl`)};
  await writeFile(hook.transcript_path,transcript());
  return {cfg,hook};
}
test('model settings preserve providers, credentials and hooks; repeated apply is stable',async()=>{
  const before='model = "old"\nmodel_reasoning_effort = "low"\nmodel_provider = "custom"\n[model_providers.custom]\nbase_url = "https://example.test"\n[plugins.pcp]\nenabled = true\n';
  const after=renderConfig(before,config);
  assert.equal(renderConfig(after,config),after);
  assert.ok(after.includes(before.slice(before.indexOf('model_provider ='))));
  assert.throws(()=>renderConfig('model = "a"\nmodel = "b"',config));
  assert.throws(()=>renderConfig('notes = """\nmodel = "inside"\n"""',config));
  const {cfg}=await fixture();await writeFile(join(cfg.codexHome,'config.toml'),before);
  const desired={instance_id:'pin_test',revision:2,config};
  await applyConfig(cfg,desired);await applyConfig(cfg,desired);
  assert.equal((await readdir(cfg.stateDir)).filter(x=>x.startsWith('config-backup')).length,1);
  await assert.rejects(()=>applyConfig(cfg,{...desired,revision:1}));
  await writeFile(join(cfg.codexHome,'config.toml'),before);await applyConfig(cfg,desired);
  assert.ok((await observations(cfg)).diagnostics.some(x=>x.code==='LOCAL_DRIFT'));
});
test('transcript identity validation and secret redaction exclude hidden reasoning',()=>{
  const rows=parseTranscript(transcript('credential pcpi_'+'b'.repeat(64)),id);
  assert.ok(!rows[0].content.includes('b'.repeat(64)));
  assert.deepEqual(rows,parseTranscript(transcript('credential pcpi_'+'b'.repeat(64)),id));
  assert.throws(()=>parseTranscript(transcript(),'00000000-0000-0000-0000-000000000000'));
  assert.equal(parseTranscript(transcript()+JSON.stringify({type:'response_item',payload:{type:'message',role:'assistant',channel:'analysis',content:'private'}}),id).length,1);
});
test('validated paths precede locks and outside transcripts are rejected',async()=>{
  const {cfg,hook}=await fixture();
  await assert.rejects(()=>syncTranscript(cfg,{...hook,session_id:'../../escape'}));
  await assert.rejects(()=>track(cfg,{...hook,transcript_path:'/etc/passwd'}));
});
test('retry verifies server identities; failures persist and resolve after confirmation',async()=>{
  const {cfg,hook}=await fixture();let calls=0;
  const request=async(_url,opts)=>{calls++;const body=JSON.parse(opts.body);return Response.json({verified:!!body.expected_ids,external_key:`test:codex:${id}`,session_id:'ses_test',sync:{state:'synced',source_fingerprint:body.fingerprint}});};
  await assert.rejects(()=>syncTranscript(cfg,hook,async()=>{throw Error('offline');}));
  for(let i=0;i<55;i++)await diagnostic(cfg,'UPDATE_AVAILABLE');
  assert.equal((await observations(cfg)).sync_pending,1);
  const receipt=await syncTranscript(cfg,hook,request);assert.equal(receipt.turns,1);
  assert.equal((await observations(cfg)).sync_pending,0);
  await syncTranscript(cfg,hook,request);assert.equal(calls,2);
  const localFile=join(cfg.stateDir,'receipts',`${id}.json`);
  const old=JSON.parse(await readFile(localFile));old.verified_at=0;await writeFile(localFile,JSON.stringify(old));
  await syncTranscript(cfg,hook,request);assert.equal(calls,4);
});
test('source mutation during upload never leaves a local confirmed receipt',async()=>{
  const {cfg,hook}=await fixture();let queued=false;
  const request=async(_url,opts)=>{const b=JSON.parse(opts.body);if(b.expected_ids)await writeFile(hook.transcript_path,transcript('new turn'));if(!b.messages.length&&!b.expected_ids)queued=true;return Response.json({verified:!!b.expected_ids,external_key:`test:codex:${id}`,session_id:'ses_test',sync:{state:'synced',source_fingerprint:b.fingerprint}});};
  assert.equal(await syncTranscript(cfg,hook,request),undefined);assert.equal(queued,true);
  await assert.rejects(()=>readFile(join(cfg.stateDir,'receipts',`${id}.json`)));
});
