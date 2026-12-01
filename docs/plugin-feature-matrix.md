# PCP plugin feature matrix

This matrix describes the code present on December 1, 2026. “Tested” means the repository test suites passed. It does not mean a live provider call was made; live checks still require the provider process and a valid scoped credential.

| Feature | OpenClaw | Codex | Claude Code | OpenCode / importer |
|---|---|---|---|---|
| Stable session registration | Yes, OpenClaw session and broker grant keys | Yes, `<device>:codex:<thread>` | Yes, `<device>:claude:<session>` | Yes, `<device>:<kind>:<native-id>` |
| Resume lookup | Grant-backed home session and PCP recall | Reuses external key through manager | Reads manager status and warns when a synced session cannot be verified | Manager cursor and session transfer/import |
| Transcript upload | Last user/assistant turn, redacted retry queue | No transcript hook; registration only | Manual `/pcp-sync` command or fallback transcript | Batch append from shared exports or live OpenCode DB |
| Compaction upload | Before/after compaction summary | No | No automatic compaction hook | Imported session records and compaction-aware sync |
| Live presence | Broker and OpenClaw work monitoring paths | Start/renew/close heartbeat | No heartbeat; status guard only | Presence heartbeat with acknowledged receipt |
| Search/context recall | `pcp_context`, `pcp_search`, bounded prompt injection | No recall tools | No recall tools | PCP search/project sync through manager tools |
| Resume safety when PCP is down | Queue and fail-closed broker policy | Heartbeat stops; no transcript resume gate | Warns and injects blocking context for previously synced sessions | Import and manager operations fail with explicit cursor errors |
| Claim/link flow | Single-use claim links for eligible direct sessions | No claim UI | No claim UI | Imported identity/project evidence |
| Project/workspace sync | OpenClaw workspace metadata where configured | Device and directory metadata | Device and directory metadata | Full project/workspace registration and organization |
| Token model | Service credentials plus delegated grants | Scoped manager token; PCP mints session access | Scoped manager token plus temporary links | Scoped manager token and per-session access token |
| Automated verification | `thirdparty/openclaw-pcp/test` | `thirdparty/codex-pcp/hook.test.mjs` | Hook behavior tests and syntax checks | Importer, organizer, and presence tests |

The current PCP test command passes all third-party suites. The missing live proof is an end-to-end real session for each provider: register, append or sync, observe the receipt, disconnect PCP, resume, reconnect, and verify the same external key and cursor. That is the first acceptance job after moving the shared client.
