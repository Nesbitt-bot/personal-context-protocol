import { readFile, readlink, mkdir, writeFile, rename } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { complete, indexEntries, reporter, settings, syncState } from './presence.mjs';

import { register } from './registration.mjs';
import { completedTurn, findThreadWriter, PRESENCE_INTERVAL_MS } from '../lib/local-activity.mjs';

const dir = join(homedir(), '.local/state/pcp/codex-presence');
function marker(id) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw Error('Invalid session ID');
  return join(dir, id);
}
export async function launch(payload, remoteId, config, token) {
  const id = payload.session_id,
    file = marker(id),
    run = randomUUID();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(`${file}.${run}`, run, { mode: 0o600 });
  await rename(`${file}.${run}`, file);
  await writeFile(`${file}.activity`, 'idle', { mode: 0o600 });
  const owner = await findThreadWriter(id);
  if (!owner) return false;
  const worker = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), id, remoteId, run, owner.fd, owner.path, basename(payload.cwd || '')],
    { detached: true, stdio: 'ignore' },
  );
  worker.unref();
  return true;
}
export async function close(id, config, token) {
  const file = marker(id);
  const run = await readFile(file, 'utf8').catch(() => '');
  if (!run || run === 'closed') return;
  await writeFile(file, 'closed', { mode: 0o600 });
  await reporter(config, token, `${config.deviceId}:codex:${id}`, 'codex', run)('closed');
}
export async function updateActivity(payload, config, token) {
  const id = payload.session_id;
  const file = marker(id);
  const run = await readFile(file, 'utf8').catch(() => '');
  if (!run || run === 'closed') return;
  const activity = payload.hook_event_name === 'UserPromptSubmit' ? 'working' : 'idle';
  await writeFile(`${file}.activity`, activity, { mode: 0o600 });
  if (activity === 'idle') {
    const completion = await completedTurn(payload, payload.transcript_path).catch(() => undefined);
    if (completion) await complete(config, token, id, completion);
  }
}
async function watch([id, remoteId, run, fd, path, cwd]) {
  const { config, token } = await settings();
  const report = reporter(config, token, `${config.deviceId}:codex:${id}`, 'codex', run);
  while (
    (await readFile(marker(id), 'utf8').catch(() => '')) === run &&
    (await readlink(fd).catch(() => '')) === path
  ) {
    if (!remoteId) {
      remoteId = await register({ session_id: id, cwd }, config, token).catch(() => '');
      if (!remoteId) {
        await sleep(PRESENCE_INTERVAL_MS);
        continue;
      }
    }
    const entries = await indexEntries().catch(() => null);
    const entry = entries?.find(
      (e) => e.kind === 'codex' && e.nativeID === id && e.device === config.deviceId,
    );
    // Registration alone does not confirm a transcript is in sync.
    const state = await syncState(entry, remoteId);
    const activity = await readFile(`${marker(id)}.activity`, 'utf8').catch(() => '');
    const status = await report(state, ['working', 'idle'].includes(activity) ? activity : undefined).catch(() => 0);
    if ([401, 403, 404, 405, 409].includes(status)) break;
    await sleep(PRESENCE_INTERVAL_MS);
  }
  if ((await readFile(marker(id), 'utf8').catch(() => '')) === run) await report('closed').catch(() => {});
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await watch(process.argv.slice(2));
}
