import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { load } from '../lib/instance.mjs';
import { track } from '../lib/transcript.mjs';
import { cycle } from '../lib/poll.mjs';
import { trackActivity, refreshAllActivity } from '../lib/bound-presence.mjs';

export async function instanceHook(payload) {
  let config;
  try { config = await load(); } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  // SessionStart can precede creation of the rollout file.
  const transcriptPath = payload.transcript_path ? await track(config, payload).catch(() => undefined) : undefined;
  await trackActivity(config, payload, transcriptPath);
  // The poller owns retries and persists after the hook exits; no inbound server.
  const child = spawn(process.execPath, [fileURLToPath(new URL('../bin/pcp-instance.mjs', import.meta.url)), 'watch'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  await refreshAllActivity(config);
  if (['SessionStart', 'Stop'].includes(payload.hook_event_name)) await cycle(config);
  return true;
}
