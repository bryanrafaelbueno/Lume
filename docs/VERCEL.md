# Deploy on Vercel (web/PWA + API + PostgreSQL)

The `lume-workspace` project on Vercel hosts the **web/PWA** and the **HTTP API** (Fastify bundled as a Function) with **persistent Neon PostgreSQL** connected through the Vercel Marketplace. Lume is a web-only product; no desktop or mobile app build is deployed.

## Production

- URL: **https://lume-workspace.vercel.app**
- Healthcheck: `GET /readyz` returns `{"status":"ready","database":"postgres"}`.
- Database: Neon PostgreSQL provisioned by the `neon` integration on Vercel; the `DATABASE_URL` (pooled) variable is injected automatically into Production, Preview and Development environments.
- Migrations applied in production: `0001_init.sql`, `0002_yjs.sql`, `0003_standalone_mail.sql`, `0004_yjs_revision.sql`, `0005_public_edit_default.sql`, `0006_storage_objects.sql`, `0007_oauth_connections.sql`, `0008_remove_mail_sandbox.sql`, `0009_profile_icon.sql`, `0010_finalize_integrations.sql`, `0011_remove_unconfigured_integrations.sql`, `0012_remove_custom_view.sql`, `0013_mcp_connections.sql`, `0014_oauth_app_connections.sql`, `0015_database_templates.sql`, `0016_sidebar_preferences.sql`.

## How it works

1. `vercel.json` defines:
   - `buildCommand`: build of `@lume/web` and generation of the `api/proxy.js` bundle via `node scripts/build-vercel-api.mjs` (esbuild).
   - `outputDirectory`: `apps/web/dist`.
   - `functions`: `api/proxy.js` with `maxDuration: 60` and `memory: 1024`.
   - `rewrites`: `/api/*`, `/v1/*`, `/mcp`, `/scim/*`, `/healthz` and `/readyz` go to `/api/proxy`; SPA routes (`/p/*`, `/f/*`, `/app/*`, `/invite/*`) go to `/index.html`.
   - `crons`: daily fallback call to `/api/cron/tick` for background jobs even when no browser is open.
2. `serverless/proxy.ts` mounts Fastify (`buildApp`) using Neon's `DATABASE_URL` and runs `app.routing(req, res)` per request.
3. Persistent state (users, sessions, workspaces, pages, databases, comments, mail, audit) lives in Neon PostgreSQL. The `LUME_SIGNING_SECRET` secret lives in Vercel Environment Variables and encrypts AI secrets/credentials.
4. Public page links default to the `edit` level so shared links open the live Yjs collaborative editor; view-only links remain read-only when explicitly selected.
5. AI is optional: `LUME_AI_PROVIDER=none` by default; the user configures their own API in Settings -> AI (optional) in the workspace. Audio transcription for meeting notes is configured separately in Settings -> AI -> Audio transcription (or `LUME_TRANSCRIPTION_*`) and does not require text AI credentials. See `docs/AI.md` and `docs/AI_PROMPTS.md` for the architecture, flows, providers, security and prompt reference.
6. AI provider calls support OpenAI-compatible base URL normalization: a base URL without `/chat/completions` has that path appended, while full `/chat/completions` URLs are used as-is. For OpenCode endpoints on `opencode.ai`, requests send an `x-opencode-session` header and, when the configured `/inference/openai` gateway fails, the API retries against the Go subscriber endpoint `/inference/go/openai` before reporting the provider error. Audio transcription is configured by each workspace in Settings -> AI -> Audio transcription with an OpenAI-compatible Whisper endpoint/key/model; no server operator credentials are required.
7. Database record templates snapshot a record's properties and nested page blocks; applying one clones the blocks with `{{today}}`, `{{date}}`, `{{now}}`, `{{time}}` and `{{title}}` substitution, the single default template per data source is preselected/applied to new records and inline rows, and duplicating a record copies its page content. The default flag lives in `records.is_default_template` (migration `0015_database_templates.sql`).
8. Suggesting mode lets editors propose text, formatting, block type, block setting, new block, deletion, move and duplication changes for review: proposals use `/api/pages/:pageId/suggestions` (`action` `update`, `create`, `delete` or `move`) and `/api/suggestions/:id/accept|reject`; accepted create/delete/move actions use block fractional ordering and subtree archiving, the editor opens a `Suggest block` dialog, Delete/Move/Duplicate become suggestions, and the Suggestions panel shows before/after or structural previews and statuses. Multi-block selection merge/delete, synced-block changes and AI multi-block insert remain direct-edit actions and ask the user to turn off Suggesting first.
9. Comment attachments use the workspace upload endpoint (`POST /api/workspaces/:wid/files`) and `comment_attachments` records; the Comments dialog attaches up to three files to comments and replies and lists signed download links returned by `GET /api/pages/:pageId/comments`.
10. Inline page mentions store `mention: { type: "page", id }` rich-text spans: typing `@` in a text block opens a workspace page picker, the editor/public renderers show clickable mention pills, Markdown/HTML exports link to `/app/page/:id`, and page-link rebuilds create backlinks.
11. Database property access rules use `/api/data-sources/:dataSourceId/access-rules` (GET/POST/DELETE) backed by `page_access_rules`; the database toolbar exposes an `Access rules` modal for `people`/`created_by` properties with levels View, Comment, Edit and Full access, and record pages grant the configured level to matching users. Record dependencies use `/api/records/:recordId/dependencies` (GET/POST/DELETE) backed by `record_dependencies`; RecordPeek shows Blocked by and Blocking lists with navigation, add picker, removal and cycle validation, and the dependency payload includes `dataSourceId` and `pageId`.
12. Sidebar customization uses `/api/workspaces/:wid/sidebar` (GET/PUT) persisted per user and workspace in `user_workspace_preferences.sidebar` (migration `0016_sidebar_preferences.sql`, RLS-isolated). `Customize sidebar` opens an edit mode to reorder/hide apps and links, pin page shortcuts, and add/rename/reorder/hide/delete custom sections with pages; preferences are normalized in `@lume/core` and page references are validated against the workspace.
13. Uploads up to 20 MiB use `POST /api/workspaces/:wid/files`. Larger files use the multipart session API (`POST /api/workspaces/:wid/uploads`, `PUT /api/uploads/:sessionId/parts/:partNumber`, `POST /api/uploads/:sessionId/complete`): the browser hashes chunks with the incremental `Sha256` from `@lume/core`, uploads 5 MiB parts with CSRF, and shows an accessible progress bar (phase, percentage, bytes and part count) in media/file blocks and comment/reply attachments. Plans exceeding the plan limit or missing parts fail validation; quarantined results surface a clear error.
14. Files database properties store `{name, fileId?, url?}` items validated by core and rendered as file pills in full/inline tables and RecordPeek; their modal supports uploading workspace files (multipart-capable) and adding HTTP(S) links. Place properties store `{lat, lng, name?}` validated by core and edited through a modal with coordinate validation and an OpenStreetMap preview. Core `computeDataSourceRecords` preserves both value shapes instead of normalizing them to null.
15. Code and equation blocks keep `content.code`/`content.expression` synchronized with `richText`; equations render with KaTeX (client bundle, fonts served by the app) in the editor, public pages and AI Markdown. Code blocks have a language picker and copy action. Bookmark/embed/link preview blocks render link cards with provider-aware iframes (YouTube, Vimeo, Figma, Google Docs/Drive, Loom, Spotify, CodePen); media blocks render file cards, audio/video players, PDF preview toggles and captions. Public pages re-sign stored workspace file URLs (`/api/files/:id/content`), and CSP allows HTTPS media/frames plus KaTeX inline styles/fonts.
16. Button block `add_record` actions expose type-aware property editors in the configuration panel: date fields combine the custom calendar picker with a one-click `Today` (`{{today}}`) token, select/status/checkbox/multi-select use the Lume friendly controls, record titles offer variable chips (`{{today}}`, `{{page.title}}`, `{{user.name}}`), and changing the database clears stale property edits. The existing template engine resolves date/variable tokens when creating records.
17. Editor list items support Tab/Shift+Tab indentation (persisted with parent/position moves and Suggesting-mode proposals) and heading 4 Markdown shortcuts. Public pages group consecutive list items into semantic `<ul>`/`<ol>` lists with nested indentation, and public view/collaborative numbering resets per sibling list after non-list blocks.

18. Columns, synced blocks and tabs render on public pages and in the public collaborative editor: `ColumnListBlock` manages columns (count, `Add column`, per-column removal with confirmation, responsive stacking), `TabGroupBlock` manages tabs (accessible keyboard tablist, add/remove/rename, confirmation, label cleanup), synced sources/copies are labeled and stay in sync through `Sync as copy`/`Unsync`, and `PublicTabs` plus recursive public rendering support nested columns, tabs, lists and to-dos without authoring placeholders.

19. Presence and collaboration polish: editors and the public collaborative editor show labeled peer cursor tags on the block each collaborator is focused on (cleared on blur and re-sent after reconnect). Comments update live over page WebSocket events with an HTTP polling fallback, support toggling reactions, inline editing of own comments, in-app delete confirmation, and clickable block anchors that scroll and flash the source block. Version history auto-refreshes, previews the saved snapshot through `GET /api/pages/:pageId/versions/:versionId`, and shows title/block diffs with human block type labels.

20. Richer Notion block parity found in the expanded exploration: toggle blocks are real collapsible containers (Enter creates a child inside, nested toggles indent correctly, public and collaborative pages expand/collapse children with accessible buttons, HTML export renders `<details>`). Inline rich text mentions support dynamic dates (`Today`, `Tomorrow`, `Yesterday` or a custom `DateField` date) and workspace people in addition to pages, in the editor, public pages, collaborative editor and HTML export. Simple tables render semantic header rows/columns, support persisted resizable column widths (drag or keyboard, double-click reset), column reordering controls and read-only public/collaborative rendering.

21. Calendar parity and record deep links: event buttons open an `Event details` dialog (formatted date/time range, location, description, linked page) with `Edit event` using the custom `DateTimeField` controls and `PATCH /api/calendar/events/:id`, in-app delete confirmation, optional location on creation, and database date entries deep-link to `/app/db/:databaseId?record=:recordId` which synchronizes with `RecordPeek`.

22. Page content copy and AI translation: `More page actions` exposes `Copy page contents` (Markdown export copied to clipboard) and `Translate page` (target-language `SelectMenu`, AI page-edit preview with explicit `Replace page`), with the actions menu capped to the viewport. See `DEF-IMPL-080` and E2E `page-actions-parity.spec.ts`.

23. Page updates and metrics: migration `0017_page_insights.sql` adds view tracking and sharing preferences. `More page actions` -> `Updates and metrics` shows page updates, total and 28-day views, viewers, a per-user viewing-history sharing switch, and created/last-edited metadata. See `DEF-IMPL-081` and E2E `page-insights.spec.ts`.

24. Wiki mode: standalone pages with full access can be turned into a wiki from `More page actions` -> `Turn into wiki`, exposing `Home`, `All pages` and `Pages I own` views with Owner, Verification, Created and Last edited metadata; `Undo wiki` keeps all pages. See `DEF-IMPL-082` and E2E `wiki-mode.spec.ts`.

25. Workspace Library: sidebar `Library` opens `/app/library` with `All`, `Recents`, `Favorites`, `Teamspaces`, `Shared` and `Private` sections, search, sorting, per-page favorites, and bulk favorite/trash actions with confirmation. See `DEF-IMPL-083` and E2E `library.spec.ts`.

26. Agent routines: migration `0018_agent_routines.sql` adds scheduled routines and run history. `/app/routines` (linked from Library) lets members create time-based routines (daily, weekdays, weekly, monthly in UTC), pick Personal AI or a custom agent, run now, review run history, edit, pause and delete; the worker tick executes due routines. See `DEF-IMPL-084` and E2E `routines.spec.ts`.

27. Task databases and My tasks: migration `0019_task_databases.sql` adds `databases.task_config`. Databases can be converted from their `Task database` settings modal by mapping Status, Assignee and Due properties; assigned records aggregate in `/app/tasks` (linked from Library) with summary cards, filters, inline status updates, due badges and instant undo of task mode. See `DEF-IMPL-085` and E2E `my-tasks.spec.ts`.

28. Teamspace actions and Help center: Teamspaces settings now support Duplicate (copies privacy, description and default level without pages or members) and Leave (with ownership handoff, default teamspace protection and confirmation). The sidebar `Help and resources` menu opens the in-app `/app/help` Help Center with shortcuts, guides, what's new and GitHub documentation/issues links. See `DEF-IMPL-086` and E2E `teamspaces-help.spec.ts`.

29. Sprints: migration `0020_sprints.sql` adds `databases.sprint_config`. Task databases can enable sprints from their `Sprints` settings modal (duration 1-8 weeks, start weekday, incomplete-task handling). `/app/sprints` shows all sprint boards and a Current/Next/Backlog planning board with per-task sprint assignment, rollover on `Complete current sprint`, and safe disable. See `DEF-IMPL-087` and E2E `sprints.spec.ts`.

30. Home and Meetings: `/app/home` (`HomePage.tsx`) greets the user, offers `New page`, `Search` and `Ask Lume AI` actions, quick links and widgets for My tasks, upcoming events (calendar plus database dates), recent pages, meeting notes and agent routines. `/app/meetings` (`MeetingsPage.tsx`) shows upcoming meetings, the `Lume Notetaker` transcription status with a Settings -> AI link, and meeting history. `AiPage` supports `?tab=` deep links and the sidebar exposes `Home` and `Meetings`. See `DEF-IMPL-088` and E2E `home-meetings.spec.ts`. Automatic meeting-bot capture and audio transcription require external recording/transcription providers and credentials, which are optional workspace settings.

31. Skills and Library sections: `GET /api/workspaces/:wid/ai/skills` returns owner metadata and allows creators or workspace admins to edit/delete skills. `/app/skills` (`SkillsPage.tsx`) and the reusable `SkillsManager.tsx` provide search, create/edit, run with output, and confirmed delete; the AI Skills tab uses the same manager. Library adds `Meeting notes` and `Skills` tabs alongside the page sections. AI Chat supports attaching a page as context (`pageId`) and toggling `Search connected apps` (`useConnectors`). See `DEF-IMPL-089`, E2E `skills.spec.ts` and `chat-context.spec.ts`. External provider features (automatic Notetaker capture, multimodal chat/browser, Figma public approval) and billing/Marketplace remain out of scope or blocked as documented.

32. Chat sessions and Library Routines: `PATCH /api/ai/sessions/:sessionId` renames an owner's conversation; the Chat tab supports searching, renaming and confirmed deletion of conversations (clearing the active chat when deleted). Library includes a `Routines` tab listing/searching enabled or paused routines with schedule, next run and links to Agent routines, alongside `Meeting notes` and `Skills`. See `DEF-IMPL-090`, `ai-sessions.test.ts`, and E2E `chat-context.spec.ts` / `routines.spec.ts`.

33. Access requests: private pages show a `This page is private` card with `Request access` and an optional message (`POST /api/pages/:pageId/access-requests`), respecting the workspace `allowPageAccessRequests` setting. Workspace owners/admins review pending and resolved requests in Settings -> `Access requests`, choose Can view / Can comment / Can edit and approve (adds page ACL + notification) or reject with confirmation. See `DEF-IMPL-091`, `access-requests.test.ts` and E2E `access-requests.spec.ts`.

34. Public pages and sites: Settings -> `Public pages` (`PublicPagesPanel.tsx`) publishes a page as a site at `/p/<slug>` (auto-suggested slug, page becomes public with view access), edits the address, unpublishes/republishes and removes the site while preserving the page public link; it also lists public page links with copy/open actions. APIs: `GET/POST /api/workspaces/:wid/sites`, `PATCH/DELETE /api/sites/:siteId` with owner/admin permissions and uniqueness checks. Custom domains and shared AI chats are not implemented; see `DEF-IMPL-092` and E2E `sites.spec.ts`.

35. User preferences: migration `0021_user_preferences.sql` adds `users.week_starts_on` and `users.startup_page`. Settings -> Profile lets each user choose Sunday/Monday week starts and whether `/app` opens the last visited page or Home; calendars and date pickers follow the week start. Workspace settings include `showPublicBadge` to show or hide the `Published with Lume` badge/footer on public pages. See `DEF-IMPL-093`, `user-preferences.test.ts`, and E2E `preferences.spec.ts`.

36. Direct `/app` entry: `vercel.json` rewrites bare `/app` (in addition to `/app/(.*)`) to `/index.html` so reloading or opening `/app` directly works; the startup preference redirects to Home or the last visited page client-side. See `DEF-IMPL-094`.

37. Workspace General settings: `defaultPageId` selects the page opened by `/app` when there is no saved route, `collectPageViews` disables page view recording and zeroes the insights metrics while off, and `DELETE /api/workspaces/:wid/leave` lets members leave (blocking the last owner). Settings -> Workspace exposes the default page selector, metrics checkbox and confirmed `Leave workspace` action. See `DEF-IMPL-095`, `workspace-settings.test.ts` and E2E `workspace-general.spec.ts`. Email digests/announcements and connected notification apps remain external.

38. In-app notifications and people directory: migration `0022_notification_preferences.sql` adds `users.notification_preferences`; Settings -> `Notifications` toggles comment/mention, sharing/access, reminders/automations and invitation notifications, enforced when notifications are created. Workspace flags `showPeopleDirectory`, `showPeopleRecentActivity` and `showPeopleHoverCards` control `/app/people` (`PeoplePage.tsx`) and `PersonHoverCard` profiles on member names and comment authors. See `DEF-IMPL-096`, `notifications-people.test.ts` and E2E `notifications-people.spec.ts`. Email/connected-app notifications remain external.

39. Chat suggestions/copy, public forms and domain auto-join: empty chat shows quick prompt suggestions and assistant answers offer `Copy message`. Settings -> Public pages lists workspace forms (`GET /api/workspaces/:wid/forms`) with response counts and `PATCH /api/forms/:viewId` public toggle. Workspace `allowedEmailDomains` accepts normalized domain lists; users registering or signing in with a matching email automatically join that workspace as members (default teams + audit). See `DEF-IMPL-097`, `forms-domains.test.ts`, and E2E `forms-domains.spec.ts`.

40. Shared AI chats: migration `0023_shared_ai_chats.sql` adds `ai_sessions.share_token` and `shared_at`. Chat sessions can be shared read-only via `/share/chat/:token` (`PublicChatPage.tsx`); `POST/DELETE /api/ai/sessions/:sessionId/share`, `GET /api/workspaces/:wid/ai/shared-chats` and `GET /api/public/chats/:token` manage sharing and public transcript access; Public pages settings lists shared chats with Open/Copy/Stop sharing. `vercel.json` rewrites `/share/(.*)` to the app shell. See `DEF-IMPL-098`, `shared-chats.test.ts` and E2E `chat-context.spec.ts`.

41. Workspace custom emojis: migration `0024_workspace_emojis.sql` adds `workspace_emojis`. Settings -> `Emoji` lists, uploads, renames and deletes custom emoji images; workspace flag `restrictCustomEmojiCreation` limits creation to owners/admins while creators can still edit/delete their own emojis. `IconPicker` exposes a `Workspace` tab with searchable emoji cells usable as page icons. See `DEF-IMPL-099`, `emojis.test.ts` and E2E `emojis.spec.ts`.

42. Settings icons, grouped navigation and deep links: `SettingsPage.tsx` groups its 13 sections under `Account`, `Workspace`, `Features` and `About`, each with an SVG icon, and adds `Search settings` (keyword filter, Enter selects the first match, clear and Esc reset, empty state). Routing syncs the active tab with `/app/settings?tab=...` so workspace/user menu shortcuts (`Workspace settings`, `Invite members`, `Preferences`, `Notifications`, `Settings`), command search entries and OAuth returns open the requested section. `Shell.tsx` strips only `oauth`/`provider` query parameters (preserving `tab`), and icon headings/tabs were added across Settings panels, search commands, AI, Library, My Tasks, Admin and Developers tabs. See `DEF-IMPL-100` and E2E `settings-icons.spec.ts`.

43. Custom emoji UX fixes: Settings -> Emoji `Add emoji` actions are real buttons that open the file chooser (keyboard/click), Enter submits the New/Rename emoji dialogs, the list updates immediately from create/rename/delete responses, and files are accepted by extension fallback when MIME is missing. `IconPicker` shows workspace custom emojis in both `Workspace` and `Emojis` tabs (including search). See `DEF-IMPL-101` and E2E `emojis.spec.ts`.

44. Interface preferences: migration `0025_user_interface_preferences.sql` adds `users.enter_for_new_line`, `users.date_format` and `users.auto_timezone`. Settings -> Profile `Preferences` configures Theme (`Light`, `Dark`, `High contrast`, `Use system setting` via `theme.ts`), `Press Enter to add a new line` for AI/comment composers, `Date format for @date mentions` (`relative`, `mdy`, `dmy`, `ymd`, applied in editor/public/public-collab rendering through core `dateMentionInfo`) and `Detect timezone automatically` (device timezone applied on startup when enabled). `GET /api/auth/me` and `PATCH /api/users/me` expose/validate the new fields. See `DEF-IMPL-102`, `user-preferences.test.ts` and E2E `interface-preferences.spec.ts`.

45. Page notification modes and lazy brand icons: migration `0026_page_follow_modes.sql` adds `follows.mode` (`all`/`mentions`). `GET /api/pages/:pageId` returns `followMode`; `POST /api/pages/:pageId/follow` accepts `{ mode }` and `DELETE` turns notifications off. Comment notifications notify the page creator, reply parent author, mentions and followers filtered by mode. `More page actions` exposes `Page notifications`: `All comments`, `Replies and mentions`, `Off`. `IconPicker` opens on local Lume icons and loads remote brand icons/catalog only when All or a brand category is chosen. See `DEF-IMPL-103`, `page-follow.test.ts` and E2E `page-notifications.spec.ts`.

46. Image blocks in clean reading mode: `EditorPage.tsx` `MediaBlock` hides size/crop/alignment controls, caption input, Change and resize handles until the image is clicked/focused, showing only the aligned static caption at rest; outside click or Escape closes the tools while keyboard focus still reveals them. See `DEF-IMPL-104`, E2E `editor-extended.spec.ts`/`image-alignment.spec.ts` and audit `03g`/`03g2`.

47. Page AI actions: `More page actions` includes a `Use with AI` group with `Use as AI skill` (editable modal creating a workspace skill), `Use as agent instructions` (choose an existing agent or create a new one, prefilled from page Markdown), and `Use as meeting AI instructions` (stores validated `meetingInstructions` in workspace settings and includes them in meeting-note generation prompts). See `DEF-IMPL-105`, `ai-config.test.ts` and E2E `page-ai-actions.spec.ts`.

48. Page appearance and layout options: `More page actions > Appearance and layout` adds `Table of contents` (page outline rail), `Page discussions` and `Inline comments` (`Default` shows preview cards beside commented blocks; `Minimal` shows icon/count indicators). Page-level discussions render at the top of the editor with a styled composer; disabling page discussions hides them and makes the server reject new page-level comments with 403 while inline comments remain available. `layout.outline`, `layout.pageDiscussions` and `layout.inlineComments` are validated on create/update and enforced by the comments API. Textareas use `appearance: none`, no native resize grip and custom scrollbars; `docs/DESIGN_RULES.md` rule 6 requires all form controls to be styled and forbids browser defaults. See `DEF-IMPL-106`, `page-layout.test.ts` and E2E `page-layout-options.spec.ts`.

49. Database merge with CSV: full-page databases expose `More database actions > Merge with CSV`. `POST /api/data-sources/:dataSourceId/merge-csv` parses CSV, maps columns to existing properties or creates new Text/Number/Checkbox/Date/URL/Email/Phone properties (added to views/forms), validates all rows before inserting, appends records without updating existing rows, enforces edit content access (full access to create properties) and respects database locks. The styled modal provides file upload, per-column `SelectMenu` mapping, skip column and validation warnings. See `DEF-IMPL-107`, `database-merge-csv.test.ts` and E2E `database-merge-csv.spec.ts`.

## Environment variables

Injected by the Neon integration:

- `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `PG*`, `POSTGRES_*`, `NEON_*`

Configured in the project (Production, Preview and Development):

- `LUME_SIGNING_SECRET` (AES-256-GCM for AI keys and integrations)
- `LUME_PUBLIC_URL=https://lume-workspace.vercel.app`
- `LUME_WEB_ORIGIN=https://lume-workspace.vercel.app`
- `LUME_DATA_DIR=/tmp/lume`
- `LUME_AI_PROVIDER=none`
- `LUME_TRANSCRIPTION_PROVIDER=none` (or `openai` with `LUME_TRANSCRIPTION_API_KEY` / `LUME_TRANSCRIPTION_BASE_URL` / `LUME_TRANSCRIPTION_MODEL`; also configurable per workspace)
- `CRON_SECRET` (optional bearer token accepted by `/api/cron/tick`; Vercel's `x-vercel-cron` header is also accepted)
- `LUME_STORAGE_DRIVER=db` by default in the Vercel Function; set `s3` plus `LUME_S3_*` to use external object storage

### Invitation email delivery

By default (`LUME_MAIL_PROVIDER=none`), invitations are created and the UI shows a copyable link without sending email. To deliver invitation and password reset emails, configure one provider in Vercel Production and redeploy:

- **Resend (recommended on Vercel):** `LUME_MAIL_PROVIDER=resend`, `LUME_RESEND_API_KEY=re_...`, and optionally `LUME_MAIL_FROM`. Without a verified domain, Resend uses `Lume Workspace <onboarding@resend.dev>` and can deliver only to the Resend account owner's email address; the invite UI shows a clear testing-mode message and keeps the manual invite link available. To email arbitrary external recipients, verify a sender domain in the Resend dashboard and set `LUME_MAIL_FROM="Lume Workspace <noreply@your-domain.com>"`. Transactional sending does not receive replies; inbound mail is handled separately by Lume Mail (IMAP or Gmail).
- **SMTP:** `LUME_MAIL_PROVIDER=smtp`, `LUME_SMTP_HOST`, `LUME_SMTP_PORT` (default 587), `LUME_SMTP_SECURE` (0 or 1), `LUME_SMTP_USER`, `LUME_SMTP_PASS`, `LUME_MAIL_FROM`.

Invitations still get created if delivery fails; the API returns `email.sent=false` with the provider error and the UI shows the link for manual sharing.

## Connections (Settings -> Connections)

- Workspace owners/admins manage **App integrations**, **AI search connectors** and **MCP connections** in Settings -> Connections. App integrations are the account connections; AI search connectors show which connected apps Lume AI can search in Chat and Connected search.
- Every app integration connects through OAuth 2.0 as an app: users click **Connect <Provider>**, sign in on the provider page and approve access. No user ever creates or pastes a personal access token.
- Supported providers and server app credentials:
  - GitHub: `LUME_GITHUB_CLIENT_ID`, `LUME_GITHUB_CLIENT_SECRET` (optional `LUME_GITHUB_WEBHOOK_SECRET` for inbound webhooks). OAuth scopes: `read:user`, `user:email`, `repo`.
  - Google Drive (and Gmail/Calendar): `LUME_GOOGLE_CLIENT_ID`, `LUME_GOOGLE_CLIENT_SECRET`. Users authorize from Connections or from Mail/Calendar; the same Google account connection enables Drive picker and AI search.
  - Figma: `LUME_FIGMA_CLIENT_ID`, `LUME_FIGMA_CLIENT_SECRET`. OAuth scopes: `current_user:read`, `file_content:read`, `file_metadata:read`.
  - Zendesk: `LUME_ZENDESK_CLIENT_ID`, `LUME_ZENDESK_CLIENT_SECRET`. The user enters their Zendesk subdomain once, then signs in and approves read-only access (`read` scope).
- OAuth tokens are stored encrypted at rest with `LUME_SIGNING_SECRET` in `oauth_connections` (migration `0014_oauth_app_connections.sql` adds providers, metadata and Figma/Zendesk support). Tokens are refreshed automatically and are never returned to the browser. Per-user connections are shared within the workspace for integration actions and connector pickers.
- Integration connections store only non-secret defaults (repository, file key, folder or Zendesk subdomain). The **Configure** action edits those defaults.
- AI search connectors (Google Drive, GitHub, Gmail, Google Calendar, Figma, Zendesk) use the same workspace OAuth account connections. Connecting an app automatically enables its AI source; existing OAuth connections are backfilled automatically, and disconnecting the app pauses its sources. Users can disconnect an AI source independently without disconnecting the app. Questions that mention a specific connected app are routed to that app's sources only: Google Drive lists up to 10 recent files (or keyword matches) with shared-drive support and extracts document content when full content access is on, GitHub matches accessible repositories by query terms or explicit links and loads repository metadata and README excerpts, Zendesk searches tickets and reads ticket comments, Figma reads shared file links, text layers and frame names, and Gmail/Calendar return matching messages (full bodies when allowed) and events. Up to 16 sources are passed to the configured model per chat request. Each AI connector row in Settings -> Connections has a `Full content` / `Metadata only` switch (`config.readContent`): full content lets AI read Drive documents (Google Docs/Sheets/Slides exports, DOCX, XLSX, PPTX, PDF and text files), Gmail bodies, Figma text layers, GitHub READMEs and issue bodies, Zendesk ticket comments and calendar descriptions; metadata only keeps titles, types, dates, links and short metadata without downloading content.
- Connector property types (`Google Drive file`, `Figma file`, `GitHub pull request`, `Zendesk ticket`) store validated HTTP(S) links or selected external item references in records, with picker, sync and direct-link fallback using the connected OAuth accounts.
- Outbound MCP connections (`Settings -> Connections -> MCP connections`) can store an external Streamable HTTP MCP server URL plus an encrypted bearer token, connect to list tools, and run tools through `/api/workspaces/:wid/mcp/connections/:id/tools/:toolName/call`. Migration `0013_mcp_connections.sql` creates the table.

## OAuth apps for integrations (GitHub, Figma, Zendesk)

Register the Lume app once per provider; each user then connects with one click.

- **GitHub:** GitHub Settings -> Developer settings -> OAuth Apps -> New OAuth App. Set Homepage URL to `https://lume-workspace.vercel.app` and Authorization callback URL to `https://lume-workspace.vercel.app/api/oauth/github/callback`. Copy Client ID and generate one Client Secret; store them as `LUME_GITHUB_CLIENT_ID` / `LUME_GITHUB_CLIENT_SECRET` in Vercel Production.
- **Figma:** Figma Developers -> My Apps -> Create a new app. Add redirect URL `https://lume-workspace.vercel.app/api/oauth/figma/callback`, select `current_user:read`, `file_content:read` and `file_metadata:read`, then publish. Private apps only work for the owning team; public access requires Figma app review. Store Client ID/Secret as `LUME_FIGMA_CLIENT_ID` / `LUME_FIGMA_CLIENT_SECRET`.
- **Zendesk:** Zendesk Admin Center -> Apps and integrations -> APIs -> OAuth clients -> Add OAuth client (Confidential). Add redirect URL `https://lume-workspace.vercel.app/api/oauth/zendesk/callback`, allow the `read` scope, save once and copy the secret. Store `LUME_ZENDESK_CLIENT_ID` / `LUME_ZENDESK_CLIENT_SECRET`. A local OAuth client is scoped to that Zendesk account; connecting multiple unrelated Zendesk accounts requires a Zendesk global OAuth client. Current Lume production configuration uses the Zendesk account `none-86166.zendesk.com` with confidential OAuth client `Lume Workspace` (identifier `lume_workspace`) and the redirect URL above; both env vars are stored in Vercel Production and the OAuth flow, automatic AI connector and ticket search action were validated end-to-end in production.

## Google OAuth (Gmail, Calendar and Drive)

- Create a **Web application** OAuth client in Google Cloud Console and enable the Gmail API, Google Calendar API and Google Drive API.
- Add the authorized redirect URI `https://lume-workspace.vercel.app/api/oauth/google/callback` (or `<LUME_WEB_ORIGIN>/api/oauth/google/callback`).
- Set `LUME_GOOGLE_CLIENT_ID` and `LUME_GOOGLE_CLIENT_SECRET` in Vercel Production. Tokens are encrypted at rest with `LUME_SIGNING_SECRET` in the `oauth_connections` table (migration `0007_oauth_connections.sql`).
- Users connect from **Lume Mail** or **Calendar**; the consent screen requests Gmail, Calendar and read-only Drive access. Once connected, Lume Mail can sync the Gmail inbox and send messages as the user, and Calendar can import primary Google Calendar events. The read-only Drive scope is included in the consent for Google Workspace access.
- The app may remain published as unverified while no custom domain is available; add the accounts that need access as Test users on the OAuth consent screen. Google verification requires a domain and is outside the current scope.
- Users connect Google from **Lume Mail**, **Calendar**, or **Settings -> Connections -> Google Drive**; all three reuse the same per-user Google OAuth connection.

## Serverless parity

All product features work on Vercel without a separate persistent worker:

- **Real-time collaboration:** workspace and public-link editing use HTTP Yjs polling (`/api/pages/:id/yjs`, `/api/public/pages/:slug/yjs` and `/yjs/update`) so multiplayer works in serverless Functions; on a persistent host WebSockets are used automatically for lower latency.
- **Background jobs, webhooks, reminders and automations:** authenticated clients call `POST /api/system/tick` as a heartbeat (every 30 seconds while the app is open). Vercel Cron also calls `GET /api/cron/tick` daily. Ticks are serialized with a PostgreSQL advisory lock and process outbox events, webhook deliveries/retries/DLQ, due reminders (including recurring ones), queued jobs, expired uploads, retention policies and daily scheduled automations.
- **Uploads:** the Vercel Function uses PostgreSQL object storage (`storage_objects`, migration `0006_storage_objects.sql`) by default, so uploaded files persist across instances and cold starts. External S3/MinIO remains available with `LUME_STORAGE_DRIVER=s3`.
- **Connectors and integrations:** external integration endpoints remain available for server-configured credentials, and webhook/inbound endpoints are served by the same Function.
- **Lume Mail:** Gmail connects with Google OAuth; any other mailbox connects with real IMAP and SMTP servers. Passwords are stored encrypted with `LUME_SIGNING_SECRET` and never returned by the API. Users can disconnect Gmail or IMAP accounts individually from Lume Mail or Settings.

## Deploy and verification

```bash
pnpm dlx vercel@latest --prod --yes
curl -sS https://lume-workspace.vercel.app/readyz
```

- Apply migrations on Neon (once per schema change):

```bash
set -a && . ./.env.local && set +a
DATABASE_URL="$DATABASE_URL_UNPOOLED" pnpm --filter @lume/server exec tsx src/db/migrate-cli.ts
```

`.env.local` is obtained with `pnpm dlx vercel@latest env pull` and is in `.gitignore`.
