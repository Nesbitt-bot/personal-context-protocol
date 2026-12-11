import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { redactSecrets } from './redact.mjs';

export function taskTitle(value) {
  const title = typeof value === 'string' && value.replace(/\s+/g, ' ').trim();
  if (!title || title.length < 4 || title.length > 100 || !/\p{L}/u.test(title)) return;
  if (/^(?:codex(?: session(?: start)?)?|new (?:session|task|chat)|untitled(?: task| session)?|session|task|test)(?: \d+)?$/i.test(title)) return;
  if (/^(?:codex\s*[:#]|https?:|<|[a-f\d-]{32,}$)/i.test(title) || redactSecrets(title).redactions.length) return;
  return title;
}

/** Codex appends thread renames. Only use the latest row for this native ID. */
export async function threadTitle(cfg, id) {
  const root = cfg.codexHome || process.env.CODEX_HOME || join(homedir(), '.codex');
  const index = await readFile(join(root, 'session_index.jsonl'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  for (const line of index.split('\n').reverse()) {
    if (!line.includes(id)) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (row?.id === id) return taskTitle(row.thread_name);
  }
}
