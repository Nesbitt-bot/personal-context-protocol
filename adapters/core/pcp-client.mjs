/** The configured origin is a trust boundary for both kinds of credential. */
export function normalizeBaseUrl(value) {
  const u = new URL(value);
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname);
  if (!(u.protocol === 'https:' || (loopback && u.protocol === 'http:')) || u.username || u.password || u.search || u.hash || u.pathname !== '/') {
    throw Error('PCP needs an HTTPS origin (HTTP is allowed on loopback only)');
  }
  return u.origin;
}
export async function lookup(config, key) {
  if (!key || key.length > 200 || /[\x00-\x1f\x7f]/.test(key)) throw Error('Invalid PCP external key');
  const res = await call(config, `/api/v1/manager/sessions/by-key/${encodeURIComponent(key)}`, config.scopedToken);
  const row = await res.json();
  if (row.external_key !== key || (row.found !== false && !(row.found === true && typeof row.session_id === 'string' && row.session_id))) throw Error('Unexpected PCP lookup result');
  return row;
}
async function call(config, route, token, init = {}) {
  const res = await (config.request || fetch)(normalizeBaseUrl(config.baseUrl) + route, {
    ...init, redirect:'error', signal:AbortSignal.timeout(30_000), headers:{...init.headers, Authorization:`Bearer ${token}`},
  });
  if (!res.ok) throw Error(`PCP ${init.method || 'GET'} returned HTTP ${res.status}`);
  return res;
}
export async function resumeRemote(config, key) {
  const row = await lookup(config, key);
  if (!row.found) throw Error('Session is absent or outside the credential scope');
  if (!(row.visible_message_count > 0)) throw Error('PCP has no recorded turns. Resume natively on the source device or sync the transcript first.');
  const id = encodeURIComponent(row.session_id);
  const res = await call(config, `/api/v1/manager/sessions/${id}/tokens`, config.scopedToken, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({purpose:'resume'}),
  });
  const grant = await res.json();
  if (grant.session_id !== row.session_id || grant.purpose !== 'resume' || !grant.token_id?.startsWith('resume_') || !grant.access_token || !(Date.parse(grant.expires_at) > Date.now())) throw Error('PCP did not grant transcript-only access');
  const transcript = await call(config, `/r/${id}/transcript`, grant.access_token);
  if (!transcript.headers.get('content-type')?.startsWith('text/markdown')) throw Error('PCP did not return a transcript');
  return {sessionId:row.session_id, transcript:await transcript.text()};
}
