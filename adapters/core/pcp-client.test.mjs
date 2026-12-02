import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBaseUrl, resumeRemote } from './pcp-client.mjs';
import { nativeCommand } from './resume.mjs';
const key = 'origin:codex:12345678-1234-4234-8234-123456789012';
test('native resume selects only the registered device and a specific provider ID',()=>{
  assert.deepEqual(nativeCommand(key,'origin'),['codex','resume',key.split(':')[2]]);
  assert.throws(()=>nativeCommand(key,'other')); assert.throws(()=>nativeCommand('origin:codex:--last','origin'));
});
test('handoff resolves origin identity, exchanges credentials and pulls recorded turns',async()=>{
  const calls=[];
  const config={baseUrl:'https://pcp.example',scopedToken:'manager',request:async(url,init)=>{
    calls.push([url,init.headers.Authorization,init.redirect]);
    if (calls.length===1) return Response.json({external_key:key,found:true,session_id:'ses_1',visible_message_count:2});
    if (calls.length===2) return Response.json({purpose:'resume',session_id:'ses_1',access_token:'temporary',token_id:'resume_1',expires_at:new Date(Date.now()+3600000).toISOString()});
    return new Response('### @user\n\nHello',{headers:{'content-type':'text/markdown'}});
  }};
  assert.match((await resumeRemote(config,key)).transcript,/Hello/);
  assert.deepEqual(calls.map(x=>x.slice(1)),[['Bearer manager','error'],['Bearer manager','error'],['Bearer temporary','error']]);
});
test('empty registration cannot masquerade as a successful handoff',async()=>{
  let n=0; await assert.rejects(resumeRemote({baseUrl:'https://pcp.example',scopedToken:'manager',request:()=>{n++;return Response.json({found:true,external_key:key,session_id:'ses_1',visible_message_count:0})}},key),/no recorded turns/); assert.equal(n,1);
  assert.throws(()=>normalizeBaseUrl('https://user:password@example.test')); assert.throws(()=>normalizeBaseUrl('http://example.test'));
});
