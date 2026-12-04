import { readFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { atomic, json, diagnostic } from './instance.mjs';

export function validate(config) {
  const keys = ['schema_version','model','reasoning_effort','sync_enabled','poll_seconds'];
  if (!config || Object.keys(config).some(k => !keys.includes(k)) || config.schema_version !== 1 ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/.test(config.model || '') ||
    !['none','minimal','low','medium','high','xhigh','max'].includes(config.reasoning_effort) ||
    typeof config.sync_enabled !== 'boolean' || !Number.isInteger(config.poll_seconds) || config.poll_seconds < 30 || config.poll_seconds > 300) throw Error('INVALID_SETTINGS');
  return config;
}
export function renderConfig(text, config) {
  validate(config);
  // Refuse multiline strings rather than risk treating their contents as root keys.
  if (text.includes('"""') || text.includes("'".repeat(3))) throw Error('UNSUPPORTED_LOCAL_CONFIG');
  const lines = text.split('\n'), boundary = lines.findIndex(line => /^\s*\[/.test(line));
  const head = boundary < 0 ? lines : lines.slice(0, boundary), tail = boundary < 0 ? [] : lines.slice(boundary);
  for (const key of ['model','model_reasoning_effort']) {
    const found = head.filter(line => new RegExp(`^\\s*(?:${key}|["']${key}["'])\\s*=`).test(line));
    if (found.length > 1 || found.some(line => !new RegExp(`^\\s*(?:${key}|["']${key}["'])\\s*=\\s*(?:"[^"\\n]*"|'[^'\\n]*')\\s*(?:#.*)?$`).test(line))) throw Error('UNSUPPORTED_LOCAL_CONFIG');
  }
  const kept = head.filter(line => !/^\s*(?:model|model_reasoning_effort|["'](?:model|model_reasoning_effort)["'])\s*=/.test(line));
  return [`model = ${JSON.stringify(config.model)}`, `model_reasoning_effort = ${JSON.stringify(config.reasoning_effort)}`, ...kept, ...tail].join('\n');
}
export async function applyConfig(cfg, desired) {
  validate(desired.config);
  if (!Number.isInteger(desired.revision) || desired.revision < 1) throw Error('INVALID_REVISION');
  const cacheFile = join(cfg.stateDir, 'settings.json');
  const previous = await json(cacheFile, null);
  if (previous && desired.instance_id === previous.instance_id && desired.revision < previous.revision) throw Error('CONFIG_REVISION_REGRESSED');
  const file = join(cfg.codexHome, 'config.toml');
  const info = await lstat(file).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
  if (info?.isSymbolicLink()) throw Error('SYMLINK_CONFIG_REQUIRES_LOCAL_SETUP');
  const before = await readFile(file, 'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });
  const after = renderConfig(before, desired.config);
  if (after !== before) {
    if (previous?.revision === desired.revision) await diagnostic(cfg, 'LOCAL_DRIFT');
    await atomic(join(cfg.stateDir, `config-backup-${Date.now()}.toml`), before);
    const current = await readFile(file, 'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });
    if (current !== before) throw Error('LOCAL_CONFIG_CHANGED_DURING_APPLY');
    await atomic(file, after);
  }
  await atomic(cacheFile, JSON.stringify(desired));
  if (previous?.revision !== desired.revision || before !== after) await diagnostic(cfg, 'CONFIG_APPLIED');
  return desired.config;
}
