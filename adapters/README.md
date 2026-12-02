# PCP adapters

PCP owns the provider adapters that connect installed agents and channels to the PCP session store. The web app remains the authority for session identity, transcript cursors, resume tokens, presence, projects, tasks, and access control.

| Folder | Adapter | Responsibility |
|---|---|---|
| `core/` | Shared client and resume handoff | Stable external keys, remote lookup, one-hour resume tokens, transcript pull. |
| `codex/` | Codex and OpenCode presence hooks | Codex registration, thread liveness, OpenCode presence receipts. |
| `claude-code/` | Claude Code plugin | Session-start reachability guard and manual sync command. |
| `openclaw/` | OpenClaw plugin | Grants, context/search tools, redacted turn sync, compaction, retry queue, claims. |
| `opencode/` | OpenCode Session Manager and presence | Index, import, merge and publish transcripts and project metadata; report presence for selected sessions. |
| `session-import/` | OpenCode session importer | Idempotent transcript/project/workspace import. |
| `astrbot/` | AstrBot relay | Signed channel identity and broker relay. |

Installers and runtime deployment stay in their host repositories. The source of truth for PCP-facing behavior is this folder. The long-term dashboard move is documented separately; the dashboard should move only after its API, OIDC, recordings, and deployment state have a tested PCP-owned home.

Run all adapter tests with `bash deploy/jenkins/adapters_test.sh`.
