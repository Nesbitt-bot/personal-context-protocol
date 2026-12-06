import { randomBytes, createHash } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { atomic, json, call, locked } from './instance.mjs';

export async function checkInWithRotation(cfg, report, request = fetch) {
  if (!cfg.configFile) return call(cfg, 'check-in', report, request);
  return locked(`${cfg.configFile}.rotation.lock`, () => rotateAndCheckIn(cfg, report, request));
}

async function rotateAndCheckIn(cfg, report, request) {
  // Another hook may have rotated while this watcher held an older config.
  const saved = await json(cfg.configFile, null);
  if (saved?.baseUrl === cfg.baseUrl && saved.token) cfg.token = saved.token;
  const pendingFile = `${cfg.configFile}.rotation`;
  let pending = await json(pendingFile, null);
  if (pending && pending.baseUrl !== cfg.baseUrl) throw Error('ROTATION_ORIGIN_MISMATCH');
  if (pending) {
    try {
      const checked = await call({ ...cfg, token: pending.token }, 'check-in', report, request);
      await atomic(cfg.configFile, JSON.stringify({ ...saved, baseUrl: cfg.baseUrl, token: pending.token }));
      cfg.token = pending.token;
      await unlink(pendingFile);
      return checked;
    } catch (error) { if (error.status !== 401) throw error; }
  }
  const checked = await call(cfg, 'check-in', report, request);
  const expiry = Date.parse(checked.credential_expires_at);
  if (!pending && (checked.client_type === 'manual' || !Number.isFinite(expiry) || expiry - Date.now() > 7 * 86400000)) return checked;
  if (!pending) {
    pending = { baseUrl: cfg.baseUrl, token: `pcpi_${randomBytes(32).toString('hex')}` };
    await atomic(pendingFile, JSON.stringify(pending));
  }
  await call(cfg, 'rotate', { credential_hash: createHash('sha256').update(pending.token).digest('hex') }, request);
  await atomic(cfg.configFile, JSON.stringify({ ...saved, baseUrl: cfg.baseUrl, token: pending.token }));
  cfg.token = pending.token;
  await unlink(pendingFile);
  return call(cfg, 'check-in', report, request);
}
