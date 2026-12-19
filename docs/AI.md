# Lume AI integration - architecture, operation and maintenance

This document describes the AI implementation as built in the repository. It covers the server modules, browser entry points, request flows, configuration, context assembly, provider adapters, errors, history, security and extension points. Prompt text and prompt maintenance rules live in [AI_PROMPTS.md](AI_PROMPTS.md).

AI is optional in Lume. With no provider configured the product works normally and every AI endpoint returns `503 ai_not_configured`. Lume never bills users for provider usage, never proxies payments and never falls back silently to the deterministic `stub` provider.

## 1. Module map

| Layer                               | File                                                        | Responsibility                                                                                                                                                                                                                 |
| ----------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| API routes and orchestration        | `apps/server/src/modules/ai.ts`                             | All `/api/.../ai/...` routes, connector retrieval for Drive/GitHub/Gmail/Calendar/Figma/Zendesk, writing/chat/search/autofill/meeting-notes/agents/skills/external-agent endpoints, config and policy endpoints, audit records |
| Provider adapter and prompt runtime | `apps/server/src/services/aiService.ts`                     | `resolveAiConfig`, `resolveTranscriptionConfig`, `generateAiCompletion`, `callExternalProvider`, provider error formatting, PII redaction, `stubCompletion`, `transcribeAudio`, context retrieval, prompt constants            |
| Connector provisioning              | `apps/server/src/services/aiConnectors.ts`                  | `AI_PROVIDERS`, `AI_PROVIDER_INFO`, OAuth-provider to AI-provider mapping, automatic connector provisioning and backfill, disconnect synchronization                                                                           |
| OAuth token access                  | `apps/server/src/services/oauthProviders.ts`                | Per-user OAuth apps (GitHub, Google, Figma, Zendesk), encrypted tokens, refresh, `getOAuthAccessToken`                                                                                                                         |
| Content extraction                  | `apps/server/src/services/connectorContent.ts`              | DOCX, XLSX, PPTX, PDF, HTML and plain-text extraction, email body helpers, byte/text helpers                                                                                                                                   |
| AI markdown apply                   | `apps/server/src/modules/pages.ts`                          | `POST /api/pages/:pageId/ai/apply`, validates Markdown blocks and replaces/appends page blocks                                                                                                                                 |
| Automation AI action                | `apps/server/src/services/automationRunner.ts`              | `run_ai` automation action using `generateAiCompletion` and `AUTOMATION_SYSTEM_PROMPT`                                                                                                                                         |
| Secret encryption                   | `apps/server/src/lib/secrets.ts`                            | AES-256-GCM encryption of workspace AI keys, transcription keys and OAuth tokens with `LUME_SIGNING_SECRET`                                                                                                                    |
| Browser AI workspace                | `apps/web/src/components/AiPage.tsx`                        | `/app/ai` tabs: Chat & Q&A, Writing, Connected search, Meeting Notes, Agents, Skills, External Agents, Usage & policies                                                                                                        |
| Editor ask/write panel              | `apps/web/src/components/EditorPage.tsx` (`AiPanel`)        | Ask AI about the current page/workspace; Write tab uses `/ai/write`                                                                                                                                                            |
| Editor page-edit drawer             | `apps/web/src/components/PageAiDrawer.tsx`                  | `Edit with AI` drawer, calls `/ai/chat` with `mode: "page_edit"`, `useConnectors: true` and applies returned Markdown to the page                                                                                              |
| Editor selection AI                 | `apps/web/src/components/EditorPage.tsx` (`runSelectionAi`) | Inline selection rewrite, calls `/ai/write` with `pageId` and applies rich-text replacement                                                                                                                                    |
| Database autofill                   | `apps/web/src/components/DatabasePage.tsx`                  | Per-property AI button in RecordPeek and batch `AI autofill` modal in database toolbar                                                                                                                                         |
| Settings                            | `apps/web/src/components/SettingsPage.tsx`                  | Text AI provider/key/base URL/model and separate audio transcription provider/key/base URL/model                                                                                                                               |
| Connections                         | `apps/web/src/components/ConnectionsPanel.tsx`              | App OAuth connections, AI search connector status, `Full content` / `Metadata only` switch (`config.readContent`)                                                                                                              |
| Markdown rendering                  | `apps/web/src/components/MarkdownView.tsx`                  | Safe Markdown rendering for AI answers, included KaTeX equations                                                                                                                                                               |

Database tables involved (`infra/migrations/0001_init.sql`): `ai_agents`, `ai_sessions`, `ai_messages`, `ai_skills`, `ai_connectors`, `ai_credits` (legacy), `ai_policies`, `meeting_notes`, `external_agents`, `oauth_connections`, `integration_connections`; workspace configuration lives in `workspaces.settings.aiConfig` and `workspaces.settings.transcriptionConfig`.

## 2. Providers, models and configuration

### Provider types

`resolveAiConfig(db, config, workspaceId)` in `aiService.ts` resolves the runtime in this order:

1. Workspace settings `workspaces.settings.aiConfig` when `provider` is present.
2. Server environment fallback (`LUME_AI_PROVIDER`, `LUME_AI_API_KEY`, `LUME_AI_BASE_URL`, `LUME_AI_MODEL`).
3. `none` when neither is configured.

Supported text providers:

| Provider                                   | Request shape                                                                                                                                        | Default base URL / endpoint                                                                                | Default model when `model` is empty |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `openai` (also OpenAI-compatible gateways) | `POST <base>/chat/completions` with `Authorization: Bearer <key>`, `messages`, `temperature: 0.2`, optional `max_tokens`                             | `https://api.openai.com/v1`; a full `.../chat/completions` URL is kept as-is; trailing slashes are removed | `gpt-4o-mini`                       |
| `anthropic`                                | `POST <base>/v1/messages` with `x-api-key`, `anthropic-version: 2023-06-01`, `system`, `messages`, `max_tokens` (default 8192)                       | `https://api.anthropic.com`                                                                                | `claude-3-5-haiku-latest`           |
| `ollama`                                   | `POST <base>/api/generate` with `model`, `system`, `prompt`, `stream: false`, `options.num_predict`                                                  | base URL is required in workspace settings; env default `http://localhost:11434`                           | `llama3.2`                          |
| `none`                                     | No calls                                                                                                                                             | n/a                                                                                                        | n/a                                 |
| `stub`                                     | Deterministic local implementation in `stubCompletion`; used explicitly in tests/CI only (`LUME_AI_PROVIDER=stub` is not accepted from workspace UI) | n/a                                                                                                        | `lume-stub-1`                       |

Provider request timeout is `AbortSignal.timeout(45_000)` for text and `60_000` for transcription. History is limited to the last 8 messages, each truncated to 16,000 characters before sending. Context is limited to 16 items, 150,000 characters per item and 300,000 characters total; truncated sources receive `[Source truncated]` in the prompt.

### OpenCode-compatible endpoints

`resolveOpenAiEndpoint` preserves a full `/chat/completions` URL. When the configured base URL points at `opencode.ai/inference/openai/...`, `callExternalProvider` sends the `x-opencode-session: lume-<workspaceId>` header. If that gateway responds with a non-2xx status, Lume retries once against the Go gateway (`/inference/openai/` replaced by `/inference/go/openai/`), keeping the first error when it is HTTP 402 or 403 (balance/permission) and otherwise preferring the Go response. Provider error messages are normalized to `provider rejected authentication (401/403)`, `no balance or credits (402)`, `endpoint not found (404)`, `rate limit (429)` or a generic HTTP status; the configured API key is replaced with `[key]` if it appears in an error body.

### Workspace configuration API and UI

- `GET /api/workspaces/:wid/ai/config` returns `{ provider, model, baseUrl, hasApiKey, configured, source, optional }`. The key is never returned.
- `PUT /api/workspaces/:wid/ai/config` (owner/admin) accepts `provider`, optional `apiKey`, `baseUrl`, `model`. For `openai`/`anthropic` an API key is required; for `ollama` a base URL is required. Keys are encrypted with `encryptSecret(config.signingSecret, ...)` under `enc:v1:` and stored in workspace settings. Sending `apiKey: ""` or `null` clears the key. Provider `none` clears key/base URL/model.
- `GET /api/workspaces/:wid/ai/status` returns effective provider/model, `configured`, `liveProviderConfigured`, source, key presence, transcription status, usage summary, policy defaults/overrides, agent count and connector rows.
- `GET/PUT /api/workspaces/:wid/ai/transcription-config` is independent from text AI and accepts `none` or `openai` (OpenAI-compatible `/audio/transcriptions` endpoint, key and/or base URL, model default `whisper-1`).
- Environment variables: `LUME_AI_PROVIDER`, `LUME_AI_API_KEY`, `LUME_AI_BASE_URL`, `LUME_AI_MODEL`; `LUME_TRANSCRIPTION_PROVIDER`, `LUME_TRANSCRIPTION_API_KEY`, `LUME_TRANSCRIPTION_BASE_URL`, `LUME_TRANSCRIPTION_MODEL`. Workspace values take precedence over env for text and transcription.
- `GET /api/workspaces/:wid/ai/usage` returns informational session/unit counts and recent sessions. `credits_used` is incremented by the cost constants in `AI_ACTION_COST` (writing 1, chat 2, connected_search 3, autofill 2, meeting_notes 5, agent 3, skill 1), but Lume does not charge users or enforce a balance.

### Policies

`GET/PATCH /api/workspaces/:wid/ai/policies` (owner/admin) stores settings in `ai_policies.settings`:

| Key                             | Default | Effect                                                                                                                                                 |
| ------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `enabled`                       | `true`  | When `false`, `requireAiMember` and `generateAiCompletion` reject AI requests with `403`                                                               |
| `allowConnectedSearch`          | `true`  | When `false`, `/ai/search` skips connected sources (workspace search still works)                                                                      |
| `requireConsentForMeetingNotes` | `true`  | Requires `consent: true` on meeting note creation/transcription                                                                                        |
| `redactPii`                     | `true`  | When `false`, `generateAiCompletion` skips `redactSensitiveText` on prompt and context; default redacts emails and phone numbers before provider calls |
| `agentIntersectionPolicy`       | `false` | When `true`, an agent may only see granted pages that the requesting user can also access                                                              |
| `allowedModels`                 | none    | Accepted and persisted for API compatibility but not enforced by the current provider adapter (see limitations)                                        |

Policy changes are audited as `ai.policy_updated`.

## 3. Request lifecycle

Every AI completion flows through `generateAiCompletion(db, config, input)`:

1. Read `ai_policies` for the workspace; reject `enabled === false`.
2. Resolve provider runtime via `resolveAiConfig`; reject `503 ai_not_configured` when unconfigured or `none`.
3. Slice context to 16 items; assemble `<source title="...">...</source>` blocks with 150,000-character per-source and 300,000-character total caps. Titles are stripped of `<`, `>` and `"`.
4. If the workspace policy has `redactPii !== false`, run `redactSensitiveText` on the user prompt and context; email addresses become `[email-redacted]` and Brazilian/general phone-like numbers with at least 10 digits become `[phone-redacted]`.
5. Build `system` as `SAFE_SYSTEM_PROMPT + "\n\n" + input.system`, and the user message as `<prompt>\n\n<context>...</context>` (with a redaction note when redaction occurred).
6. Call `callExternalProvider` (`openai`, `anthropic`, `ollama`) or the local deterministic `stubCompletion`.
7. Reject empty provider responses with `502 ai_provider_error`.
8. Return `{ text, provider, model, creditsUsed: 0, citations, redacted }`. Citations are generated mechanically from context items with an `id` (`{ pageId: item.id, title, snippet: first 160 chars }`); connector sources use `connector:<provider>` as `pageId`.

Routes add their own validation, retrieval, persistence, audit and response formatting around this core.

### Route summary

| Endpoint                                                                                                   | Auth/policy                                                     | Context assembled                                                                                                                                                                                               | Output / persistence                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/workspaces/:wid/ai/write`                                                                       | `requireAiMember`; policy `enabled`                             | Optional page content for `pageId` (view required); optional connectors when `useConnectors` (default `true`); connector mode `writing`                                                                         | `{ text, action, provider, model, citations }`; audit `ai.writing_used`                                                                                                                                                                                                           |
| `POST /api/workspaces/:wid/ai/chat`                                                                        | `requireAiMember`                                               | ACL-filtered workspace retrieval (`limit 6`), page content prepended for `pageId`, agent grant filtering, connected sources unless `useConnectors: false` or custom agent; connector mode `page_edit` or `chat` | Creates/reuses `ai_sessions` and `ai_messages`; returns `sessionId`, assistant message with citations, provider/model/redacted                                                                                                                                                    |
| `POST /api/workspaces/:wid/ai/search`                                                                      | `requireAiMember`; `allowConnectedSearch`                       | Workspace retrieval unless query targets an app; connected sources; connector mode `search`                                                                                                                     | `{ answer, citations, sources, provider }`; no session persisted                                                                                                                                                                                                                  |
| `POST /api/records/:recordId/ai/autofill`                                                                  | Page `edit_content`, unlocked; `requireAiMember`                | Record data from `computeSourceRows` (`<record>` JSON, max 4000 chars), property name/type, select/status options, optional extra instruction                                                                   | Validates result by property type, matches select/status options exactly/case-insensitively, parses number/checkbox/multi_select, validates via `validateRecordInput`, updates record, audit `ai.autofill_applied`; returns `{ recordId, property, value, suggestion, provider }` |
| `POST /api/workspaces/:wid/ai/meeting-notes`                                                               | `requireAiMember`; consent policy                               | Transcript pasted by user or `transcribeAudio` output; optional parent page requires `edit_content` and unlocked page                                                                                           | Creates a page `Notes: <title>` with summary and transcript quote blocks, stores `meeting_notes`, audit `ai.meeting_notes_created`; returns meeting note                                                                                                                          |
| `POST /api/workspaces/:wid/ai/agents` / `PATCH /api/ai/agents/:id` / `DELETE`                              | Owner/admin or creator for patch; agent CRUD                    | n/a                                                                                                                                                                                                             | Stores `name`, `description`, `instructions`, `model`, `tools`, `triggers`, `enabled`, `shareLevel`; audit on create                                                                                                                                                              |
| `POST /api/workspaces/:wid/ai/chat` with `agentId`                                                         | Agent enabled; agent grants; user workspace membership          | Workspace retrieval filtered by `acl` rows with `principal_kind='agent'`; optional user-access intersection; connectors and page retrieval rules as above; `AGENT_SYSTEM_PROMPT` wraps agent instructions       | Same session/message persistence as chat                                                                                                                                                                                                                                          |
| `GET/POST/DELETE /api/ai/agents/:id/grants`                                                                | Workspace member; owner/admin or creator rules                  | Grants only pages the grantor has full access to                                                                                                                                                                | `acl` rows with `principal_kind='agent'`; audit grant add/remove                                                                                                                                                                                                                  |
| `GET/POST/PATCH/DELETE /api/workspaces/:wid/ai/skills`                                                     | Workspace member for list; owner/admin or creator for mutations | n/a                                                                                                                                                                                                             | Stores skill `name`, `description`, `instructions`, `files`                                                                                                                                                                                                                       |
| `POST /api/ai/skills/:skillId/run`                                                                         | `requireAiMember`                                               | ACL-filtered workspace retrieval (`limit 5`); skill instructions wrapped by `SKILL_SYSTEM_PROMPT`                                                                                                               | `{ output, citations, skill }`                                                                                                                                                                                                                                                    |
| `GET/POST/DELETE /api/workspaces/:wid/ai/external-agents`                                                  | Workspace member for list; owner/admin for mutations            | n/a                                                                                                                                                                                                             | Stores external agent `name`, `client_id`, `scopes`, `status` for the MCP/API gateway; no model call in this module                                                                                                                                                               |
| `GET /api/workspaces/:wid/ai/sessions`, `GET /api/ai/sessions/:id/messages`, `DELETE /api/ai/sessions/:id` | Workspace member; session owner (admins may read messages)      | History for chat is loaded from the session                                                                                                                                                                     | Session list, messages with citations, deletion                                                                                                                                                                                                                                   |
| `POST /api/workspaces/:wid/ai/connectors` etc.                                                             | Workspace owner/admin for mutations                             | n/a                                                                                                                                                                                                             | AI search connector CRUD and status; live providers require OAuth connections and configured app credentials; `config.readContent` toggles full content vs metadata                                                                                                               |
| `POST /api/pages/:pageId/ai/apply`                                                                         | Page edit access and unlocked page in `pages.ts`                | n/a                                                                                                                                                                                                             | Converts AI Markdown via `markdownToBlocks`, validates each block payload, replaces or appends blocks, snapshots page, audit `page.ai_markdown_applied`                                                                                                                           |
| `run_ai` automation action                                                                                 | Executed by automation runner                                   | No retrieval; uses `AUTOMATION_SYSTEM_PROMPT` and the configured prompt with variables interpolated                                                                                                             | Returns text and optionally inserts a paragraph block into the event page when no output property is configured                                                                                                                                                                   |
| `POST /api/integrations/.../actions/...` (GitHub/Drive/Figma/Zendesk)                                      | OAuth connection per user                                       | n/a                                                                                                                                                                                                             | Provider actions, separate from completion prompts; GitHub/Drive/Figma/Zendesk APIs returned as structured results                                                                                                                                                                |

## 4. Browser entry points and data flow

### `/app/ai` (`AiPage.tsx`)

- **Chat & Q&A**: loads sessions (`GET /ai/sessions`), agents (`GET /ai/agents`) and connected app labels (`GET /ai/connectors`); posts to `/ai/chat` with `sessionId`, `message`, optional `agentId`; shows citations as page links or connector chips; allows viewing previous session messages. Session creation returns HTTP 201 on first message, 200 on continuation.
- **Writing**: posts `{ action, text }` to `/ai/write`; actions exposed in the tab are Improve, Fix, Summarize, Translate, Adjust tone, Continue (the API also supports Explain, Reformat and Custom used by editor selection AI).
- **Connected search**: posts `{ query }` to `/ai/search`; renders answer and source cards with connector badges.
- **Meeting Notes**: posts title, transcript or audio base64, and consent checkbox to `/ai/meeting-notes`; lists saved notes and links to generated pages. Audio is capped at 10 MB in the UI and server; transcript is ignored when audio is supplied.
- **Agents**: creates custom agents (`name`, `instructions`), pauses/enables, deletes, and opens the Page access modal (search pages, grant levels `view`, `comment`, `edit`, `full`, remove grants). It explains that agents never inherit creator access automatically.
- **Skills**: creates skills (`name`, `instructions`), lists, deletes, and runs them with an input textarea.
- **External Agents**: creates/deletes client records for the MCP/API gateway.
- **Usage & policies**: shows informational usage and provider status, and edits admin policies (enabled, connected search, consent, PII redaction, agent intersection).

### Editor (`EditorPage.tsx` and `PageAiDrawer.tsx`)

- **Ask AI / Write panel (`AiPanel`)**: opened from the editor toolbar/menu or selection AI entry points. Ask sends `/ai/chat` with `pageId` (connectors enabled by default), so page content is the first context source and connector sources are appended. Write sends `/ai/write` with `action`, `text`, `pageId` and optional `instruction`. Results can replace or insert content through `applyAiResult`.
- **Edit with AI drawer (`PageAiDrawer`)**: posts `/ai/chat` with `message`, `pageId`, `mode: "page_edit"`, `useConnectors: true`; keeps a local message list and session ID; supports `Replace page` and `Add to page` buttons. Those call `POST /api/pages/:pageId/ai/apply` with `mode: "replace" | "append"`. Citations render page links or connector chips. The drawer is intentionally ephemeral in the browser (it does not reload old drawer sessions after close), while the session/messages are persisted server-side.
- **Selection AI (`runSelectionAi`)**: sends `/ai/write` with `action` (`improve`, `fix`, `explain`, `reformat`, `custom`) and selected text plus `pageId`, then applies the first block of parsed inline Markdown as a rich-text replacement. In Suggesting mode the editor stores the result as a suggestion rather than mutating the page directly.
- **Inline AI edit in slash/selection toolbar** uses the same `/ai/write` endpoint with the selected block text.

### Database (`DatabasePage.tsx`)

- RecordPeek property AI button calls `POST /api/records/:currentId/ai/autofill` with `{ property }` and fills only the selected property after validation.
- Database toolbar `AI autofill` opens a modal to choose eligible properties and applies them over visible records sequentially via the same endpoint; errors are shown per property.

### Settings and Connections

`Settings -> AI` edits provider, key, base URL, model and audio transcription config; `Settings -> Connections` connects OAuth apps (GitHub, Google Drive/Gmail/Calendar, Figma, Zendesk), shows AI search connector rows with `Full content` / `Metadata only`, and manages MCP connections separately. OAuth callbacks call `ensureAiConnectorsForOAuthProvider`, and connector access also backfills existing OAuth connections.

## 5. Context and retrieval details

### Workspace retrieval

`retrieveAccessibleContext` builds the workspace access map for the requesting user, reads indexed rows from `search_index`, filters by `accessible` (`read_content` capability and ACL level), runs the pure `searchDocuments` ranker from `@lume/core` with the query and limit (default 6), and returns `{ id, title, content, snippet }`. Only pages the user can view are included. Custom agents filter the resulting context to pages granted to the agent; when `agentIntersectionPolicy` is true, the user must also have access.

### Connected sources

`collectConnectedSources(workspaceId, userId, query)`:

1. Calls `ensureAiConnectorsForConnectedApps` to backfill connectors for existing OAuth connections.
2. Reads `ai_connectors` rows with `status = 'connected'` for the workspace and deduplicates by provider.
3. Applies `targetedConnectorProviders(query)` when the query mentions a specific app or domain terms. Targeted queries restrict connector retrieval to that app and, for search/chat without a page, skip workspace page retrieval.
4. Checks `connectorConfigured` (OAuth app configured globally + workspace has an active user OAuth connection).
5. Reads `config.readContent !== false` to decide full content vs metadata only.
6. Calls `connectorDocuments` for the provider and builds one source per returned document plus a synthetic connected-source item when no matches are returned.

Provider retrieval (all use the requesting user's OAuth token and fail soft to empty results on provider errors):

| Provider       | Retrieval behavior                                                                                                                                                                                                                                                                        |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `github`       | Lists up to 100 updated accessible repos, scores by query terms/URLs, loads details and README (raw or base64), searches issues/PRs scoped to matched repos, returns repository descriptions, topics, language, links and README/issue excerpts                                           |
| `google_drive` | Lists up to 10 recent files or keyword matches with `supportsAllDrives=true`, extracts links/names/types/dates, and when full content is enabled exports Google Docs/Sheets/Slides or downloads/extracts text from DOCX, XLSX, PPTX, PDF, HTML and text files using `connectorContent.ts` |
| `gmail`        | Searches matching messages (up to 10) and reads full bodies with `extractEmailBody` when full content is enabled                                                                                                                                                                          |
| `calendar`     | Lists matching primary calendar events with descriptions when allowed                                                                                                                                                                                                                     |
| `figma`        | Reads file metadata and traverses text layers/frame names when allowed                                                                                                                                                                                                                    |
| `zendesk`      | Searches tickets and reads ticket comments/details when allowed                                                                                                                                                                                                                           |

Sources arrive in the model prompt as `<source title="[provider] ...">...</source>`. Connector citations in responses have `pageId` values starting with `connector:`; the browser renders them as non-link chips with a plug icon. The UI never exposes raw tokens.

### Page context

When `pageId` is supplied to `/ai/chat` or `/ai/write`, the server verifies workspace membership and view permission, loads the page row, extracts page text with `blocksToSearchContent` (up to 500,000 characters), and prepends a source with the page title and body. The page source is always first in chat context, which is still subject to the 16-source and 300,000-character caps.

### Agents and skills

- Agent chat uses `AGENT_SYSTEM_PROMPT`, the agent name and its `instructions`; tool, model and trigger columns are stored but not interpreted by the completion path (see limitations).
- Skills use `SKILL_SYSTEM_PROMPT`, skill name and instructions, plus up to 5 ACL-filtered workspace sources. `files` on a skill is stored but not injected into the prompt.

## 6. Errors, validation and responses

- Validation errors return `400` with `errors.validation` messages (for example missing instruction for `custom`, unsupported autofill type, no transcript/audio, missing consent, invalid URL/base URL).
- Unauthorized users receive `401`; guests/restricted members, disabled AI, non-admin configuration, locked pages and missing permissions receive `403`; missing/foreign workspace resources return `404` or `403` per access helper.
- Unconfigured text AI returns `503 ai_not_configured`; unconfigured transcription returns `503 transcription_not_configured`.
- Provider failures return `502 ai_provider_error` or `502 ai_transcription_error` with a sanitized detail; timeouts surface through the fetch `AbortSignal` error wrapped in the same 502 shape. Empty provider output returns `502 ai_provider_error` ("empty response") or `502 ai_transcription_error`.
- Provider error bodies are parsed for `error.message`/`message`, collapsed whitespace, capped at 400 chars and have the API key replaced with `[key]`. Friendly prefixes distinguish 401/403, 402, 404 and 429.
- Autofill invalid model output returns `400` with `code: validation_error` and details; select/status suggestions that do not match allowed options include `suggestion` and `options`.
- Responses include citations derived from the actual sent context, never provider-invented citation metadata. `redacted` is returned on chat/write responses.

## 7. Conversations and history

- `ai_sessions` stores workspace, user, optional agent, title (first message, 60 chars), page ID, status and `credits_used`.
- `ai_messages` stores role (`user`/`assistant`), content and JSON citations; chat appends the user message before retrieval and the assistant message after completion.
- Chat loads the last 8 user/assistant messages for the same session, truncates each to 16,000 characters, drops leading assistant messages, and sends them as provider history between system and the new user message.
- `GET /api/ai/sessions/:id/messages` allows the session owner; workspace owners/admins may read other users' sessions by ID (not listed in their own session list), while deletion requires the session owner.
- Session titles are not generated by AI; they are the first 60 characters of the first message.

## 8. Security and privacy

- AI endpoints require authenticated workspace membership; guests and restricted roles are rejected by `requireAiMember`. Configuration/policy/connector mutations require owner/admin (some agent/skill mutations allow the creator).
- Secrets are encrypted with AES-256-GCM using a key derived from `LUME_SIGNING_SECRET`; API responses only expose `hasApiKey` booleans. Provider errors are scrubbed of the key.
- Context is permission-aware: workspace search filters by user ACL and capability; page ID access is checked for view/edit; custom agents see only pages granted to them, optionally intersected with user permissions.
- Connectors use per-user OAuth connections and provider APIs; tokens are never placed in prompts. Disconnect updates connector status.
- Prompt injection defenses: source/page/record/text/transcript content is delimiter-wrapped and the base system prompt declares it untrusted data; mode prompts repeat the data boundary. The model output is not blindly executed: AI page edits are parsed as Markdown blocks and validated; autofill values are revalidated against the record schema and select options; citations are constructed by the server.
- PII redaction defaults on; it can be disabled only by an explicit workspace policy change (`redactPii: false`) and is audited. Redaction is pattern-based for emails and phone-like numbers, not a full DLP engine.
- Audit events recorded: `ai.config_updated`, `ai.transcription_config_updated`, `ai.policy_updated`, `ai.writing_used`, `ai.autofill_applied`, `ai.meeting_notes_created`, `ai.agent_created`, `ai.agent_grant_added`, `ai.agent_grant_removed`, `page.ai_markdown_applied`. Chat sessions/messages themselves are not audit-logged per message.

## 9. Known limitations and notes for maintenance

- `stub` is a deterministic test provider; it is not a fallback in production and must not be exposed as a workspace provider option.
- No streaming responses are implemented; all completions are single HTTP responses. Usage units are informational; `AI_ACTION_COST` does not bill or enforce credits. `ai_credits` and agent `credit_limit_monthly` are not enforced.
- `allowedModels` policy is persisted but not enforced. Agent `model`, `tools`, `triggers` and `shareLevel` are stored/returned but not used by chat execution; skill `files` is stored but not included in prompts. External agents are records for the separate MCP/API gateway, not Lume chat agents.
- Provider-specific parameters: OpenAI uses `temperature: 0.2`, optional `max_tokens`; Anthropic uses `max_tokens` default 8192; Ollama uses `num_predict`. No token counting is done before sending; limits are character-based.
- `PageAiDrawer` persists sessions server-side but does not restore its local drawer transcript after closing; `AiPage` does restore sessions.
- `meeting_notes.decisions` is extracted from bullets under a `## Decisions` heading when present; legacy outputs fall back to all `- ` lines. Audio transcription is a separate provider configuration and requires consent by policy.
- Batch autofill is sequential and reports progress per property; unsupported property types are skipped/rejected as defined in `DatabasePage.tsx` and the route guard.
- `redactPii: false` intentionally allows PII to reach the configured provider; document and audit any change to the default.
- When adding a provider, route, connector or prompt, update [AI_PROMPTS.md](AI_PROMPTS.md), tests and this document together.

## 10. Extension guide

### Add or change a text provider

1. Add the provider id to `AppConfig["aiProvider"]`/UI option list in `apps/server/src/config.ts` and `apps/web/src/components/SettingsPage.tsx`, plus validation in `PUT /api/workspaces/:wid/ai/config` and `resolveAiConfig`.
2. Implement request/response handling in `callExternalProvider` in `aiService.ts` using `AbortSignal.timeout`, sanitized errors and no secret logging.
3. Add model defaults, endpoint normalization and error mapping; add a provider test in `apps/server/test/ai-config.test.ts` covering success, failure, redaction and endpoint behavior.
4. Update `docs/DEVELOPMENT.md`, `docs/VERCEL.md` and this document if env vars or defaults change.

### Add a route or AI action

1. Validate input with `zod` and call `requireAiMember` (or stricter) plus resource access checks.
2. Assemble only permission-filtered context; pass `system` from named prompt constants; wrap untrusted data in `<context>`/`<source>`/domain tags.
3. Call `generateAiCompletion` with the correct `action`, `prompt`, optional `system`, `history`, `context`; never pass raw provider credentials or tokens.
4. Validate/parse model output before persisting; record audit events; return citations from `completion.citations`.
5. Add server tests for success, validation errors, access denial, prompt injection/redaction and provider failure; update `AI_PROMPTS.md`.

### Add a connector provider

1. Extend `AI_PROVIDERS` and `AI_PROVIDER_INFO` in `aiConnectors.ts`; map its OAuth provider in `aiOAuthProvider`/`aiProvidersForOAuthProvider`.
2. Add `connectorDocuments` retrieval in `modules/ai.ts` using the user's OAuth token, bounded pagination/timeout and fail-soft error handling; add content extraction in `connectorContent.ts` if needed.
3. Update Settings -> Connections labels, `targetedConnectorProviders` keywords, and mock provider harnesses/tests. Update this document and `AI_PROMPTS.md`.

### Change a prompt

1. Edit the named constant in `aiService.ts` or the route-specific prompt builder in `modules/ai.ts`; keep safety rules ahead of role/app instructions and keep untrusted data delimiters.
2. Update `docs/AI_PROMPTS.md` with the exact new behavior and maintenance notes.
3. Add or update tests in `ai-config.test.ts` (external provider payloads: system/user messages, redaction, errors), `connections.test.ts` (connector context/citations), `platform.test.ts` (stub behavior), `security.test.ts` (injection/ACL) and `editor-extended.spec.ts`/`productivity.spec.ts` for browser flows.
4. When validating with a real provider, use a local env var or temporary test configuration; never commit API keys or provider credentials to code, docs or test fixtures.

## 11. Test map

| Area                                                                                                                           | Tests                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Provider config, endpoint normalization, PII redaction/opt-out, external payload prompts, errors and transcription separation  | `apps/server/test/ai-config.test.ts`                                      |
| Connector OAuth, automatic connector provisioning, targeted Drive/GitHub retrieval, page edit/writing connectors and citations | `apps/server/test/connections.test.ts`                                    |
| Stub flows for writing, chat citations, search, autofill, meeting notes, agents/grants, skills                                 | `apps/server/test/platform.test.ts`                                       |
| Prompt injection, ACL filtering, AI write redaction and OAuth/PKCE security                                                    | `apps/server/test/security.test.ts`                                       |
| Browser chat/writing/policies, editor Ask/Write/Page edit drawer/selection AI payloads and AI apply                            | `tests/e2e/productivity.spec.ts`, `tests/e2e/editor-extended.spec.ts`     |
| Database autofill modal/API                                                                                                    | `tests/e2e/notion-parity.spec.ts`                                         |
| Connections UI and connector configuration                                                                                     | `tests/e2e/platform-ui.spec.ts`                                           |
| AI settings/transcription configuration                                                                                        | `tests/e2e/editor-extended.spec.ts`, `apps/server/test/ai-config.test.ts` |
| Prompt contract and maintenance                                                                                                | `docs/AI_PROMPTS.md`                                                      |

Real-provider validation performed during this audit with an OpenCode Go OpenAI-compatible endpoint and `deepseek-v4.1-flash` (key supplied only via environment variable, never stored in the repository) exercised writing, page edit with connected Drive context, meeting notes with prompt injection in the transcript, unknown-answer chat, autofill select/number, agent boundary and skill output. All outputs followed the prompt contracts.
