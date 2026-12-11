CURRENT RELEASE: Troven WPP 0.3 adds persistent email/password team accounts. Administrator-created users share the installation instances; no public signup. Sessions survive reload and an actual API container restart (verified in CI). First administrator setup requires the existing API key once. Read DOKPLOY-ACCOUNTS.txt and ACCOUNTS.txt. Production Composes pin the verified public image in RELEASE.json; no VPS deployment performed. Original illustration replaces the login credit link; component notices remain under collapsed Settings > Sobre e licencas. Earlier release notes below are historical.

CURRENT RELEASE: Troven WPP 0.2 retains the full rc2 backend, uses local API-key authentication without external activation at startup, and adds Lucide icons, instance webhooks, /docs/ and /mcp. Read TROVEN-0.2.txt for scope and limitations. GitHub build and isolated fresh-database startup tests passed; RELEASE.json and production Composes pin the verified public image. No VPS deployment or live WhatsApp validation was performed. Earlier historical notes below are superseded.

CURRENT PUBLICATION POLICY: main is the working and publishing branch. Source builds run on GitHub Actions. Production Compose files pull the verified immutable image in RELEASE.json without compiling on the VPS. Development builds use docker-compose.source.yml. Read DOKPLOY.txt first; earlier branch/overlay instructions below are historical.

TROVEN SOURCE DEVELOPMENT: read SOURCE.txt first. This branch builds from backend/ and includes console/ as original Troven UI. The diagnostic/deployment history below describes older overlay revisions and is superseded on this branch.

CURRENT SCOPE: NEW independent TrovenWPP installation at https://wpp.troven.com.br. Read DOKPLOY.txt. Prior instructions about reusing existing services/volumes are superseded. Current Compose creates separate database, Redis and sessions. Generated private Environment is delivered outside Git.

CURRENT PANEL GUIDE: read DOKPLOY.txt. docker-compose.dokploy.yml matches the supplied production service layout and builds from a pinned Git commit. Keep existing Dokploy Environment and project identity. The prior minimal external-volume Compose example below is superseded.

UPDATE 2026-12-10 — PANEL BUILD
BASE_IMAGE and ORIGINAL_SHA256 are no longer required environment variables. Dockerfile pins the public rc2 registry index digest evoapicloud/evolution-api@sha256:b4a18ed5213d34a0845f841ba9afae1b67940457d021b42af863eae67dc2cfbd. The original file hash is captured automatically from that immutable base, with version/layout guards. This public digest has NOT been compared with the image currently running on the VPS. Previous instructions requiring digest/hash collection apply only to verifying installed-image equivalence, not to the default build. Docker build and real-image validation remain pending. Keep current VPS credentials, volumes and integrations.

TROVEN EVOLUTION — candidate status-ack-v1 — 2026-12-10

Scope
Keep evoapicloud/evolution-api:2.4.0-rc2 and baileys 7.0.0-rc.9, including existing button/list behavior. No npm install, rebuild of Evolution, database change, deployment or server modification performed. This folder is a local Docker overlay candidate, not a published GitHub fork or built image.

Diagnosis
18/24 observed disconnects match missing status ACK; 428/keepalive and 503 require separate observation. A 500 fallback does not establish session corruption. This patch makes no claim to solve all disconnects.

Upstream evidence
Release 2.4.0-rc2 points to short commit 5624bda on develop. Resolve full SHA before creating a source fork; a release tag alone does not prove which source built the running image. Upstream package.json reports 2.4.0 and pins baileys rc.9.
https://github.com/evolution-foundation/evolution-api/releases/tag/2.4.0-rc2
https://raw.githubusercontent.com/evolution-foundation/evolution-api/2.4.0-rc2/package.json
Patch reference (NOT a downgrade):
https://raw.githubusercontent.com/evolution-foundation/evolution-api/2.3.8/patches/baileys+7.0.0-rc.9.patch
https://github.com/WhiskeySockets/Baileys/pull/2883
https://github.com/WhiskeySockets/Baileys/issues/2858

License review gate
The release LICENSE describes Apache 2.0 with additional requirements about frontend logo/copyright and visible Evolution usage notification to administrators. Retain upstream LICENSE, copyright and any NOTICE; retain Baileys license. Do not market this as unrestricted plain Apache 2.0 or replace upstream branding. Record Troven modifications. Compare license files inside the installed image before distribution, and include originals in the distributable repository. No license text is replaced by this overlay.
https://raw.githubusercontent.com/evolution-foundation/evolution-api/2.4.0-rc2/LICENSE

Implementation
apply.cjs adds a status-only handler using existing sendMessageAck; adds status to the offline processor map; registers CB:status through processNode. ACK failures call onUnexpectedError. Normal handleMessage is untouched. It aborts on unexpected versions, original hash mismatch, preexisting status handler or ambiguous source anchors. It retains the original entrypoint, user, workdir and command. Manifest is written to /opt/troven/build-manifest.json. Source maps will reflect the original file; use patched JS lines for debugging.

Required artifact capture (read-only)
Run sh collect-readonly.sh on Ubuntu. Never share .env, full docker inspect, API keys or session credentials. Send its output and the optional messages-recv.installed.js code artifact for compatibility review. If RepoDigests is empty, preserve/export the installed image and resolve its registry manifest; do not substitute a new pull of the mutable tag. Record platform. Compare the file in the pristine digest image with the running container: abort if local modifications explain any mismatch.

Build after compatibility review, on a host with Docker
node troven/verify.cjs
docker build --build-arg BASE_IMAGE=evoapicloud/evolution-api@sha256:REPLACE_WITH_INSTALLED_DIGEST --build-arg ORIGINAL_SHA256=REPLACE_WITH_FILE_HASH -t troven/evolution-api:2.4.0-rc2-status-ack.1 .
The placeholders intentionally cannot build. Build for the installed architecture. Copy exact upstream license artifacts into the release repository. Review diff against installed messages-recv.js. Verify image user/entrypoint/CMD and inherited runtime health configuration. Run imports/startup against isolated test DB/Redis and a dedicated WhatsApp test account; never run production session credentials in two containers simultaneously. Push only after these gates pass; record the resulting Troven image digest, build manifest and source revision.

Validation gates
Local test passed on Node v24.19.0: synthetic fixture verifies live routing, offline handler, caught ACK failure and duplicate/layout rejection. This does NOT verify real Baileys ACK fields, real queue ordering, installed-file compatibility, Evolution startup or stability.
In isolated integration, emit live status nodes and offline status nodes through the actual rc.9 socket; assert outgoing class=status, id, destination, type and optional participant/recipient against its existing sendMessageAck implementation. Check offline ordering with message/receipt/notification nodes. Force one ACK send rejection and verify later queue entries still run, with error reported. Exercise text/media and status with optional attributes.
Run send/receive text, image, audio, button and list regression tests, replies and webhooks. Record IDs and timestamps, inbound delays, duplicates, missing items and delivery semantics supported by the existing installation. Compare button/list behavior to the unmodified rc2 baseline.
With a dedicated account, queue inbound messages/status while disconnected, reconnect and verify backlog drains without duplication. Observe continuously at least 120 minutes after a status actually arrives (prefer 24 hours); record status ACK, connection changes, errors 500/428/503 and delayed inbound delivery. A 120-minute connection without a status received is not evidence this bug was exercised. No synthetic or live stability test has yet been run here.

Dokploy rollout proposal — DO NOT EXECUTE until agreed
1. Identify Compose service name and mounts/dependencies from /etc/dokploy/compose/evolution-evolutionapi-1fxwle/code/docker-compose.yml, keeping secrets private. Record current image ID/digest, replica count, restart policy, resources and configuration. Check no volume shadows patched node_modules.
2. Agree a maintenance window. Securely back up Compose and environment, a consistent database dump, Redis data when used for sessions, all instance/session/storage volumes and external stores required for restore. Use database-native backup or quiesce writers; do not tar a live database volume. Encrypt/restrict backups; verify restore in isolation. Preserve original image locally and in registry if needed.
3. In Dokploy's source of truth, replace only the Evolution service image with the tested Troven image DIGEST. Preserve service name, volumes, networks, environment, ports and labels. Review diff. Do not paste a generic Compose replacement or edit only a generated file which Dokploy will overwrite.
4. After explicit deployment agreement, recreate only the Evolution service through Dokploy. Never docker compose down -v. Confirm Troven and Sistema Troven reconnect without new QR and run regression checks, including buttons and lists.
5. Monitor at least 120 minutes with status traffic, then 24 hours. Roll back for lost/delayed inbound, broken button/list baseline, queue stalls or increased disconnects.
6. Rollback: restore the previous image digest in Dokploy and recreate only that service with the same mounts/environment. Avoid running two consumers on the same session. Do not restore old session/database backups automatically: restore only if data recovery is needed, with service stopped and an agreed recovery point. Inspect inherited startup migration behavior before deployment even though app version is unchanged.

Remaining gates
Installed digest/platform, exact source and licenses; real-file patch diff; full upstream source commit verification; Docker build and actual-image integration; live observation; registry destination; deployment agreement. No deploy or published image exists yet.
