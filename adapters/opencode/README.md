# OpenCode Session Manager and presence

`session-manager/` contains the canonical plugin source migrated from `Trance-0/AGENTS.md:ai-infra-v0` at `0b0f48c`. The host supplies its shared OpenCode tooling libraries; the PCP build emits the distribution loaded by the existing plugin ID. See [release and rollback](../../docs/plans/agent-plugin-migration.md).

# OpenCode PCP presence

To enable, add a file in the OpenCode global plugins directory (for example
`~/.config/opencode/plugins/pcp-presence.js`) with one export pointing to this
checkout, and restart OpenCode:

```js
export { PcpPresence } from '/path/to/personal-context-protocol/adapters/opencode/pcp-presence.mjs';
```

Uses the same private PCP configuration as `adapters/codex`. Selected or
busy sessions report every 20 seconds, not every session in the import index.
An imported Codex session reuses its original device and thread key. Its light
requires an acknowledged PCP push fingerprint matching the source file on disk.
Native OpenCode sessions require a matching receipt from `node adapters/session-import/import-sessions.mjs --upload` against the live OpenCode database. Missing or outdated receipts show
red, not green. The presence plugin itself does not upload transcripts.

In OpenCode use the `pcp_resume` tool with the origin external key to pull the recorded history into the current conversation using the existing Session Manager configuration.
