# Agent plugin migration to PCP

PCP is the system of record for session identity, resume, transcript cursors, presence, task links, and access tokens. The `AGENTS.md` repository should keep generic agent tooling and dashboard features, while PCP should own every adapter that decides how an agent connects to PCP or resumes a PCP-backed session.

## Current ownership

| Area | Current source | Migration decision |
|---|---|---|
| PCP HTTP client, external keys, manager and agent calls | `AGENTS.md/opencode/lib/pcp.ts` | Move to PCP `thirdparty/agent-core/` and version it as the shared client contract. |
| OpenCode session manager, local index, archive and resume UI | `AGENTS.md/opencode/lib/session-manager-*`, `session-store.ts`, `session-transfer.ts` | Move the PCP-dependent session layer to PCP. Keep provider-neutral OpenCode UI adapters in `AGENTS.md` until cutover. |
| Codex registration and heartbeat | `personal-context-protocol/thirdparty/codex-pcp/` | Already in the correct repository. Make its shared client use `agent-core`. |
| Claude Code status guard and manual sync | `personal-context-protocol/thirdparty/claude-code-pcp/` | Already in the correct repository. Replace the permanent broad token with a short-lived device link during migration. |
| OpenClaw transcript, compaction, grants, recall and queue | `personal-context-protocol/thirdparty/openclaw-pcp/` | Already in the correct repository. Keep OpenClaw runtime installation in its deployment repo. |
| OpenCode presence and bulk importer | `personal-context-protocol/thirdparty/opencode-pcp-presence/`, `pcp-session-import/` | Already in the correct repository. These remain the compatibility bridge while the session manager moves. |
| Dashboard panels, model policy, notifications and generic plugin lifecycle | `AGENTS.md/dashboard`, `AGENTS.md/opencode/plugin/` | Remain in `AGENTS.md`; they consume PCP APIs and must not become a second session authority. |

## Migration sequence

1. **Freeze the PCP contract.** Publish a small `agent-core` package with external-key construction, manager lookup/create, cursor reads, append, context sync, presence start/renew/close, and transcript-token minting. Every operation carries a device, agent kind, and stable native session identity. The package never logs tokens or transcript content.

2. **Move and test the OpenCode PCP layer.** Copy only the PCP-facing modules from `AGENTS.md/opencode/lib/` into `thirdparty/agent-core/` and adapt the OpenCode session manager through a thin import. Preserve the local database, archive, and shared-folder formats. The first release supports a read-only dry run and compares remote `message_count` plus the last external key before writing.

3. **Make resume PCP-owned.** A resume request resolves the stable external key, checks the remote cursor and session visibility, then obtains a short-lived transcript or agent token for the selected operation. It never creates a second session because a local path, provider name, or display title changed. A remote session ahead of the local cursor is reported as a conflict and is never overwritten automatically.

4. **Cut over one adapter at a time.** Run Codex, Claude Code, OpenCode, and OpenClaw against the moved client in shadow mode. Compare route, external key, message counts, ordinals, presence state, and retry outcome with the current adapter. Enable writes only after two clean resumptions per adapter.

5. **Remove duplicate writers.** After cutover, the `AGENTS.md` session manager calls PCP through the package but contains no PCP-specific copy of cursor, token, or resume policy. Keep a compatibility shim for one release, warn when an old entry point is used, then remove it after installed plugins report the new capability version.

## Required acceptance checks

- New, resumed, renamed, and moved sessions resolve to one PCP session by external key on every adapter.
- A retry after a timeout appends zero duplicate messages and preserves ordinal order.
- A PCP session ahead of a local copy produces a visible conflict and no write.
- Presence turns green only after PCP acknowledges the matching push receipt; crashes, stale leases, and clean closes follow PCP's documented states.
- Resume with PCP unavailable is guarded for previously synced sessions and remains usable offline for never-synced sessions, with the adapter's documented warning behavior.
- Access tokens are scoped to the selected session and expire; no broad token is embedded in a repository or copied into logs.
- The existing importer remains idempotent during rollback to the old `AGENTS.md` client.

## Rollback

Keep the old client behind a feature flag for one release. A rollback disables new writes, drains the PCP retry queue, and returns to the old client using the same external keys. Do not delete sessions, rotate user credentials, or rewrite remote messages during rollback. Retain the before/after cursor report for each device so cutover can resume without guessing.
