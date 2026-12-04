import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import postgres from 'postgres';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const base = process.env.PCP_TEST_DATABASE_URL || '';
const enabled = Boolean(base) && /test/i.test(new URL(base || 'postgres://x/none').pathname);
const url = enabled ? new URL(base) : null;
if (url) { url.pathname += '_plugins'; process.env.DATABASE_URL = url.toString(); }
const config = { schema_version: 1, sync_enabled: true, poll_seconds: 30 };
const legacyConfig = { ...config, model: 'fixture-model', reasoning_effort: 'high' };
const unknownConfig = { ...config, model: null, reasoning_effort: null };
const native = '01a23d4e-3900-75b1-a4b1-98cfb79a3aef', fingerprint = 'a'.repeat(64);
describe.skipIf(!enabled)('owner scoped plugin settings and verified sync (PostgreSQL)', () => {
  let raw: ReturnType<typeof postgres>;
  let browser: { sessionValue: string; csrfValue: string };
  let other: typeof browser;
  let instances: typeof import('../src/app/api/v1/plugin-instances/route');
  let checkin: typeof import('../src/app/api/v1/plugin/check-in/route');
  let sync: typeof import('../src/app/api/v1/plugin/sync/route');
  let handoff: typeof import('../src/app/api/v1/plugin/handoff/route');
  let bindRequest: typeof import('../src/app/api/v1/plugin/bind/request/route');
  let bindStatus: typeof import('../src/app/api/v1/plugin/bind/status/route');
  let bindApprove: typeof import('../src/app/api/v1/plugin/bind/approve/route');
  let bindPoll: typeof import('../src/app/api/v1/plugin/bind/poll/route');
  let token: string, instanceId: string;
  function req(body?: unknown, auth?: string | typeof browser, method = 'POST') {
    const headers: Record<string,string> = {'content-type':'application/json'};
    if (typeof auth === 'string') headers.authorization = `Bearer ${auth}`;
    else if (auth) { headers.cookie = `__Host-pcp_session=${auth.sessionValue}`; headers['x-pcp-csrf']=auth.csrfValue; }
    return new NextRequest('https://pcp.test/api/v1/plugin', {method,headers,...(body === undefined ? {} : {body:JSON.stringify(body)})});
  }
  beforeAll(async()=>{
    const admin=postgres(base,{max:1,onnotice:()=>{}});
    const name=url!.pathname.slice(1).replace(/"/g,'');
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE "${name}"`);await admin.end();
    raw=postgres(url!.toString(),{max:2,onnotice:()=>{}});
    for(let i=0;i<2;i++)execFileSync('node',['scripts/deploy-init.js'],{env:{...process.env,PCP_ADMIN_TOKEN:'x'.repeat(40)},stdio:'pipe'});
    const {ensureDatabaseSchema}=await import('../src/lib/setup-schema');await ensureDatabaseSchema();
    await raw`INSERT INTO users (id,oidc_issuer,oidc_sub,display_name) VALUES ('usr_plugin','https://idp.test','plugin','Plugin test'),('usr_other','https://idp.test','other','Other test')`;
    const {createWebSession}=await import('../src/lib/web-session');
    browser=await createWebSession('usr_plugin');other=await createWebSession('usr_other');
    instances=await import('../src/app/api/v1/plugin-instances/route');checkin=await import('../src/app/api/v1/plugin/check-in/route');sync=await import('../src/app/api/v1/plugin/sync/route');handoff=await import('../src/app/api/v1/plugin/handoff/route');
    bindRequest=await import('../src/app/api/v1/plugin/bind/request/route');bindStatus=await import('../src/app/api/v1/plugin/bind/status/route');bindApprove=await import('../src/app/api/v1/plugin/bind/approve/route');bindPoll=await import('../src/app/api/v1/plugin/bind/poll/route');
  },30000);
  afterAll(async()=>{await raw?.end();});
  it('enrollment requires browser and CSRF; credential is hashed and owner isolated',async()=>{
    const body={label:'Fixture',device_id:'fixture',config};
    expect((await instances.POST(req(body))).status).toBe(401);
    expect((await instances.POST(req(body,{...browser,csrfValue:'wrong'}))).status).toBe(403);
    const response=await instances.POST(req(body,browser));expect(response.status).toBe(201);
    const data=await response.json();token=data.token;instanceId=data.id;
    const [row]=await raw`SELECT token_hash, desired_config FROM plugin_instances WHERE id=${instanceId}`;expect(row.token_hash).not.toContain(token);expect(row.token_hash).toHaveLength(64);expect(row.desired_config).toEqual(unknownConfig);
    const list=await (await instances.GET(req(undefined,other,'GET'))).json();expect(list.instances).toHaveLength(0);
    expect((await instances.PATCH(req({id:instanceId,revision:1,config},other,'PATCH'))).status).toBe(409);
    expect((await instances.GET(req(undefined,token,'GET'))).status).toBe(401);
  });
  it('bind link requires approval and authorizes only the originating device secret', async()=>{
    const metadata={device_id:'bind-device',label:'Bind fixture',plugin_version:'0.4.1',platform:'linux',capabilities:['settings.pull.v1'],suggested_config:legacyConfig,credential_hash:createHash('sha256').update('pcpi_'+'c'.repeat(64)).digest('hex')};
    const started=await bindRequest.POST(req(metadata));expect(started.status).toBe(201);const pending=await started.json();
    expect(pending.approval_url).not.toContain('pcpi_');
    const status=await bindStatus.POST(req({bind_id:pending.bind_id,bind_code:pending.bind_code},browser));expect(status.status).toBe(200);expect((await status.json()).suggested_config).toEqual(unknownConfig);
    expect((await bindApprove.POST(req({bind_id:pending.bind_id,bind_code:pending.bind_code,config},undefined))).status).toBe(401);
    expect((await bindApprove.POST(req({bind_id:pending.bind_id,bind_code:pending.bind_code,config},{...browser,csrfValue:'wrong'}))).status).toBe(403);
    expect((await bindPoll.POST(req({bind_id:pending.bind_id,poll_code:pending.bind_code.slice(5)}))).status).toBe(410);
    expect((await bindPoll.POST(req({bind_id:pending.bind_id,poll_code:pending.poll_code}))).status).toBe(202);
    expect((await checkin.POST(req({},'pcpi_'+'c'.repeat(64)))).status).toBe(401);
    expect((await bindApprove.POST(req({bind_id:pending.bind_id,bind_code:pending.bind_code,config:legacyConfig},browser))).status).toBe(200);
    expect((await raw`SELECT desired_config FROM plugin_instances WHERE device_id='bind-device'`)[0].desired_config).toEqual(unknownConfig);
    const first=await bindPoll.POST(req({bind_id:pending.bind_id,poll_code:pending.poll_code}));expect(first.status).toBe(200);const delivered=await first.json();expect(delivered.token).toBeUndefined();
    expect((await bindPoll.POST(req({bind_id:pending.bind_id,poll_code:pending.poll_code}))).status).toBe(200);
    expect((await bindApprove.POST(req({bind_id:pending.bind_id,bind_code:pending.bind_code,config},other))).status).toBe(409);
    expect((await checkin.POST(req({protocol:1,plugin_version:'0.4.0',agent_version:'fixture',platform:'linux',capabilities:[],applied_revision:0,config_state:'pending',effective_model:null,diagnostics:[]},'pcpi_'+'c'.repeat(64)))).status).toBe(200);
  });
  it('expired and incorrect browser links cannot enroll a device',async()=>{
    const started=await bindRequest.POST(req({device_id:'expired',label:'Expired',plugin_version:'0.4.1',platform:'linux',capabilities:[],credential_hash:'d'.repeat(64)}));
    const pending=await started.json();
    expect((await bindApprove.POST(req({bind_id:pending.bind_id,bind_code:'pcpb_'+'e'.repeat(64),config},browser))).status).toBe(409);
    await raw`UPDATE plugin_bind_requests SET expires_at=now()-interval '1 minute' WHERE id=${pending.bind_id}`;
    expect((await bindApprove.POST(req({bind_id:pending.bind_id,bind_code:pending.bind_code,config},browser))).status).toBe(409);
    expect((await bindPoll.POST(req({bind_id:pending.bind_id,poll_code:pending.poll_code}))).status).toBe(410);
  });
  it('check-in accepts only instance reports and settings edits compare revisions',async()=>{
    const report={protocol:1,plugin_version:'0.4.0',agent_version:'fixture',platform:'linux',capabilities:[],applied_revision:0,config_state:'pending',effective_model:null,diagnostics:[]};
    expect((await checkin.POST(req(report,browser))).status).toBe(401);
    expect((await checkin.POST(req({...report,config},token))).status).toBe(400);
    await raw`UPDATE plugin_instances SET desired_config=${raw.json(legacyConfig)} WHERE id=${instanceId}`;
    const checked=await checkin.POST(req(report,token));expect(checked.status).toBe(200);expect((await checked.json()).config).toEqual(unknownConfig);
    const listed=await (await instances.GET(req(undefined,browser,'GET'))).json();expect(listed.instances.find((row:{id:string})=>row.id===instanceId).desired_config).toEqual(unknownConfig);
    expect((await instances.PATCH(req({id:instanceId,revision:1,config:legacyConfig},browser,'PATCH'))).status).toBe(200);
    expect((await raw`SELECT desired_config FROM plugin_instances WHERE id=${instanceId}`)[0].desired_config).toEqual(unknownConfig);
    expect((await instances.PATCH(req({id:instanceId,revision:1,config:legacyConfig},browser,'PATCH'))).status).toBe(409);
  });
  it('sync is idempotent, owner-bound and cannot hand off incomplete or edited records',async()=>{
    const body={native_id:native,fingerprint,messages:[{external_id:'turn-one',role:'user',content:'hello',provider:'codex'}]};
    const [first,second]=await Promise.all([sync.POST(req(body,token)),sync.POST(req(body,token))]);expect(first.status).toBe(200);expect(second.status).toBe(200);
    const key=`fixture:codex:${native}`;
    expect((await handoff.POST(req({source_key:key},token))).status).toBe(409);
    expect((await sync.POST(req({...body,messages:[],expected_ids:['missing'],expected_hash:'a'.repeat(64)},token))).status).toBe(409);
    const confirmed=await sync.POST(req({...body,messages:[],expected_ids:['turn-one'],expected_hash:createHash('sha256').update(JSON.stringify([['turn-one','user','hello']])).digest('hex')},token));expect(confirmed.status).toBe(200);
    const result=await confirmed.json();expect(result.sync.state).toBe('synced');
    expect(Number((await raw`SELECT count(*) AS n FROM messages WHERE session_id=${result.session_id}`)[0].n)).toBe(1);
    const collision = await sync.POST(req({...body,messages:[{...body.messages[0],content:'different bytes'}]},token));
    expect(collision.status).toBe(409);
    expect((await handoff.POST(req({source_key:key},token))).status).toBe(409);
    expect((await sync.POST(req({...body,messages:[],expected_ids:['turn-one'],expected_hash:createHash('sha256').update(JSON.stringify([['turn-one','user','hello']])).digest('hex')},token))).status).toBe(200);
    const snapshot=await handoff.POST(req({source_key:key},token));expect(snapshot.status).toBe(200);expect((await snapshot.json()).transcript).toContain('hello');
    await raw`UPDATE messages SET content='human edit' WHERE session_id=${result.session_id}`;
    expect((await handoff.POST(req({source_key:key},token))).status).toBe(409);
    await raw`UPDATE sessions SET owner_user_id='usr_other' WHERE id=${result.session_id}`;
    expect((await sync.POST(req(body,token))).status).toBe(403);
    expect((await handoff.POST(req({source_key:key},token))).status).toBe(404);
  });
  it('migration clears legacy model policy without changing identity, sync settings or credentials',async()=>{
    const legacy={...legacyConfig,sync_enabled:false,poll_seconds:90};
    await raw`UPDATE plugin_instances SET desired_config=${raw.json(legacy)} WHERE id=${instanceId}`;
    await raw`UPDATE plugin_bind_requests SET desired_config=${raw.json(legacy)} WHERE device_id='bind-device'`;
    const [before]=await raw`SELECT * FROM plugin_instances WHERE id=${instanceId}`;
    const {readFileSync}=await import('node:fs');const migration=readFileSync('drizzle/029_plugin_unknown_model.sql','utf8');
    for(let i=0;i<2;i++)await raw.unsafe(migration);
    const [after]=await raw`SELECT * FROM plugin_instances WHERE id=${instanceId}`;
    expect(after).toEqual({...before,desired_config:{...legacy,model:null,reasoning_effort:null}});
    expect((await raw`SELECT desired_config FROM plugin_bind_requests WHERE device_id='bind-device'`)[0].desired_config).toEqual({...legacy,model:null,reasoning_effort:null});
    // Both deploy and runtime bootstrap preserve the normalized rows on repeat.
    execFileSync('node',['scripts/deploy-init.js'],{env:{...process.env,PCP_ADMIN_TOKEN:'x'.repeat(40)},stdio:'pipe'});
    expect((await raw`SELECT * FROM plugin_instances WHERE id=${instanceId}`)[0]).toEqual(after);
  });
  it('lists instances by last activity, with never-seen devices last and stable ties',async()=>{
    const ids:string[]=[];
    for(const device of ['recent','older','unseen','tie']) {
      const response=await instances.POST(req({label:device,device_id:device,config},browser));
      expect(response.status).toBe(201);ids.push((await response.json()).id);
    }
    await raw`UPDATE plugin_instances SET last_seen_at='2026-12-04T12:00:00Z',created_at='2026-12-01T12:00:00Z' WHERE id=${ids[0]}`;
    await raw`UPDATE plugin_instances SET last_seen_at='2026-12-03T12:00:00Z',created_at='2026-12-02T12:00:00Z' WHERE id=${ids[1]}`;
    await raw`UPDATE plugin_instances SET last_seen_at=null,created_at='2026-12-04T12:00:00Z' WHERE id=${ids[2]}`;
    await raw`UPDATE plugin_instances SET last_seen_at='2026-12-04T12:00:00Z',created_at='2026-12-02T12:00:00Z' WHERE id=${ids[3]}`;
    const list=await (await instances.GET(req(undefined,browser,'GET'))).json();
    expect(list.instances.map((row:{id:string})=>row.id).filter((id:string)=>ids.includes(id))).toEqual([ids[3],ids[0],ids[1],ids[2]]);
    const otherList=await (await instances.GET(req(undefined,other,'GET'))).json();
    expect(otherList.instances.some((row:{id:string})=>ids.includes(row.id))).toBe(false);
  });
  it('revoked credentials cannot check in or sync',async()=>{
    expect((await instances.PATCH(req({id:instanceId,revision:2,revoke:true},browser,'PATCH'))).status).toBe(200);
    expect((await checkin.POST(req({},token))).status).toBe(401);
    expect((await sync.POST(req({},token))).status).toBe(401);
  });
});
