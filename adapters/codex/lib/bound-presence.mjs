import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { atomic, call, json, locked } from './instance.mjs';
import { completedTurn, findThreadWriter, writerIsLive } from './local-activity.mjs';

const lifecycleEvents = new Set(['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd']);
const validId = id => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id || '');

export async function trackActivity(cfg, hook, transcriptPath) {
  const id = hook.session_id;
  if (!validId(id) || !lifecycleEvents.has(hook.hook_event_name)) return;
  const path = join(cfg.stateDir, 'activity', `${id}.json`);
  const previous = await json(path, null);
  const closing = hook.hook_event_name === 'SessionEnd';
  const owner = closing ? previous?.owner : await findThreadWriter(id) ?? previous?.owner;
  const newRun = !previous || previous.closed || hook.hook_event_name === 'SessionStart';
  const run = newRun ? randomUUID() : previous.run;
  const completion = await completedTurn(hook, transcriptPath).catch(() => undefined);
  if (completion) {
    const digest = createHash('sha256').update(completion).digest('hex');
    await atomic(join(cfg.stateDir, 'completions', id, `${digest}.json`), JSON.stringify(completion));
  }
  if (!owner && !completion) return;
  await atomic(path, JSON.stringify({ owner, run, closed: closing,
    activity: hook.hook_event_name === 'UserPromptSubmit' ? 'working' : 'idle',
  }));
}

export async function refreshActivity(cfg, id, settings, request = fetch, dependencies = {}) {
  if (!validId(id)) return;
  const confirmWriter = dependencies.writerIsLive ?? writerIsLive;
  const path = join(cfg.stateDir, 'activity', `${id}.json`);
  return locked(join(cfg.stateDir, 'activity', `${id}.lock`), async () => {
    const activity = await json(path, null);
    if (!activity) return;
    const sentPath = join(cfg.stateDir, 'activity-acks', `${id}.json`);
    const previous = await json(sentPath, null);
    const acknowledged = previous?.run === activity.run && previous.baseUrl === cfg.baseUrl && previous.instanceId === settings.instance_id;
    const completionDir = join(cfg.stateDir, 'completions', id);
    const names = (await readdir(completionDir).catch(() => [])).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).slice(0, 32);
    const completions = await Promise.all(names.map(name => json(join(completionDir, name))));
    let lease, sourceFingerprint;
    if (activity.closed && acknowledged && !previous.ended) {
      lease = { run: activity.run, start: false, state: 'closed' };
    } else if (!activity.closed && !((acknowledged && previous.ended)) && await confirmWriter(activity.owner)) {
      const receipt = await json(join(cfg.stateDir, 'receipts', `${id}.json`), null);
      if (receipt?.baseUrl === cfg.baseUrl && receipt.instance_id === settings.instance_id) {
        const hook = await json(join(cfg.stateDir, 'sessions', `${id}.json`), null);
        if (hook) {
          const bytes = await readFile(hook.transcript_path).catch(() => null);
          if (bytes && createHash('sha256').update(bytes).digest('hex') === receipt.fingerprint) sourceFingerprint = receipt.fingerprint;
        }
      }
      lease = { run: activity.run, start: !acknowledged, state: sourceFingerprint ? 'synced' : 'unsynced', activity: activity.activity };
    }
    if (!lease && !completions.length) return;
    const result = await call(cfg, 'presence', { native_id: id, lease, completions, source_fingerprint: sourceFingerprint }, request, 4500);
    if (lease) await atomic(sentPath, JSON.stringify({ run: activity.run, baseUrl: cfg.baseUrl, instanceId: settings.instance_id,
      ended: !result.lease_accepted || activity.closed,
    }));
    await Promise.all(names.map(name => unlink(join(completionDir, name)).catch(() => {})));
  });
}

export async function refreshAllActivity(cfg, request = fetch) {
  const settings = await json(join(cfg.stateDir, 'settings.json'), null);
  if (!settings?.config?.sync_enabled) return;
  const names = await readdir(join(cfg.stateDir, 'activity')).catch(() => []);
  const ids = names.filter(name => name.endsWith('.json')).map(name => name.slice(0, -5));
  await Promise.allSettled(ids.map(id => refreshActivity(cfg, id, settings, request)));
}
