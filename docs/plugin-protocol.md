# Installed plugins (protocol 1)


`GET /api/v1/plugin-instances` lists only the signed-in user's instances and the
recommended Codex release. `POST /api/v1/plugin-instances` enrolls `{label,
device_id,config}` and returns a one-time `pcpi_` credential. `PATCH
/api/v1/plugin-instances` accepts `{id,revision,config}` or `{id,revision,revoke:true}`;
revision conflicts return 409. These browser endpoints require OIDC; mutations
require CSRF. Instance and break-glass credentials cannot administer settings.

The strict config is `{schema_version:1,model,reasoning_effort,sync_enabled,
poll_seconds}` (30–300 seconds). Provider credentials are never stored here.

`POST /api/v1/plugin/check-in` authenticates a nonrevoked instance credential and
stores protocol/version/platform/capabilities, applied revision, config state,
effective default model, unresolved sync count, and up to 50 structured diagnostic
codes. Returns desired config/revision, bound device ID and recommended release.
Plugin reports cannot mutate desired config. Invalid reports return 400; unknown
applied revisions return 409. All responses containing settings are no-store.

`POST /api/v1/plugin/sync` accepts `{native_id,fingerprint,messages,expected_ids?,expected_hash?}`.
The source key is derived from the credential's device and Codex UUID. Sessions
must belong to the instance's owner. Batches append using stable external IDs;
a separate empty final batch verifies expected IDs and the ordered identity/role/content hash and records a durable receipt and a checksum of the
stored transcript. Missing IDs return 409 and mark the receipt failed. Disabled
sync returns 409. New sessions and their owner/task are created atomically.

`POST /api/v1/plugin/handoff` accepts `{source_key}` and returns a verified recorded
transcript snapshot for the same owner. Incomplete or modified snapshots return
409; inaccessible sessions return 404. Offline source changes and native provider
state are explicitly excluded. No remote compute, shell, installer, or host file
access is provided. See [Codex release](releases/codex-0.4.0.md).

`POST /api/v1/manager/sessions/by-key/:key/sync-receipt` is the explicit compatibility
path for existing manager clients posting the documented sync receipt body. The
parent by-key POST remains supported.

### Adapter resume credentials

`POST /api/v1/manager/sessions/:id/tokens` accepts `{"purpose":"resume"}`
with a scoped manager credential that covers the session and permits `mint_tokens`.
The response contains a one-hour transcript-only credential, the session ID and
relative `transcript_url`. Its token cannot append, rename or read other sessions.
See [adapter installation and resume](adapter-install.md).


