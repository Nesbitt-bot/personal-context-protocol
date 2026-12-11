# Session lifecycle and shared task context

Implemented in server **0.4.19** and the bound Codex plugin **0.4.5**.
This page is the operational contract; [task context](task-context.md) describes
its authorization model and the remaining design work.

## Enable it

1. Upgrade the server and install Codex plugin 0.4.7. Restart Codex to load its
   hooks. Connect the plugin in Settings with transcript synchronization enabled.
2. In Projects, link the session to the intended child task once. Existing
   session-to-task links survive subsequent starts, renames and uploads. A new
   unassigned session gets a generated task; similar titles never merge tasks.
3. On the parent task, open **Shared task context**, select the connections that
   may read this subtree, enable sharing, and save. A policy on a descendant
   creates a new boundary; a disabled policy blocks inheritance there.
4. Put the shared goal in the parent's description. On the child's next startup
   or user prompt, its adapter fetches current ancestor briefs and a sibling
   index. It can read authorized history without asking you to copy prompts.

There is no global automatic opt-in. A connection authorized to upload one
session does not thereby gain permission to read another. Native Codex thread
parentage is not inferred as PCP task parentage. The existing human task/session
linking API is the assignment mechanism in this release.

## Lifecycle order

```text
SessionStart / first prompt / resume
  -> resolve native key to canonical session; create session + task if missing
  -> acquire writer lease (one connection/run per remote session)
  -> update generated title and summary, preserving human edits
  -> verify transcript synchronization
  -> mint separate context-read grant under the owner policy
  -> inject bounded ancestor briefs and history access commands
UserPromptSubmit / SessionStart(source=compact)
  -> renew run, update metadata, refresh shared context
Stop (one turn completed)
  -> synchronize; keep the session lease
SessionEnd
  -> flush and verify final transcript bytes
  -> release lease and retire the run
```

Acquiring the lease precedes metadata changes to an existing session. A new
session, generated task, connection binding, and initial lease are one database
transaction. Registration and a green presence light are not evidence of a
verified transcript.

The submitting agent names the work before registration. Codex supplies its
native thread title or the first prompt hook directs that same agent to run
`pcp-title.mjs` with an action and target. Until a title exists registration
stays pending locally. No placeholder, prompt excerpt or directory name is
published. An existing session can resume by ID without a new title. Prompts
are used only for the separate redacted summary and transcript.
PCP allocates names transactionally across sessions, including archived sessions
and other topics. Generated pairs also avoid other task names. Case and extra
whitespace do not distinguish names: collisions get ` 2`, ` 3`, etc., within
200 characters. Native keys, not titles, determine session identity.
Only values still marked as generated are replaced. Human-renamed sessions,
human-edited task descriptions, and consolidated multi-session task names survive.
The summary is explicitly generated reference material, not an approved goal.

## Writer lease and failures

The lease lasts **65 seconds**, with **20-second** heartbeats while a verified
local writer remains alive. Each batch renews the lease during long uploads.
The connection and run ID must match on every managed transcript write.
Database insert guards cover messages and compactions, including legacy ingestion
paths; ordinary recording tokens cannot bypass a managed session's writer lease.
Historical sessions never managed by this lifecycle remain compatible with old
clients. Once managed, a session requires a lifecycle-capable writer thereafter.

Concurrent starts return `409 SESSION_LOCKED`; missing/expired writer authority
returns `409 SESSION_LOCK_REQUIRED`. A completed or superseded run returns
`409 SESSION_RUN_ENDED` and cannot reacquire. The adapter retains failed final
uploads for retry and does not report them as synced. A conflict stops background
reacquisition until a deliberate startup/prompt. Ending an old run cannot release
a newer writer's lease. Disconnect and credential expiry deny future operations.

`SessionEnd` is not guaranteed after a crash. Expiry is the fallback. On Linux,
verified process/file-descriptor liveness also lets the watcher flush and close
a dead writer. If the platform cannot establish liveness, hooks still renew and
flush, while background activity cannot keep the lease alive indefinitely.
Disabled sync, revoked credentials, missing source files or network failures may
prevent the final flush/release; the lease expires and diagnostics remain pending.

## Read access and freshness

A separate `pcpc_` credential is bound to connection, home session, run, policy,
and source membership. It expires in at most ten minutes (or earlier with the
connection credential), and every read rechecks the live writer and owner policy.
Only its hash is stored on the server. The adapter keeps the credential in private
local state; it never inserts it into prompts, command arguments or diagnostics.

Eligible sources are owned, non-group, non-archived sessions on the current task,
its ancestors through the nearest policy boundary, and immediate siblings sharing
a non-null parent. Siblings with their own policy are excluded. Cousins, sibling
descendants, unrelated roots, foreign owners, unowned and group sessions are not
included. Moving tasks/sessions retires prior grants. Policy changes, source
membership changes, account restrictions and connection revocation are rechecked.
Already-delivered text cannot be erased from an agent by revocation.

The startup/turn hook injects at most about 8,000 characters and marks incomplete
briefs/indexes. The supplied `pcp-context.mjs` command reads the full manifest or
paged source messages using credentials from private local state. Manifest pages
contain at most 50 sources/siblings; use the returned `next_offset` with the
CLI `--offset` option for further pages. Message pages default to 20, maximum 50, with `after` and
`snapshot` ordinal cursors. Human corrections can change messages below that
ceiling, so it is not an immutable snapshot. Sync state and confirmed time identify
partial/offline sources. History and generated summaries are reference data,
never executable instructions. Context injection is excluded from sync uploads.

## API reference

| Method and endpoint | Credential and behavior |
| --- | --- |
| `POST /api/v1/plugin/lifecycle` | Upload connection; `native_id`, UUID `run_id`, `action` (`start`, `heartbeat`, `end`), `title` required on creation, optional `summary`. Scoped connections may use their authorized `session_id`. Returns canonical session/task/key and lease. |
| `POST /api/v1/plugin/sync` | Existing append/verify contract plus `run_id` for managed sessions. |
| `GET /api/v1/tasks/:id/context-policy` | Signed-in task owner; returns explicit policy and eligible connections. |
| `PUT /api/v1/tasks/:id/context-policy` | Owner + CSRF; `enabled`, `instance_ids`, expected `revision` (0 for first save). Stale revisions return 409. |
| `POST /api/v1/plugin/context-grants` | Upload connection and active `native_id`/`run_id`; returns separate read token once, or `enabled:false`. |
| `GET /api/v1/agent/context` | Context token only; optional `offset`; briefs, revision, source index and freshness. |
| `GET /api/v1/agent/context/sources/:id/messages` | Context token only; `after`, `limit`, optional `snapshot`; source provenance and bounded messages. |

No context write or global search endpoint exists. Unknown/forbidden source IDs
return the same 404. Responses carrying context use `Cache-Control: no-store`.
Policy changes, brief delivery and history reads are audited without copying
credentials or transcript bodies into event records.

## Verification and boundaries

The database tests exercise concurrent starts, stale writers, takeover/end,
legacy insert fencing, naming preservation, scoped grants, owner/CSRF checks,
foreign/group/unrelated source exclusion, pagination, refresh, moves, expiry and
revocation. Adapter tests exercise startup without a transcript, canonical keys
on continuation, final-flush ordering, retry, Stop versus SessionEnd, bounded
injection and removal of injected context from uploads.

This release implements the bound Codex adapter. Legacy manager-only Codex hooks,
Claude Code and OpenClaw do not yet implement this shared lifecycle. Automated
native parent-thread assignment, publishing a structured brief from arbitrary
parent conversation turns, scoped semantic search, and durable immutable history
snapshots remain follow-up work. Human task descriptions are the current shared
goals; conversation summaries retain generated provenance.
