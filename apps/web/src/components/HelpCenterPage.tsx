import { useEffect } from "react";
import { Link } from "../navigation";
import { Icon } from "./Icon";

const SHORTCUTS: Array<{ keys: string; action: string }> = [
  { keys: "Ctrl/Cmd + K", action: "Open workspace search and quick commands" },
  { keys: "Ctrl/Cmd + B", action: "Bold selected text" },
  { keys: "Ctrl/Cmd + I", action: "Italicize selected text" },
  { keys: "Ctrl/Cmd + U", action: "Underline selected text" },
  { keys: "Shift + Enter", action: "Insert a soft line break inside a block" },
  { keys: "Enter", action: "Create a new block or continue a list" },
  { keys: "Tab", action: "Indent a list item or move focus between controls" },
  { keys: "Shift + Tab", action: "Outdent a list item" },
  { keys: "Escape", action: "Close menus, pickers and dialogs" },
];

const EDITOR_MARKDOWN: Array<{ keys: string; action: string }> = [
  { keys: "# , ## , ### , ####", action: "Heading 1 to Heading 4" },
  { keys: "- or *", action: "Bulleted list" },
  { keys: "1.", action: "Numbered list" },
  { keys: "[]", action: "To-do checklist" },
  { keys: ">", action: "Quote block" },
  { keys: "---", action: "Divider" },
  { keys: "```", action: "Code block" },
  { keys: "/", action: "Open the block command menu (headings, media, tables, databases, tabs, AI and more)" },
  { keys: "@", action: "Mention a page, a person or a dynamic date" },
  { keys: "**text**, *text*, `code`, ~~text~~", action: "Inline bold, italic, code and strikethrough" },
];

export function HelpCenterPage() {
  useEffect(() => {
    const section =
      new URLSearchParams(window.location.search).get("section") ?? window.location.hash.replace(/^#/, "");
    if (!section) return;
    const target = document.getElementById(section);
    if (target) target.scrollIntoView({ block: "start" });
  }, []);

  return (
    <div className="page-container help-center">
      <div className="page-header">
        <div>
          <h1>Help center</h1>
          <p className="page-subtitle">Guides, shortcuts and resources to get the most out of Lume.</p>
        </div>
        <Link className="btn btn-sm" to="/app/library">
          <Icon name="library" size={14} /> Library
        </Link>
      </div>
      <nav className="panel help-nav" aria-label="Help topics">
        {[
          ["getting-started", "Getting started"],
          ["shortcuts", "Keyboard shortcuts"],
          ["collaboration", "Collaboration and sharing"],
          ["data", "Data and connections"],
          ["ai", "Lume AI"],
          ["whats-new", "What's new"],
          ["support", "Support and resources"],
        ].map(([id, label]) => (
          <a key={id} href={`/app/help?section=${id}`} className="help-nav-link">
            {label}
          </a>
        ))}
      </nav>

      <section id="getting-started" className="card stack help-section">
        <h2>
          <Icon name="rocket" size={18} /> Getting started
        </h2>
        <p>
          Create pages with <strong>+ New page</strong> in the sidebar, or start from a template in{" "}
          <Link to="/app/templates">Templates</Link>. Type <code>/</code> inside the editor to insert headings, lists,
          to-dos, toggles, tables, media, code, equations, columns, tabs, databases and AI blocks.
        </p>
        <ul>
          <li>
            <strong>Library</strong> lists every page and database in the workspace with sections, search, favorites and
            bulk actions.
          </li>
          <li>
            <strong>My tasks</strong> collects records assigned to you in databases converted with{" "}
            <strong>Task database</strong>.
          </li>
          <li>
            <strong>Wiki mode</strong> turns a standalone page into a knowledge base with Home, All pages and Pages I
            own views, owners and verification.
          </li>
          <li>
            <strong>Customize sidebar</strong> reorders or hides apps, sections and links and adds page shortcuts or
            custom sections.
          </li>
        </ul>
      </section>

      <section id="shortcuts" className="card stack help-section">
        <h2>
          <Icon name="command" size={18} /> Keyboard shortcuts
        </h2>
        <div className="help-shortcut-grid">
          {SHORTCUTS.map((shortcut) => (
            <div key={shortcut.keys} className="help-shortcut-row">
              <kbd>{shortcut.keys}</kbd>
              <span>{shortcut.action}</span>
            </div>
          ))}
        </div>
        <h3>Editor formatting and commands</h3>
        <p className="small muted">
          Start a new block with these characters and keep typing to convert it automatically.
        </p>
        <div className="help-shortcut-grid">
          {EDITOR_MARKDOWN.map((shortcut) => (
            <div key={shortcut.keys} className="help-shortcut-row">
              <kbd>{shortcut.keys}</kbd>
              <span>{shortcut.action}</span>
            </div>
          ))}
        </div>
      </section>

      <section id="collaboration" className="card stack help-section">
        <h2>
          <Icon name="users" size={18} /> Collaboration and sharing
        </h2>
        <ul>
          <li>
            Open <strong>Share</strong> on a page to invite people, create a public link or adjust general access.
          </li>
          <li>
            Use <strong>Comments</strong> to discuss blocks or selected text, attach files and reply in threads.
          </li>
          <li>
            Switch to <strong>Suggesting</strong> to propose text, formatting, block creation, deletion, moves and
            duplication for review.
          </li>
          <li>
            Review changes in <strong>History</strong> with saved versions, previews and diffs, or check who viewed a
            page in <strong>Updates and metrics</strong>.
          </li>
          <li>
            Mention people, pages or dynamic dates with <code>@</code> in any text block.
          </li>
        </ul>
      </section>

      <section id="data" className="card stack help-section">
        <h2>
          <Icon name="database" size={18} /> Data and connections
        </h2>
        <ul>
          <li>
            Connect apps with OAuth in <Link to="/app/settings?tab=connections">Settings, Connections</Link>. No
            personal access tokens are required.
          </li>
          <li>
            Import Markdown, HTML, CSV or JSON and export workspace content in{" "}
            <Link to="/app/settings?tab=importexport">Settings, Import and export</Link>.
          </li>
          <li>
            Automation rules and button blocks live in <Link to="/app/automations">Automations</Link>; scheduled
            instructions with run history live in <Link to="/app/routines">Agent routines</Link>.
          </li>
          <li>
            API tokens, webhooks and public API details are in <Link to="/app/developers">Developers</Link>; audit logs,
            SSO and retention are in <Link to="/app/admin">Admin &amp; Security</Link>.
          </li>
        </ul>
      </section>

      <section id="ai" className="card stack help-section">
        <h2>
          <Icon name="sparkles" size={18} /> Lume AI
        </h2>
        <p>
          Lume AI is optional. Configure your own provider and API key in{" "}
          <Link to="/app/settings?tab=ai">Settings, AI</Link>; without one, AI actions explain they are off and the rest
          of the workspace continues to work. Use the <Link to="/app/ai">Lume AI</Link> page for chat, writing,
          connected search, meeting notes, agents, skills and external agents, or pick <strong>Edit with AI</strong> on
          a page for rewrites and translations.
        </p>
      </section>

      <section id="whats-new" className="card stack help-section">
        <h2>
          <Icon name="sparkles" size={18} /> What&apos;s new
        </h2>
        <ul>
          <li>
            <strong>Task databases and My tasks</strong>: map Status, Assignee and Due properties and track everything
            assigned to you in one place.
          </li>
          <li>
            <strong>Agent routines</strong>: schedule recurring agent instructions with manual runs, output previews and
            run history.
          </li>
          <li>
            <strong>Library</strong>: browse all workspace pages by section, search, favorite and manage pages in bulk.
          </li>
          <li>
            <strong>Wiki mode</strong>: turn pages into wikis with Home, All pages and Pages I own views, owners and
            verification.
          </li>
          <li>
            <strong>Updates and metrics</strong>: page activity, viewing trends, viewer privacy and editor metadata.
          </li>
          <li>
            <strong>Page actions</strong>: copy page content as Markdown and translate pages with AI preview.
          </li>
        </ul>
      </section>

      <section id="support" className="card stack help-section">
        <h2>
          <Icon name="help" size={18} /> Support and resources
        </h2>
        <p>
          Lume is open source. Read setup, architecture, AI and deployment documentation in the repository, or report a
          bug and request features on GitHub.
        </p>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <a
            className="btn btn-sm"
            href="https://github.com/bryanrafaelbueno/Lume/tree/main/docs"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="file-text" size={14} /> Documentation
          </a>
          <a
            className="btn btn-sm"
            href="https://github.com/bryanrafaelbueno/Lume/issues"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="message-circle" size={14} /> Report an issue
          </a>
          <a
            className="btn btn-sm"
            href="https://github.com/bryanrafaelbueno/Lume"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="code" size={14} /> Source code
          </a>
        </div>
      </section>
    </div>
  );
}
