# Agent tooling and PCP ownership

PCP owns the provider adapters, including the OpenCode Session Manager source, external keys, sync policy, authenticated transcript handoff and plugin tests. `Trance-0/AGENTS.md:main` remains a prompt and rules package. Its `ai-infra-v0` branch distributes a generated Session Manager module alongside its OpenCode registry, local tooling and dashboard. The provider's native thread and workspace remain on the machine that runs it.

## OpenCode release

Edit `adapters/opencode/session-manager/` in PCP. From the PCP checkout with dependencies installed, rebuild the distribution for an adjacent tooling checkout:

```sh
node adapters/opencode/session-manager/build.mjs ../AGENTS.md/opencode/lib/pcp-session-manager.mjs
```

The existing `plugin/session-manager.ts` entry point re-exports that module. The harness's installer and release ZIP already include `lib/`; neither needs credentials or a second checkout at runtime. The bundle imports the existing harness libraries, so the registry, local index, archives, project identity, settings, cursors and dashboards retain their original paths. Deploy only one Session Manager per OpenCode instance. To roll back, restore the previous tooling release; keep session data and PCP keys in place.

## Dashboard: later phase

Move session and task dashboard features to PCP when their auth, recording storage, backups and deployment checks can move together. Keep model control, notifications and provider lifecycle tooling independent. Before cutover, verify the same user sees the same projects, the recording archive survives a restart, and the old dashboard can be restored without migrating data backwards. No dashboard deployment or storage move is part of the adapter release.
