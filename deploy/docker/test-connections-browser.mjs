// Run against an isolated initialized server/database, never a production user.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import postgres from 'postgres';
const base = process.env.PCP_UI_BASE;
const database = process.env.PCP_TEST_DATABASE_URL;
if (!base || !database || !/test/.test(new URL(database).pathname)) throw Error('Browser verification refused: connections / fixture setup - isolated test database required');
const { chromium } = createRequire(`${process.env.PCP_PLAYWRIGHT_MODULES}/`)('playwright-core');
const browser = await chromium.launch({headless:true,executablePath:process.env.PCP_CHROMIUM_EXECUTABLE,args:['--no-sandbox']});
const raw = postgres(database,{onnotice:()=>{}});
const root = await mkdtemp(join(tmpdir(),'pcp-connections-e2e-'));
const exec = promisify(execFile), children=[];
try {
  const uid = `usr_browser_${randomUUID()}`, session=randomBytes(32).toString('hex'), csrf=randomBytes(32).toString('hex');
  const hash = x=>createHash('sha256').update(x).digest('hex');
  await raw`INSERT INTO users(id,oidc_issuer,oidc_sub,display_name) VALUES (${uid},'https://fixture.test',${uid},'Connection test member')`;
  await raw`INSERT INTO web_sessions(id_hash,user_id,csrf_hash,expires_at) VALUES (${hash(session)},${uid},${hash(csrf)},now()+interval '1 hour')`;
  const context=await browser.newContext({viewport:{width:1280,height:800}});
  await context.addCookies([{name:'__Host-pcp_session',value:session,url:base.replace('http:','https:'),secure:true,httpOnly:true},{name:'__Host-pcp_csrf',value:csrf,url:base.replace('http:','https:'),secure:true}]);
  const page=await context.newPage(), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  async function login(name, shortCode=false) {
    const file=join(root,`${name}.json`);
    const child=spawn(process.execPath,['adapters/codex/bin/pcp-sync.mjs','login','--base',base,'--config',file,'--no-browser'],{stdio:['ignore','pipe','pipe']});
    children.push(child);
    let output=''; child.stdout.on('data',x=>{output+=x;}); child.stderr.on('data',x=>{output+=x;});
    const completion=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>code===0?resolve():reject(Error(`Helper login failed (${code})`)));});
    completion.catch(()=>{});
    for(let i=0;i<200&&!output.includes('/settings/plugin-bind#');i++)await new Promise(r=>setTimeout(r,50));
    const link=output.match(/https?:\/\/[^\s]+\/settings\/plugin-bind#[^\s]+/)?.[0]; assert.ok(link,'helper prints approval link');
    if(shortCode) {
      await page.goto(`${base}/settings/plugin-bind`);
      await page.getByLabel('Device code').fill(new URLSearchParams(new URL(link).hash.slice(1)).get('code'));
      await page.getByRole('button',{name:'Review connection'}).click();
    } else await page.goto(link);
    await page.getByRole('button',{name:'Approve this device'}).click();
    await page.waitForURL('**/settings#installed-plugins');
    await completion;
    await page.getByRole('heading',{name:'Connections',exact:true}).waitFor();
    const cfg=JSON.parse(await readFile(file,'utf8'));
    const [instance]=await raw`SELECT id,device_id FROM plugin_instances WHERE token_hash=${hash(cfg.token)}`;
    return {file,cfg,instance};
  }
  // Existing plugin pairing shares the same browser authorization surface.
  const pluginSecret = 'pcpi_' + randomBytes(32).toString('hex');
  const pluginRequest = await context.request.post(base+'/api/v1/plugin/bind/request',{data:{device_id:'browser-'+randomUUID(),label:'Plugin fixture',plugin_version:'0.4.4',platform:'linux',capabilities:[],credential_hash:hash(pluginSecret)}});
  assert.equal(pluginRequest.status(),201); const binding=await pluginRequest.json();
  await page.goto(binding.approval_url);await page.getByRole('button',{name:'Approve this device'}).click();await page.waitForURL('**/settings#installed-plugins');
  const poll=()=>context.request.post(base+'/api/v1/plugin/bind/poll',{data:{bind_id:binding.bind_id,poll_code:binding.poll_code}});
  assert.equal((await poll()).status(),200);assert.equal((await poll()).status(),409);
  const source=await login('source');
  const messages=[{external_id:'turn-1',role:'user',content:'Browser migration fixture'},{external_id:'turn-2',role:'assistant',content:'Verified continuation'}];
  const input=join(root,'transcript.json');await writeFile(input,JSON.stringify(messages));
  const native=randomUUID();
  const upload=()=>exec(process.execPath,['adapters/codex/bin/pcp-sync.mjs','upload','--config',source.file,'--file',input,'--native-id',native],{timeout:30000});
  await upload();await upload();
  const receipt=JSON.parse(await readFile(source.file+'.receipt.json','utf8'));
  const sid=receipt.session_id;
  assert.equal(Number((await raw`SELECT count(*) n FROM messages WHERE session_id=${sid}`)[0].n),2);
  const destination=await login('destination',true);
  const bearer={authorization:`Bearer ${destination.cfg.token}`,'content-type':'application/json'};
  assert.equal((await fetch(base+'/api/v1/plugin/handoff',{method:'POST',headers:bearer,body:JSON.stringify({session_id:sid})})).status,404);
  await page.reload();
  const article=page.locator(`#plugin-${destination.instance.id}`);
  await article.getByRole('button',{name:'Authorize a session'}).click();
  const form=page.locator('form').filter({has:page.getByRole('button',{name:'Authorize selected session'})});
  await form.getByRole('combobox').first().selectOption(sid);
  await form.getByRole('button',{name:'Authorize selected session'}).click();
  await page.getByText('Selected session authorized for this destination connection.',{exact:false}).waitFor();
  const output=join(root,'resumed.md');
  await exec(process.execPath,['adapters/codex/bin/pcp-sync.mjs','resume','--config',destination.file,'--session',sid,'--output',output],{timeout:30000});
  assert.match(await readFile(output,'utf8'),/Browser migration fixture/);
  await page.locator('summary').filter({hasText:'Advanced'}).click();
  await page.getByLabel('Credential name').fill('Transcript only fixture');
  const advanced=page.locator('details').filter({has:page.getByLabel('Credential name')});
  await advanced.getByRole('combobox').nth(0).selectOption('resume');
  await advanced.getByRole('combobox').nth(1).selectOption(sid);
  const created=page.waitForResponse(r=>r.url().endsWith('/api/v1/plugin-instances')&&r.request().method()==='POST');
  await advanced.getByRole('button',{name:'Create credential',exact:true}).click();
  const manual=await (await created).json();assert.ok(manual.token);
  assert.equal((await fetch(base+'/api/v1/plugin/sync',{method:'POST',headers:{authorization:`Bearer ${manual.token}`,'content-type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(`${base}/r/${sid}/transcript`,{headers:{authorization:`Bearer ${manual.token}`}})).status,200);
  for(const viewport of [{width:1280,height:800},{width:390,height:844}]) {
    await page.setViewportSize(viewport);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`viewport fits ${viewport.width}`);
  }
  await article.getByRole('button',{name:'Disconnect',exact:true}).click();
  await page.getByText('Connection disconnected.',{exact:false}).waitFor();
  assert.equal((await fetch(base+'/api/v1/plugin/handoff',{method:'POST',headers:bearer,body:JSON.stringify({session_id:sid})})).status,401);
  assert.deepEqual(errors,[]);
  console.log('PASS: OAuth helper/browser login, user-code entry, repeated verified upload, explicit destination resume, narrow manual credentials, disconnect, desktop/mobile layout.');
} finally {
  for(const child of children)if(child.exitCode===null)child.kill();
  await browser.close();await raw.end();await rm(root,{recursive:true,force:true});
}
