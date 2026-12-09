import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import postgres from 'postgres';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const base=process.env.PCP_TEST_DATABASE_URL || '';
const enabled=Boolean(base) && /test/i.test(new URL(base || 'postgres://x/none').pathname);
const url=enabled?new URL(base):null;
if(url){url.pathname+='_lifecycle';process.env.DATABASE_URL=url.toString();}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
describe.skipIf(!enabled)('session lifecycle and task context (PostgreSQL)',()=>{
  let raw:ReturnType<typeof postgres>;
  let browser:{sessionValue:string;csrfValue:string},other:typeof browser;
  let lifecycle:typeof import('../src/app/api/v1/plugin/lifecycle/route');
  let sync:typeof import('../src/app/api/v1/plugin/sync/route');
  let policy:typeof import('../src/app/api/v1/tasks/[id]/context-policy/route');
  let grants:typeof import('../src/app/api/v1/plugin/context-grants/route');
  let context:typeof import('../src/app/api/v1/agent/context/route');
  let history:typeof import('../src/app/api/v1/agent/context/sources/[id]/messages/route');
  const token='pcpi_'+'a'.repeat(64),native=randomUUID();
  let run=randomUUID(),sessionId:string,taskId:string,readToken:string;
  function req(body:unknown=undefined,auth:string|typeof browser=token,method='POST',query=''){
    const headers:Record<string,string>={'content-type':'application/json'};
    if(typeof auth==='string')headers.authorization=`Bearer ${auth}`;
    else {headers.cookie=`__Host-pcp_session=${auth.sessionValue}`;headers['x-pcp-csrf']=auth.csrfValue;}
    return new NextRequest(`https://pcp.test/api/v1/agent/context${query}`,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  }
  const start=(runId=run,extra={})=>lifecycle.POST(req({native_id:native,run_id:runId,action:'start',...extra}));
  const issue=async()=>{const r=await grants.POST(req({native_id:native,run_id:run}));expect(r.status).toBe(200);return (await r.json()).access_token as string;};
  beforeAll(async()=>{
    const admin=postgres(base,{max:1,onnotice:()=>{}}),name=url!.pathname.slice(1);
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);await admin.unsafe(`CREATE DATABASE "${name}"`);await admin.end();
    raw=postgres(url!.toString(),{max:5,onnotice:()=>{}});
    for(let i=0;i<2;i++)execFileSync('node',['scripts/deploy-init.js'],{env:{...process.env,PCP_ADMIN_TOKEN:'x'.repeat(40)},stdio:'pipe'});
    expect((await raw`SELECT column_name FROM information_schema.columns WHERE table_name='topics' AND column_name='external_key'`)).toHaveLength(1);
    const {ensureDatabaseSchema}=await import('../src/lib/setup-schema');await ensureDatabaseSchema();
    await raw`INSERT INTO users(id,oidc_issuer,oidc_sub,display_name) VALUES ('u1','https://id.test','one','One'),('u2','https://id.test','two','Two')`;
    await raw`INSERT INTO plugin_instances(id,owner_user_id,device_id,label,token_hash,desired_config,credential_expires_at) VALUES ('pin_life','u1','life','Lifecycle',${hash(token)},${raw.json({schema_version:1,sync_enabled:true,poll_seconds:30})},now()+interval '1 day')`;
    const {createWebSession}=await import('../src/lib/web-session');browser=await createWebSession('u1');other=await createWebSession('u2');
    lifecycle=await import('../src/app/api/v1/plugin/lifecycle/route');sync=await import('../src/app/api/v1/plugin/sync/route');
    policy=await import('../src/app/api/v1/tasks/[id]/context-policy/route');grants=await import('../src/app/api/v1/plugin/context-grants/route');
    context=await import('../src/app/api/v1/agent/context/route');history=await import('../src/app/api/v1/agent/context/sources/[id]/messages/route');
  },30000);
  afterAll(async()=>{await raw?.end();});
  it('concurrent starts elect exactly one writer; retry resolves same session and task',async()=>{
    const challenger=randomUUID();const responses=await Promise.all([start(),start(challenger)]);
    expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
    if(responses[1].status===200)run=challenger;
    const first=await responses.find(r=>r.status===200)!.json();sessionId=first.session_id;taskId=first.task_id;
    const again=await (await start()).json();expect(again.session_id).toBe(sessionId);expect(again.task_id).toBe(taskId);
    expect(Number((await raw`SELECT count(*) AS n FROM sessions`)[0].n)).toBe(1);
  });
  it('generates task names and summaries but preserves human naming and consolidated tasks',async()=>{
    expect((await start(run,{title:'Implement shared goals',summary:'Read parent goals safely'})).status).toBe(200);
    expect((await raw`SELECT title,description FROM tasks WHERE id=${taskId}`)[0]).toMatchObject({title:'Implement shared goals',description:'Read parent goals safely'});
    await raw`UPDATE tasks SET title='Human task',description='Owner goal' WHERE id=${taskId}`;
    await raw`UPDATE sessions SET title='Human session' WHERE id=${sessionId}`;
    await start(run,{title:'Generated replacement',summary:'New automatic summary'});
    expect((await raw`SELECT title FROM tasks WHERE id=${taskId}`)[0].title).toBe('Human task');
    expect((await raw`SELECT title FROM sessions WHERE id=${sessionId}`)[0].title).toBe('Human session');
  });
  it('requires writer run for sync; SQL fence rejects alternative ingestion; verified retry is idempotent',async()=>{
    const body={native_id:native,fingerprint:'b'.repeat(64),messages:[{external_id:'m1',role:'user',content:'Lifecycle test'}]};
    expect((await sync.POST(req(body))).status).toBe(409);
    expect((await sync.POST(req({...body,run_id:randomUUID()}))).status).toBe(409);
    expect((await sync.POST(req({...body,run_id:run}))).status).toBe(200);
    expect((await sync.POST(req({...body,run_id:run}))).status).toBe(200);
    const checked=await sync.POST(req({...body,run_id:run,messages:[],expected_ids:['m1'],expected_hash:hash(JSON.stringify([['m1','user','Lifecycle test']]))}));
    expect((await checked.json()).verified).toBe(true);
    await expect(raw`INSERT INTO messages(id,session_id,ordinal,role,content,observed_at) VALUES ('bypass',${sessionId},2,'user','unauthorized',now())`).rejects.toThrow('SESSION_LOCK_REQUIRED');
  });
  it('sharing requires explicit owner policy and separate credential; does not widen upload token',async()=>{
    expect(await issue()).toBeUndefined();
    await raw`INSERT INTO tasks(id,title,description,owner_user_id) VALUES ('parent','Parent','Preserve isolation','u1'),('sibling','Sibling','Sibling assignment','u1'),('foreign','Foreign',NULL,'u2'),('unrelated','Unrelated',NULL,'u1')`;
    await raw`UPDATE tasks SET parent_id='parent' WHERE id IN (${taskId},'sibling','foreign')`;
    await raw`INSERT INTO sessions(id,title,task_id,owner_user_id,class) VALUES ('sib','Sibling session','sibling','u1','trusted'),('foreign_source','Foreign session','sibling','u2','trusted'),('group_source','Group session','sibling','u1','group'),('root_source','Unrelated','unrelated','u1','trusted')`;
    await raw`INSERT INTO messages(id,session_id,ordinal,role,content,observed_at) VALUES ('s1','sib',1,'assistant','Use lease before writing',now()),('s2','sib',2,'user','Keep reads separate',now())`;
    const body={enabled:true,instance_ids:['pin_life'],revision:0},params={params:{id:'parent'}};
    expect((await policy.PUT(req(body,other,'PUT'),params)).status).toBe(404);
    expect((await policy.PUT(req(body,{...browser,csrfValue:'bad'},'PUT'),params)).status).toBe(403);
    expect((await policy.PUT(req(body,browser,'PUT'),params)).status).toBe(200);
    expect((await policy.PUT(req(body,browser,'PUT'),params)).status).toBe(409);
    readToken=await issue();expect(readToken).toMatch(/^pcpc_/);
    const [stored]=await raw`SELECT token_hash FROM task_context_grants`;expect(stored.token_hash).toBe(hash(readToken));
    expect((await context.GET(req(undefined,token,'GET'))).status).toBe(401);
    expect((await sync.POST(req({native_id:native,run_id:run,messages:[],fingerprint:'a'.repeat(64)},readToken))).status).toBe(401);
    const manifest=await (await context.GET(req(undefined,readToken,'GET'))).json();
    expect(manifest.briefs.map((b:{task_id:string})=>b.task_id)).toEqual(['parent',taskId]);
    expect(manifest.siblings.map((b:{id:string})=>b.id)).toEqual(['sibling']);
    expect(manifest.sources.map((s:{id:string})=>s.id).sort()).toEqual([sessionId,'sib'].sort());
    expect(JSON.stringify(manifest)).not.toContain('topic_id');
    const first=await (await history.GET(req(undefined,readToken,'GET','?limit=1'),{params:{id:'sib'}})).json();
    expect(first.messages[0].content).toBe('Use lease before writing');expect(first.next_after).toBe(1);
    const second=await (await history.GET(req(undefined,readToken,'GET',`?after=1&snapshot=${first.snapshot}`),{params:{id:'sib'}})).json();expect(second.messages).toHaveLength(1);
    expect((await history.GET(req(undefined,readToken,'GET'),{params:{id:'foreign_source'}})).status).toBe(404);
  });
  it('refresh sees edited goals; reparent, policy revoke and grant expiry invalidate reads',async()=>{
    await raw`UPDATE tasks SET description='Updated parent goal' WHERE id='parent'`;
    expect((await (await context.GET(req(undefined,readToken,'GET'))).json()).briefs[0].description).toBe('Updated parent goal');
    await raw`UPDATE tasks SET parent_id=NULL WHERE id=${taskId}`;
    expect((await context.GET(req(undefined,readToken,'GET'))).status).toBe(401);
    await raw`UPDATE tasks SET parent_id='parent' WHERE id=${taskId}`;readToken=await issue();
    await raw`UPDATE task_context_grants SET expires_at=now()-interval '1 second'`;
    expect((await context.GET(req(undefined,readToken,'GET'))).status).toBe(401);readToken=await issue();
    expect((await policy.PUT(req({enabled:false,instance_ids:[],revision:1},browser,'PUT'),{params:{id:'parent'}})).status).toBe(200);
    expect((await context.GET(req(undefined,readToken,'GET'))).status).toBe(403);
  });
  it('expiry and takeover fence the old run; end retires the writer permanently',async()=>{
    await raw`UPDATE session_writer_locks SET expires_at=now()-interval '1 second' WHERE session_id=${sessionId}`;
    expect((await lifecycle.POST(req({native_id:native,run_id:run,action:'heartbeat'}))).status).toBe(409);
    const old=run;run=randomUUID();expect((await start()).status).toBe(200);
    expect((await start(old)).status).toBe(409);
    expect((await lifecycle.POST(req({native_id:native,run_id:old,action:'end'}))).status).toBe(200);
    expect((await lifecycle.POST(req({native_id:native,run_id:run,action:'heartbeat'}))).status).toBe(200);
    expect((await lifecycle.POST(req({native_id:native,run_id:run,action:'end'}))).status).toBe(200);
    expect((await start()).status).toBe(409);
    expect((await sync.POST(req({native_id:native,messages:[],fingerprint:'a'.repeat(64)}))).status).toBe(409);
  });
});
