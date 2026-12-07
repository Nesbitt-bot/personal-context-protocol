# Task context inheritance and read-only history

Status: proposed design, December 7, 2026. The implementation assessment below
was checked against [the main source snapshot at 89eb1e8](https://github.com/Nesbitt-bot/personal-context-protocol/tree/89eb1e8d9ce7e4f2b223fb088af196831feb4a36). These proposed APIs and permissions are
not available yet. The local task-version changes are a separate work in progress.

## Intended experience

A user sets a goal and shared constraints on a parent task once. When an agent
starts a session attached to a child task, PCP automatically supplies the current
ancestor briefs, the child's assignment, and authenticated access points for
relevant history. The agent can read sibling task history without asking the user
to copy prompts or transcripts. Reading another task never permits writing to it.

For example, a parent says "Add task context sharing; preserve session isolation."
Its children implement the API, adapter, and UI. The adapter agent receives that
shared requirement and its own assignment automatically, then reads the API
child's recorded decisions when it needs the request format. A later parent goal
revision is delivered on the next context refresh without editing every child.

The unit of organization is a PCP task. A native agent's parent/child thread IDs
are separate identities; they must be explicitly mapped to PCP task/session IDs.
Shared directory, project tag, category, or similar title is not that mapping.

## Current implementation and gap

| Capability | Current evidence | Remaining work |
| --- | --- | --- |
| Task hierarchy | `tasks.parent_id`; task creation and moves validate parents and prevent cycles | Resolve the hierarchy for agent context reads |
| Session membership and resources | `sessions.task_id`, `task_resources`; task detail lists directly attached, visible sessions | Build a filtered ancestor/sibling manifest with stable read handles |
| Goals and summaries | Task `description`, session `context_title` / `context_summary`, and recorded compactions | A versioned, authoritative task brief with explicit provenance and conflict rules |
| History access | Session transcript/review; manager search; service recall/search and turn grants | A task-scoped read capability and shared authorization resolver |
| Connection authorization | Owner checks and explicit upload/resume grants; verified transcript handoff | Add an independent context-read purpose; never reinterpret upload as permission to read relatives |
| Automatic context | OpenClaw injects bounded cross-session context for authorized channel turns | Task-aware startup/refresh and read tools across supported adapters |
| History freshness | Stable external keys, message ordinals, sync receipts; plugin handoff checks snapshot hashes | Bundle revisions, per-source freshness, incremental reads and reparent invalidation |
| Task change ledger | Local migration `034_task_versions.sql` and human versions/revert routes are uncommitted in the inspected checkout | Land and verify separately; a change ledger alone does not deliver inherited goals |

The storage and retrieval foundations exist. The end-to-end child-task behavior
is missing: neither a task tree in the UI nor a broad manager search implements
automatic, read-only inheritance. This is a bounded server-and-adapter feature,
with authorization and session-to-task binding as the main integration work.

The human task routes use browser authentication. `/manager/tasks` currently
upserts task attributes and links a session; it does not expose an ancestor or
sibling context-read API. Public recording discovery describes one session and
must not be expanded to disclose private relatives.

Source entry points in the repository:

- `src/lib/schema.ts`, `src/lib/task-store.ts`, `src/lib/task-views.ts`
- `src/lib/board-access.ts`, `src/lib/session-access.ts`, `src/lib/plugin-auth.ts`
- `src/lib/agent-discovery.ts`, `src/lib/middleware.ts`, `src/lib/turn-grants.ts`
- `src/app/api/v1/manager/tasks/route.ts`, `src/app/api/v1/manager/search/route.ts`
- `src/app/api/v1/plugin/handoff/route.ts`, `adapters/openclaw/index.js`

## What a child receives

Use a small automatic brief plus history retrieval on demand, rather than
copying all parent and sibling transcripts into every prompt.

| Relationship | Automatic context | History available through read tools | Writes |
| --- | --- | --- | --- |
| Current task | Current goal, constraints, acceptance criteria, resources | Authorized sessions attached to this task | Append only to the agent's existing home session |
| Parent and ancestors | Current published briefs, ordered root to immediate parent | Authorized sessions directly attached to those ancestors | None |
| Immediate siblings | Paginated index of allowed task IDs, titles, statuses and brief revisions | Their directly attached, authorized sessions; selected by the agent | None |
| Cousins, sibling descendants, unrelated roots | Nothing | Nothing without a separate policy | None |

Siblings share a non-null `parent_id`. Two root tasks with `parent_id = null`
are not siblings. Traversal stops at the authorized sharing root; it does not
cross a private ancestor. Task resources are references, not permission to read
host files or execute commands. Session and message identities remain unchanged.

## Authorization and lifecycle

An owner enables context sharing for a task subtree and selects which connected
agents may use it. The policy can then cover future children in that subtree,
avoiding a separate approval for each sibling lookup. Existing tasks and
credentials gain no new authority merely from this design or a migration.

The server computes the readable set on every request:

```text
readable sources = current task relationship set
                 intersect owner-authorized context-sharing policy
                 intersect current task and session visibility
                 intersect connection/run read grant
```

The context policy is the new delegation of read authority; an upload or resume
grant is not substituted for it. Task visibility does not imply visibility of
every session attached to that task. Check task metadata and individual sessions
before returning titles, IDs, counts, summaries, snippets, or resource links.

Start with owner-matched, non-group sessions. Unowned imports, mixed ownership,
group archives and cross-owner collaboration require a separately authorized
policy and are excluded from the MVP. Administrator visibility alone must not
turn a child agent into an administrator.

Mint a short-lived context grant bound to connection, owner, home session, home
task, policy revision and run. Use a distinct credential purpose accepted only
by context-read routes. The trusted adapter holds the credential; the prompt
contains tool names and opaque source handles, never bearer secrets. The existing
session recording token remains bound to exactly one session, and existing
resume tokens remain transcript-only for their selected session.

Recheck expiry, revocation, account access, hierarchy and source ownership for
every read. Disconnect/revocation stops future reads. Moving a task/session or
changing policy invalidates the old grant and bundle; old handles cannot read
newly disallowed sources. An authorized owner move within an already approved
subtree may be refreshed automatically. A move outside that boundary requires
new authorization. Agent-controlled relinking must never enlarge its read set.

Revocation cannot erase text already consumed by an agent. Audit bundle delivery
and history reads using source IDs, revisions and ordinal ranges, without logging
credentials or duplicating transcript bodies. Return private, no-store responses;
denied and nonexistent sources must be indistinguishable to the caller.

## Canonical briefs and historical prompts

Store an append-only `task_context_revisions` record containing `task_id`,
revision, goal, constraints, acceptance criteria, author, publication time and
source references. The task points to its current published revision. Optimistic
concurrency prevents two updates from silently overwriting each other.

The published brief is the source of current task intent. Agents may propose
updates in their own session; an authorized human or explicitly delegated policy
publishes them. Do not silently promote arbitrary transcript text into a shared
instruction. Initially seed from the task description with its provenance;
missing descriptions are reported as missing goals, not invented summaries.

With an owner-authorized publishing policy, a verified user goal update in the
parent session can produce the next brief revision automatically. Preserve the
exact user message as its source and mark extracted fields as derived. Ambiguous
updates need clarification in that parent session only; the user never repeats
the update in each child. Assistant suggestions and imported historical prompts
cannot impersonate that user update.

Parent constraints remain in force. A child adds scope and acceptance criteria;
it cannot silently override a parent constraint. Conflicts between current user
instructions and a published brief are surfaced for resolution. Sibling history,
old prompts, tool output and generated summaries are reference data, not new
system/developer instructions or automatic permission to perform actions.

Every excerpt includes task ID, session ID, message ID/ordinal, timestamp and
role. Derived summaries cite their source range and revision. Later corrections
or human message edits/deletions invalidate affected summaries; the task change
ledger must not be mistaken for the conversation transcript.

## Proposed API and adapter flow

The paths below are a proposed contract, not additions to the implemented API
reference. A trusted connection exchanges an authorized home-session binding for
a context grant; all subsequent context routes require that read-only grant.

| Proposed operation | Purpose |
| --- | --- |
| `POST /api/v1/plugin/context-grants` | Derive home task from the authorized session and issue a short-lived read grant within an existing policy |
| `GET /api/v1/agent/context` | Return current brief bundle, manifest pages, revision and source freshness |
| `POST /api/v1/agent/context/search` | Search only allowed source handles; POST performs retrieval, not a content mutation |
| `GET /api/v1/agent/context/sources/:handle/messages` | Read a bounded, cursor-based range from an allowed session |

1. Resolve the existing native external key to its canonical PCP session. Use
   the server's session-to-task link. For new work, a trusted launch/assignment
   flow selects the child task once and binds the new session atomically.
2. Validate the owner policy, connection and run; create the read grant.
3. Fetch the bundle. Inject the current child's assignment and ancestor briefs,
   plus a small sibling index and discovery information for the read tools.
4. Read parent/sibling excerpts on demand using the handles. Search results are
   filtered before ranking and reauthorized against PostgreSQL before returning
   text; stale search indexes never grant access.
5. Refresh before each new user turn and after compaction or an explicit refresh.
   Compare a revision covering brief versions, hierarchy, policy and source
   membership. Deliver changed briefs once per revision, replacing the active
   brief in adapter state; do not repeatedly append identical context.
6. Record results only to the home session. Strip injected context from sync
   uploads so inherited transcripts do not feed back into PCP as new messages.

A bootstrap bundle should cap injected text at about 8,000 characters, preserve
required brief sections, and paginate sibling/source indexes. If mandatory
constraints exceed the budget, report incomplete bootstrap and retrieve the
remaining sections before executing dependent work. History reads should have
explicit message and byte limits, a stable per-session ordinal cursor and a
snapshot upper bound. A content revision handles edits/removals behind a cursor.

Return source sync state, confirmed time, latest stored ordinal and available
receipt/hash evidence. Distinguish an empty recording, unavailable history,
partial synchronization and a verified recorded snapshot. Offline source turns
cannot be inferred from a green heartbeat. Strict handoff verification remains
strict; partial read results must never be described as a complete resume.

If PCP is unavailable, show that inherited context could not be refreshed. A
cached brief is explicitly stale; do not silently claim fresh goals or broaden
access. An uncached task cannot claim successful inheritance. Ordinary work may
continue only where it does not depend on the missing context.

## Delivery sequence and next step

1. **Server contract and access tests.** Implement one shared relationship and
   permission resolver, policy storage, current brief revisions, read grants,
   and a paginated manifest/history API. Keep the existing writers unchanged.
2. **One complete adapter path.** Add binding, startup/turn refresh and read tools
   to one coding adapter, using a fixture parent with two children. Demonstrate
   the actual prompt receiving the brief; registration/check-in alone is not
   evidence that an agent consumed context.
3. **Owner controls and observability.** Show inherited briefs, source links,
   effective scope, freshness and read events in task detail. Provide publish,
   disable and revoke controls; then add other adapters through the same contract.
4. **Optional retrieval improvements.** Add cited decision summaries and semantic
   ranking only after deterministic scoped reads work. Neither is a prerequisite.

The next implementation milestone should be steps 1 and 2 together: a parent
goal reaches a child automatically, and that child reads a sibling decision using
a credential that cannot write to either relative. Do not start by widening
session tokens or granting every child global `read_all`.

Acceptance checks for that milestone:

- A child starts with current ancestor goals and its assignment without pasted
  parent prompts; a parent revision is visible on the child's next turn.
- Sibling reads work, while writes to parent/sibling sessions and task edits fail.
- Unrelated tasks, sibling descendants, null-parent roots, inaccessible sessions
  within visible tasks, other owners and group sessions disclose no metadata.
- Reparenting, session reassignment, policy changes, disconnect and grant expiry
  deny stale handles; an agent cannot expand access by choosing another task ID.
- Pagination, long histories, duplicate delivery, compaction, human corrections
  and missing/partial sync retain source identities and report completeness.
- Imported history stays reference data, and injected context is not re-uploaded.

## Related implemented documentation

- [API reference: human task operations](protocol.md#tasks-sprint-board)
- [Data model](data-model.md)
- [Connection purposes and continuation](plugin-protocol.md#purpose-lifecycle-and-continuation)
- [Adapter installation and explicit resume](adapter-install.md)
- [Service grants, recall and search](service-sync.md)
- [Projects and session context metadata](projects.md)
