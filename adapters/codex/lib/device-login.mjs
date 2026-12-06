import { unlink } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { atomic, json, load, locked, origin } from './instance.mjs';

export async function deviceLogin(base, file, { request = fetch, announce = console.info, openBrowser = true,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now } = {}) {
  const baseUrl = origin(base);
  return locked(`${file}.login.lock`, async () => {
    const existing = await load(file).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    if (existing) {
      if (existing.baseUrl !== baseUrl) throw Error('ALREADY_CONNECTED_TO_DIFFERENT_PCP');
      announce('PCP helper is already connected. Use upload or resume to check its credential.');
      return;
    }
    async function post(path, fields) {
      const response = await request(`${baseUrl}/oauth/${path}`, { method:'POST', redirect:'error',
        signal:AbortSignal.timeout(30000), headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams(fields).toString() });
      const result = await response.json();
      if (!response.ok && !result.error) throw Error(`HTTP_${response.status}`);
      return result;
    }
    const pendingFile = `${file}.device`;
    let pending = await json(pendingFile, null);
    if (!pending || pending.baseUrl !== baseUrl || pending.expiresAt <= now()) {
      const result = await post('device_authorization', {client_id:'pcp-sync',scope:'upload',label:'Standalone sync helper'});
      if (result.error) throw Error(result.error);
      const approval = new URL(result.verification_uri_complete);
      if (approval.origin !== baseUrl || approval.pathname !== '/settings/plugin-bind'
          || !/^[^.]+\.[a-f0-9]{64}$/.test(result.device_code) || !(result.expires_in > 0)) throw Error('INVALID_DEVICE_RESPONSE');
      pending = {...result, baseUrl, expiresAt:now() + result.expires_in * 1000};
      await atomic(pendingFile, JSON.stringify(pending));
    }
    announce(`Approve this helper using code ${pending.user_code}:\n${pending.verification_uri_complete}`);
    if (openBrowser) {
      const child = spawn(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32' : 'xdg-open',
        process.platform === 'win32' ? ['url.dll,FileProtocolHandler',pending.verification_uri_complete] : [pending.verification_uri_complete],
        {detached:true,stdio:'ignore'});
      child.on('error',()=>{}); child.unref();
    }
    let interval = Math.max(5, pending.interval || 5), failures = 0, lastProgress = now();
    while (now() < pending.expiresAt) {
      await wait(Math.min(60000, interval * 1000 * 2 ** failures));
      if (now() - lastProgress >= 30000) { announce('Waiting for browser approval: helper login / device authorization - approve the displayed code in PCP.'); lastProgress = now(); }
      let result;
      try { result = await post('token', {client_id:'pcp-sync',grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:pending.device_code}); failures = 0; }
      catch { failures = Math.min(failures + 1, 3); announce('Waiting for PCP: helper login / token polling - network unavailable; retrying.'); continue; }
      if (result.error === 'authorization_pending') continue;
      if (result.error === 'slow_down') { interval += 5; continue; }
      if (result.error === 'temporarily_unavailable') { failures = Math.min(failures + 1, 3); continue; }
      if (result.error) {
        await unlink(pendingFile);
        throw Error(`${result.error}; run login again for a new approval`);
      }
      if (!/^pcpi_[a-f0-9]{64}$/.test(result.access_token) || result.scope !== 'upload') throw Error('INVALID_DEVICE_CREDENTIAL');
      await atomic(file, JSON.stringify({baseUrl,token:result.access_token}));
      await unlink(pendingFile);
      announce('PCP helper connected. Run upload with your transcript file.');
      return;
    }
    throw Error('DEVICE_APPROVAL_EXPIRED; run login again');
  });
}
