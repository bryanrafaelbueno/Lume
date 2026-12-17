# ADR-0001 - Free open source edition

- Status: Accepted
- Context: Lume Workspace is an open source project under the MIT license.
- Decision: single `community` edition, free and under the MIT license. `FUN-009` is satisfied by the entitlements information (`/api/workspaces/:wid/entitlements`). `FUN-109` keeps informational AI usage counters.
- Consequences: `PLANS` in the core exposes `COMMUNITY_LIMITS`; the UI states the MIT license and the open source edition; limits are technical and security only (e.g. 5 GiB per file, 20 MiB direct upload, rate limits); external integrations and AI use the user's credentials.
