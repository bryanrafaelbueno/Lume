<p align="center">
  <img src="./assets/LumeLogo.png" alt="Lume Logo" width="640"/>
</p>

<p align="center">
  <b>Your open source collaborative web workspace</b><br/>
  An open source alternative to Notion for organizing pages, projects, tasks, documents and teams. Your data stays under your control.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-Released-green"/>
  <img src="https://img.shields.io/badge/license-MIT-green"/>
  <img src="https://img.shields.io/badge/web%20app-online-blue"/>
</p>

## What is Lume?

**Lume** is a web workspace built to be an open source alternative to Notion. It brings together in one place:

- **Pages and documents** with a simple visual editor for headings, lists, tasks, tables, images and code.
- **Databases and views** with table, kanban board, calendar, list, gallery, timeline, chart, map, dashboard and form views, inline tables inside pages, formulas, relations, rollups, saved filters, sorts, grouping, calculations and per-view visible properties.
- **Projects and tasks** with due dates, assignees, custom properties and progress tracking.
- **Real-time collaboration** with other people, comments, mentions, presence, CRDT sync with Yjs, offline editing and live collaborative editing on public links.
- **Integrated email (Lume Mail)** to read, write, organize folders and search messages inside the workspace.
- **Optional AI** to help with writing and research, using the API you configure yourself (OpenAI, Anthropic or Ollama).
- **Access from anywhere** in your browser as an installable PWA, with light, dark and high contrast themes.

Lume is an independent project, not affiliated with Notion. It is released under the **MIT** license.

## Screenshots

| Page editor                                        | Databases                                         | Theme and components                                  |
| -------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------- |
| ![Page editor](./docs/screenshots/editor-dark.png) | ![Database](./docs/screenshots/database-dark.png) | ![Styleguide](./docs/screenshots/styleguide-dark.png) |

See more images in [`docs/screenshots/index.html`](./docs/screenshots/index.html).

## Getting started

### Use it in your browser

Open **https://lume-workspace.vercel.app** and create your account.

> The production site runs the serverless API on Vercel itself with persistent Neon PostgreSQL (see [`docs/VERCEL.md`](./docs/VERCEL.md)). To run it on your own computer or server, use one of the options below.

### Run on your computer with Docker

If you have Docker installed, just copy and paste:

```bash
git clone https://github.com/bryanrafaelbueno/Lume
cd Lume
cp .env.example .env
docker compose up --build
```

Then open **http://localhost:8080**, click **Create account** and start using it.

### Run locally for development

```bash
git clone https://github.com/bryanrafaelbueno/Lume
cd Lume
pnpm install --allow-build=esbuild
pnpm db:migrate
pnpm db:seed
pnpm dev       # API at http://localhost:8787
pnpm dev:web   # web app at http://localhost:5173
```

The `pnpm db:seed` command prints the generated user and password in the terminal so you can sign in. You can also create your own account on the sign-up screen.

## What you can do in Lume

### Everyday use

- Create pages, subpages and inline databases for notes, documentation, tables with formulas, study and planning.
- Reorder blocks reliably with drag and drop (before/after drop indicators), create side-by-side column layouts, switchable tabs and synced block copies, configure interactive buttons, and mention workspace members in comments.
- Use **Sync as copy** for blocks that update together, **Duplicate block** for independent static copies, and **Unsync** on a synced copy to turn it into a regular editable block.
- Nest pages inside pages to any depth: click **+** on a sidebar page to create a subpage, drag a page onto another page to move it inside, and drag it onto the **Private** header to move it back to the top level.
- Add wide page covers from the built-in Unsplash collection (with live Unsplash search when `LUME_UNSPLASH_ACCESS_KEY` is configured), upload your own image, or paste an HTTPS link; change or remove covers from the page or from More actions.
- Hover a block to add a new block below from the plus button, or use the slash menu with real icons for every block.
- Select text to open a formatting toolbar with block types, text colors, bold, italic, underline, strikethrough, code, links, comments and AI skills (Improve writing, Proofread, Explain, Reformat) plus an inline **Edit with AI** prompt. AI editing stays inline on the page: select text and edit without opening another screen.
- Use the slash menu with icons for every block type: headings 1 to 4, lists, to-do, toggle, callout, quote, divider, code, equation, columns, tabs, synced blocks, simple tables, PDF, image, video, audio, file, embed, bookmark, link preview, subpage, database, all 10 database views, table of contents, breadcrumb, buttons and AI.
- Build interactive dashboards with database row buttons (increment, decrement, reset, set value, toggle checkbox), progress-bar formula properties and page buttons that add records to a database.
- Use **More actions → Edit with AI** on a page to open a right-side chat panel; AI answers can replace or extend the entire page from Markdown, including headings, topics, lists and formatted text.
- Insert images by link or upload; once added they render cleanly inside the page with a hover Change control instead of showing the URL field.
- Save database records as reusable record templates, manage or delete templates from the database toolbar, and pick them when creating new records.
- Reorder database properties by drag and drop or up/down controls, with the new order saved to views.
- Customize database views with saved filters, sorts, hidden properties, column calculations and rename or delete views.
- Build multi-action automations with daily schedules, notifications, comments, webhooks, AI actions and record creation.
- Build task lists with checkboxes, due dates and assignees.
- Organize projects in tables, kanban boards, calendars, timelines, charts, maps, dashboards and forms.
- Create forms to collect responses from other people.
- Search across the whole workspace quickly with `Ctrl + K`.
- Use dark, light or high contrast themes.
- Pick icons for pages, databases and workspaces from the built-in library and the SVGL + theSVG brand catalog (like Delta.tools), with search, categories, colors, emojis and custom uploaded SVG, PNG or JPG icons.
- Pick where a page lives with the visibility selector: **Private**, **Workspace** or **Public**.
- Lume opens the last visited page when you return to a workspace.

### With other people

- Invite members, admins and guests to each workspace.
- Edit the same page at the same time and see who is present.
- Comment, reply, mention people and follow the version history.
- Share a page via public link with real-time Yjs multiplayer editing for anyone with the link.
- Keep editing even without internet; changes sync when the connection returns.

### Lume Mail, Calendar and Google account

- Connect Gmail with Google OAuth, or any IMAP/SMTP mailbox with your own server settings.
- Disconnect each Gmail or IMAP account at any time from the Lume Mail page.
- Read messages in the inbox, send email and save drafts.
- Search by subject, sender or content.
- Star, archive, delete and restore messages.
- Connect your Google account to sync the primary Google Calendar into Lume Calendar and use Gmail from Lume Mail.

### Optional AI

AI is off by default. If you want to use AI features, configure your own API key (OpenAI, Anthropic or Ollama) in **Settings - AI (optional)**. Usage is charged by the provider you choose, and the key is encrypted on the server. Audio transcription for meeting notes is configured separately in **Settings - AI - Audio transcription** using an OpenAI-compatible transcription provider (or `LUME_TRANSCRIPTION_*` on the server), so it works with any text AI provider.

## Frequently asked questions

**What is the license?**
Lume is open source under the MIT license. You can use, modify and self-host it.

**Where is my data stored?**
When you run Lume on your own computer or server, your data lives in your PostgreSQL database. You control backups, access and hosting.

**Do I need AI to use Lume?**
No. Lume works normally without AI. AI is an optional feature that uses the API you configure.

**Does it work on different screen sizes?**
Yes. Lume runs in any modern web browser as an installable PWA and adapts to different screen sizes with a responsive layout.

**Can I use it offline?**
Yes. The editor keeps a local queue and syncs changes when the connection returns.

**Is Lume a copy of Notion?**
No. It is an independent implementation, built from scratch, with its own visual identity (Lume Design System) and no affiliation with Notion.

**Can I host it on my own server?**
Yes. You can use Docker Compose or your own PostgreSQL. See [`docs/RUNBOOK.md`](./docs/RUNBOOK.md).

## For developers

The full technical guide is in [`docs/DEVELOPMENT.md`](./docs/DEVELOPMENT.md). It covers architecture, commands, tests, API, environment variables and deployment options.

Useful documentation:

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md): technical architecture overview
- [`api/openapi.yaml`](./api/openapi.yaml): public API
- [`docs/RUNBOOK.md`](./docs/RUNBOOK.md): operations and maintenance
- [`docs/CONFORMANCE_REPORT.md`](./docs/CONFORMANCE_REPORT.md): conformance and verification
- [`docs/VERCEL.md`](./docs/VERCEL.md): web deployment on Vercel

## License

MIT License.

---

<p align="center">
<a href="https://feitonobrasil.dev.br" aria-label="Feito no Brasil">
  <img src="https://selo.feitonobrasil.dev.br/pt-br/branco-colorido/1x.svg" alt="Feito no Brasil" width="250" height="120" loading="lazy" />
</a>
</p>
