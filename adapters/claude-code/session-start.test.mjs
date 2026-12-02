import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchRemote } from './lib/pcp.mjs';
test('lookup distinguishes a missing registration from an unreachable or unauthorized PCP',async t=>{
  const d=await mkdtemp(join(tmpdir(),'pcp-claude-')); const tokenFile=join(d,'t');
  try {await writeFile(tokenFile,'fixture');const fetch=t.mock.method(globalThis,'fetch');
    for(const [status,body,expected] of [[200,{found:false},{found:false}],[403,{}, {unreachable:true}],[200,{}, {unreachable:true}]]){
      fetch.mock.mockImplementation(()=>Response.json(body,{status}));assert.deepEqual(await fetchRemote({baseUrl:'https://pcp.example',tokenFile},'origin:claude:session'),expected);
    }
  } finally {await rm(d,{recursive:true,force:true})}
});
