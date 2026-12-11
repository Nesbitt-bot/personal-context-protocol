import { redactSecrets } from './ingest-export';
import { normalizeTitle } from './naming';

/** Agent submissions must name the work before a task can appear on the board. */
export function agentTaskTitle(input?: string, summary?: string) {
  const title = normalizeTitle(input);
  if (title.length < 4 || title.length > 100 || !/\p{L}/u.test(title)) return;
  if (/^(?:codex(?: session(?: start)?)?|new (?:session|task|chat)|untitled(?: task| session)?|session|task|test)(?: \d+)?$/i.test(title)) return;
  if (/^(?:codex\s*[:#]|https?:|<|[a-f\d-]{32,}$)/i.test(title) || redactSecrets(title).redactions.length) return;
  // 0.4.5 echoed the start of the first prompt as both title and Goal.
  if (summary?.startsWith('Goal: ') && normalizeTitle(summary.slice(6)).startsWith(title)) return;
  return title;
}
