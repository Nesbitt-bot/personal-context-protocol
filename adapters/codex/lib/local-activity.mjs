import { open, readFile, readdir, readlink } from 'node:fs/promises';

export async function findThreadWriter(id) {
  let pid = process.ppid;
  while (process.platform === 'linux' && pid > 1) {
    const directory = `/proc/${pid}/fd`;
    for (const fd of await readdir(directory).catch(() => [])) {
      const path = await readlink(`${directory}/${fd}`).catch(() => '');
      if (path.endsWith(`/thread-writer-locks/${id}.lock`) || path.endsWith(`-${id}.jsonl`)) {
        return { fd: `${directory}/${fd}`, path };
      }
    }
    const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '');
    pid = Number(status.match(/^PPid:\s+(\d+)/m)?.[1]);
  }
}

export async function writerIsLive(owner) {
  return Boolean(owner && (await readlink(owner.fd).catch(() => '')) === owner.path);
}

const turnId = value => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : undefined;
export async function completedTurn(hook, file) {
  if (hook.hook_event_name !== 'Stop') return;
  const supplied = turnId(hook.turn_id);
  if (supplied || !file) return supplied;
  // Some Codex releases omit turn_id from Stop. Read just the rollout tail
  // for the latest turn marker, and never send its contents.
  const input = await open(file, 'r');
  try {
    const size = (await input.stat()).size;
    const buffer = Buffer.alloc(Math.min(size, 1024 * 1024));
    const { bytesRead } = await input.read(buffer, 0, buffer.length, size - buffer.length);
    for (const line of buffer.subarray(0, bytesRead).toString('utf8').split('\n').reverse()) {
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (event.type !== 'event_msg') continue;
      if (event.payload?.type === 'turn_aborted') return;
      if (['task_complete', 'task_started', 'turn_completed', 'turn_started'].includes(event.payload?.type)) {
        return turnId(event.payload.turn_id);
      }
    }
  } finally {
    await input.close();
  }
}
