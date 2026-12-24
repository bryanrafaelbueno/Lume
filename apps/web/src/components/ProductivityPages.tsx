import { useCallback, useEffect, useMemo, useState } from "react";
import { api, retryRequest } from "../api";
import { formatDate } from "../i18n";
import { Link, navigate } from "../navigation";
import type { PageSummary } from "../types";
import { useUserAppPreferences } from "../userPreferences";
import { DateTimeField } from "./DateTimeField";
import { Icon, type IconName, PageIcon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { EmptyState, ErrorBanner, errorMessage, IconHeading, LoadingBlock, Modal, useConfirm, useToast } from "./ui";

function useLoad<T>(path: string): {
  data: T | null;
  error: string | null;
  reload: () => Promise<void>;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setError(null);
    try {
      setData(await api.getWithRetry<T>(path));
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload };
}

export function SearchPage(props: { workspaceId: string; currentUserId?: string }) {
  const [mode, setMode] = useState<"pages" | "chats">(() =>
    new URLSearchParams(window.location.search).get("tab") === "chats" ? "chats" : "pages",
  );
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("workspace");
  const [types, setTypes] = useState("");
  const [titleOnly, setTitleOnly] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [createdBy, setCreatedBy] = useState("");
  const [selectedPageId, setSelectedPageId] = useState("");
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [members, setMembers] = useState<Array<{ userId: string; name: string }>>([]);
  const [results, setResults] = useState<
    Array<{
      id: string;
      type: string;
      title: string;
      snippet: string;
      pageId: string | null;
      icon: string | null;
      verified?: boolean;
      verificationExpiresAt?: string | null;
      archived?: boolean;
      score: number;
    }>
  >([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [chatResults, setChatResults] = useState<
    Array<{
      id: string;
      title: string;
      updatedAt: string;
      shared?: boolean;
      snippet?: string;
    }>
  >([]);
  const [sharedChatResults, setSharedChatResults] = useState<
    Array<{
      id: string;
      title: string;
      ownerId: string | null;
      ownerName: string;
      sharedAt: string | null;
      updatedAt: string;
      url: string;
      snippet?: string;
    }>
  >([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useState<HTMLInputElement | null>(null);
  const commands = useMemo(
    () =>
      (
        [
          { label: "New blank page", path: "__new_page__", hint: "create page", icon: "file-text" },
          { label: "Open Home", path: "/app/home", hint: "dashboard tasks events", icon: "home" },
          { label: "Open Meetings", path: "/app/meetings", hint: "notetaker notes calendar", icon: "video" },
          { label: "Open People", path: "/app/people", hint: "directory profiles team", icon: "users" },
          { label: "Open Inbox", path: "/app/inbox", hint: "notifications", icon: "inbox" },
          { label: "Open Calendar", path: "/app/calendar", hint: "events", icon: "calendar" },
          { label: "Open Lume AI", path: "/app/ai", hint: "ai chat agents", icon: "sparkles" },
          { label: "Open Library", path: "/app/library", hint: "all pages workspace", icon: "library" },
          { label: "Open Help center", path: "/app/help", hint: "documentation shortcuts support", icon: "help" },
          { label: "Open My tasks", path: "/app/tasks", hint: "assigned tasks", icon: "todo-list" },
          { label: "Open Sprint boards", path: "/app/sprints", hint: "sprints planning backlog", icon: "refresh" },
          { label: "Open Agent routines", path: "/app/routines", hint: "ai agents schedules", icon: "clock" },
          { label: "Open Skills", path: "/app/skills", hint: "ai reusable skills instructions", icon: "lightbulb" },
          { label: "Open Templates", path: "/app/templates", hint: "marketplace", icon: "layout-template" },
          { label: "Open Automations", path: "/app/automations", hint: "rules buttons", icon: "zap" },
          { label: "Open Settings", path: "/app/settings", hint: "profile members", icon: "settings" },
          {
            label: "Open Preferences",
            path: "/app/settings?tab=profile",
            hint: "profile account timezone week start",
            icon: "sliders",
          },
          {
            label: "Open Notification settings",
            path: "/app/settings?tab=notifications",
            hint: "alerts inbox reminders",
            icon: "bell",
          },
          {
            label: "Open Workspace settings",
            path: "/app/settings?tab=workspace",
            hint: "workspace domains policies",
            icon: "settings",
          },
          {
            label: "Open Emoji settings",
            path: "/app/settings?tab=emojis",
            hint: "custom emojis icons",
            icon: "smile",
          },
          {
            label: "Open Members settings",
            path: "/app/settings?tab=members",
            hint: "invite people roles guests",
            icon: "user-plus",
          },
          {
            label: "Open Public pages settings",
            path: "/app/settings?tab=public-pages",
            hint: "sites forms shared chats links",
            icon: "globe",
          },
          { label: "Open Admin & Security", path: "/app/admin", hint: "audit sso scim", icon: "shield" },
          { label: "Open Developers", path: "/app/developers", hint: "api tokens webhooks", icon: "code" },
          { label: "Open Trash", path: "/app/trash", hint: "restore", icon: "trash" },
        ] satisfies Array<{ label: string; path: string; hint: string; icon: IconName }>
      ).filter(
        (command) =>
          !query.trim() ||
          command.label.toLowerCase().includes(query.toLowerCase()) ||
          command.hint.includes(query.toLowerCase()),
      ),
    [query],
  );
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api
        .get<{ pages: PageSummary[] }>(`/api/workspaces/${props.workspaceId}/pages`)
        .catch(() => ({ pages: [] as PageSummary[] })),
      api
        .get<{ members: Array<{ userId: string; name: string }> }>(`/api/workspaces/${props.workspaceId}/members`)
        .catch(() => ({ members: [] as Array<{ userId: string; name: string }> })),
    ]).then(([pagesResult, membersResult]) => {
      if (cancelled) return;
      setPages(pagesResult.pages.filter((page) => !page.inTrash));
      setMembers(membersResult.members);
    });
    return () => {
      cancelled = true;
    };
  }, [props.workspaceId]);
  function switchMode(next: "pages" | "chats") {
    setMode(next);
    setError(null);
    const url = new URL(window.location.href);
    if (next === "chats") url.searchParams.set("tab", "chats");
    else url.searchParams.delete("tab");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }
  useEffect(() => {
    if (mode !== "pages") return;
    if (scope === "page" && !selectedPageId) {
      setResults([]);
      setTotal(0);
      setLoading(false);
      return;
    }
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ q: query, scope, limit: "30" });
        if (types) params.set("types", types);
        if (scope === "page" && selectedPageId) params.set("pageId", selectedPageId);
        if (titleOnly) params.set("titleOnly", "true");
        if (includeArchived) params.set("archived", "all");
        if (createdBy) params.set("createdBy", createdBy);
        const response = await api.get<{ results: typeof results; total: number }>(
          `/api/workspaces/${props.workspaceId}/search?${params.toString()}`,
        );
        setResults(response.results);
        setTotal(response.total);
      } catch (caught) {
        setError(errorMessage(caught));
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [mode, query, scope, types, titleOnly, includeArchived, createdBy, selectedPageId, props.workspaceId]);
  useEffect(() => {
    if (mode !== "chats") return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setChatLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ includeShared: "true" });
        if (query.trim()) params.set("q", query.trim());
        const response = await api.get<{
          sessions: typeof chatResults;
          sharedChats?: typeof sharedChatResults;
        }>(`/api/workspaces/${props.workspaceId}/ai/sessions?${params.toString()}`);
        if (!cancelled) {
          setChatResults(response.sessions);
          setSharedChatResults((response.sharedChats ?? []).filter((chat) => chat.ownerId !== props.currentUserId));
        }
      } catch (caught) {
        if (!cancelled) setError(errorMessage(caught));
      } finally {
        if (!cancelled) setChatLoading(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, query, props.currentUserId, props.workspaceId]);
  function openCommand(path: string) {
    if (path === "__new_page__") {
      void api
        .post<{ page: PageSummary }>(`/api/workspaces/${props.workspaceId}/pages`, { title: "" })
        .then((result) => navigate(`/app/page/${result.page.id}`))
        .catch((caught) => setError(errorMessage(caught)));
    } else navigate(path);
  }
  return (
    <div className="page-container narrow">
      <div className="page-header">
        <div>
          <h1>Search and Command Search</h1>
          <p className="page-subtitle">
            Search accessible pages, databases, records, comments and your AI chat history. Shortcut: Ctrl + K.
          </p>
        </div>
      </div>
      <div className="tabs" role="tablist" aria-label="Search tabs" style={{ marginBottom: 12 }}>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "pages"}
          className={`tab${mode === "pages" ? " active" : ""}`}
          onClick={() => switchMode("pages")}
        >
          <Icon name="file-text" size={14} /> Pages
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "chats"}
          className={`tab${mode === "chats" ? " active" : ""}`}
          onClick={() => switchMode("chats")}
        >
          <Icon name="message-circle" size={14} /> Chats
        </button>
      </div>
      <div className="panel" style={{ marginBottom: 16 }}>
        <label className="sr-only" htmlFor="search-input">
          {mode === "chats" ? "Search chat history" : "Search workspace"}
        </label>
        <input
          id="search-input"
          ref={(element) => {
            inputRef[1](element);
          }}
          className="input"
          autoFocus
          placeholder={mode === "chats" ? "Search your chat history..." : "Search pages, databases, records..."}
          style={{ fontSize: "var(--text-lg)", minHeight: 44 }}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {mode === "chats" ? (
          <div className="row-between" style={{ marginTop: 10 }}>
            <span className="small">Search your AI conversations and shared chats by title or message content.</span>
            <span className="small">
              {chatLoading ? "Searching..." : `${chatResults.length + sharedChatResults.length} chat(s)`}
            </span>
          </div>
        ) : (
          <div className="row" style={{ marginTop: 10, flexWrap: "wrap", gap: 8 }}>
            <div style={{ width: 180 }}>
              <SelectMenu
                value={scope}
                ariaLabel="Search scope"
                options={[
                  { value: "workspace", label: "Entire workspace", icon: "database" },
                  { value: "recent", label: "Recent", icon: "clock" },
                  { value: "favorites", label: "Favorites", icon: "star-filled" },
                  { value: "page", label: "In a page", icon: "file-text" },
                ]}
                onChange={setScope}
              />
            </div>
            {scope === "page" ? (
              <div style={{ width: 220 }}>
                <SelectMenu
                  value={selectedPageId}
                  ariaLabel="In page"
                  placeholder="Choose a page"
                  options={pages.slice(0, 100).map((page) => ({
                    value: page.id,
                    label: page.title || "Untitled",
                    icon: "file-text" as const,
                  }))}
                  onChange={setSelectedPageId}
                />
              </div>
            ) : null}
            <div style={{ width: 160 }}>
              <SelectMenu
                value={types}
                ariaLabel="Filter by type"
                options={[
                  { value: "", label: "All types", icon: "list" },
                  { value: "page", label: "Pages", icon: "file-text" },
                  { value: "database", label: "Databases", icon: "database" },
                  { value: "record", label: "Records", icon: "table" },
                  { value: "comment", label: "Comments", icon: "message-circle" },
                ]}
                onChange={setTypes}
              />
            </div>
            <div style={{ width: 200 }}>
              <SelectMenu
                value={createdBy}
                ariaLabel="Created by"
                options={[
                  { value: "", label: "Created by anyone", icon: "users" },
                  ...members.slice(0, 100).map((member) => ({
                    value: member.userId,
                    label: member.name || "Workspace member",
                    icon: "user" as const,
                  })),
                ]}
                onChange={setCreatedBy}
              />
            </div>
            <label className="checkbox-row" style={{ margin: 0 }}>
              <input
                type="checkbox"
                aria-label="Title only"
                checked={titleOnly}
                onChange={(event) => setTitleOnly(event.target.checked)}
              />
              Title only
            </label>
            <label className="checkbox-row" style={{ margin: 0 }}>
              <input
                type="checkbox"
                aria-label="Include archived"
                checked={includeArchived}
                onChange={(event) => setIncludeArchived(event.target.checked)}
              />
              Include archived
            </label>
            <span className="small" style={{ alignSelf: "center" }}>
              {scope === "page" && !selectedPageId
                ? "Choose a page to search inside."
                : loading
                  ? "Searching..."
                  : `${total} result(s)`}
            </span>
          </div>
        )}
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      {mode === "pages" && commands.length > 0 ? (
        <section style={{ marginBottom: 16 }}>
          <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Commands</h2>
          <div className="panel" style={{ padding: 0 }}>
            {commands.map((command) => (
              <button
                key={command.path}
                type="button"
                className="item-row"
                style={{
                  width: "100%",
                  border: 0,
                  background: "transparent",
                  textAlign: "left",
                  cursor: "pointer",
                }}
                onClick={() => openCommand(command.path)}
              >
                <Icon name={command.icon} size={15} />
                <span style={{ flex: 1 }}>{command.label}</span>
                <span className="small">{command.hint}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {mode === "chats" ? (
        <section>
          <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Chats</h2>
          {chatResults.length === 0 && sharedChatResults.length === 0 && !chatLoading ? (
            <EmptyState
              title={query.trim() ? "No chats found" : "No chats yet"}
              hint={
                query.trim()
                  ? "Try another title or message term, including shared chats."
                  : "Start a conversation with Lume AI and it will appear in chat history search."
              }
            />
          ) : null}
          {chatResults.length === 0 && sharedChatResults.length > 0 && query.trim() ? (
            <p className="small" style={{ marginBottom: 8 }}>
              No personal chats match your search.
            </p>
          ) : null}
          {chatResults.length > 0 ? (
            <div className="stack">
              {chatResults.map((session) => (
                <Link
                  key={session.id}
                  to={`/app/ai?tab=chat&session=${encodeURIComponent(session.id)}`}
                  className="card"
                  style={{ textDecoration: "none", color: "inherit" }}
                >
                  <div className="row-between">
                    <strong>
                      <Icon name="message-circle" size={15} /> {session.title}
                    </strong>
                    <span className="small">{formatDate(session.updatedAt, "en-US", { dateStyle: "medium" })}</span>
                  </div>
                  {session.snippet ? (
                    <p className="small" style={{ marginTop: 6 }}>
                      {session.snippet}
                    </p>
                  ) : null}
                  <div className="row" style={{ marginTop: 6, gap: 6 }}>
                    <span className="badge badge-muted">chat</span>
                    {session.shared ? <span className="badge badge-muted">Shared</span> : null}
                  </div>
                </Link>
              ))}
            </div>
          ) : null}
          {sharedChatResults.length > 0 ? (
            <div style={{ marginTop: chatResults.length > 0 ? 18 : 0 }}>
              <h3 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Shared with workspace</h3>
              <div className="stack">
                {sharedChatResults.map((chat) => (
                  <Link
                    key={chat.id}
                    to={chat.url}
                    className="card"
                    style={{ textDecoration: "none", color: "inherit" }}
                  >
                    <div className="row-between">
                      <strong>
                        <Icon name="message-circle" size={15} /> {chat.title}
                      </strong>
                      <span className="small">
                        {formatDate(chat.sharedAt ?? chat.updatedAt, "en-US", { dateStyle: "medium" })}
                      </span>
                    </div>
                    {chat.snippet ? (
                      <p className="small" style={{ marginTop: 6 }}>
                        {chat.snippet}
                      </p>
                    ) : null}
                    <div className="row" style={{ marginTop: 6, gap: 6 }}>
                      <span className="badge badge-muted">Shared</span>
                      <span className="small muted">by {chat.ownerName}</span>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : (
        <section>
          <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Results</h2>
          {results.length === 0 && !loading ? (
            <EmptyState
              title="No results"
              hint="Try another term or adjust the filters. If search looks out of date, request a reindex in Settings, Workspace tab."
            />
          ) : null}
          <div className="stack">
            {results.map((result) => (
              <Link
                key={`${result.type}:${result.id}`}
                to={
                  result.pageId
                    ? `/app/page/${result.pageId}`
                    : result.type === "database"
                      ? `/app/db/${result.id}`
                      : "/app"
                }
                className="card"
                style={{ textDecoration: "none", color: "inherit" }}
              >
                <div className="row-between">
                  <strong>
                    <PageIcon
                      icon={
                        result.icon ??
                        (result.type === "database"
                          ? "database"
                          : result.type === "comment"
                            ? "message-circle"
                            : "file-text")
                      }
                      size={15}
                    />{" "}
                    {result.title}
                  </strong>
                  <span className="row" style={{ gap: 6 }}>
                    {result.archived ? (
                      <span className="badge badge-warning">
                        <Icon name="archive" size={12} /> Archived
                      </span>
                    ) : null}
                    {result.verified ? (
                      <span
                        className="badge badge-success"
                        title={
                          result.verificationExpiresAt
                            ? `Verified until ${formatDate(result.verificationExpiresAt, "en-US", { dateStyle: "medium" })}`
                            : "Verified"
                        }
                      >
                        <Icon name="check-circle" size={12} /> Verified
                      </span>
                    ) : null}
                    <span className="badge badge-muted">{result.type}</span>
                  </span>
                </div>
                <p className="small" style={{ marginTop: 6 }}>
                  {result.snippet}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

interface ActivityEntry {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string;
  resourceTitle: string;
  resourceIcon: string | null;
  actorName: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  count: number;
}

const ACTIVITY_VERBS: Record<string, string> = {
  "page.created": "created the page",
  "page.updated": "updated the page",
  "page.trashed": "moved to trash",
  "page.deleted_permanently": "deleted permanently",
  "page.restored": "restored",
  "page.duplicated": "duplicated",
  "page.moved": "moved",
  "page.locked": "locked",
  "page.unlocked": "unlocked",
  "page.version_restored": "restored a version of",
  "page.access_updated": "changed sharing for",
  "page.access_revoked": "removed an access from",
  "workspace.created": "created the workspace",
  "workspace.settings_updated": "updated workspace settings",
  "workspace.deleted": "deleted the workspace",
  "workspace.invitation_created": "sent a workspace invitation",
  "workspace.invitation_accepted": "accepted the workspace invitation",
  "workspace.member_role_updated": "changed a member's role",
  "workspace.member_removed": "removed a member from the workspace",
  "database.created": "created the database",
  "database.updated": "updated the database",
  "database.deleted": "deleted the database",
  "data_source.created": "created a data source in",
  "data_source.updated": "updated a data source in",
  "data_source.deleted": "removed a data source from",
  "property.created": "created a property in",
  "property.updated": "updated a property in",
  "property.deleted": "removed a property from",
  "view.created": "created a view in",
  "record.created": "created a record in",
  "comment.created": "commented on",
  comment: "commented on",
  "comment.replied": "replied to a comment on",
  "file.uploaded": "uploaded a file to",
  "template.created": "published a template",
  "template.installed": "installed a template",
  "automation.created": "created an automation",
  "button.executed": "ran a button",
  "teamspace.created": "created the teamspace",
  "teamspace.updated": "updated the teamspace",
  "teamspace.member_added": "added a person to the teamspace",
  "group.created": "created a group",
  "integration.connected": "connected an integration",
  "integration.action_executed": "ran an integration action",
  "integration.inbound_received": "received data from an integration",
  "mail.account_connected": "connected an email account",
  "mail.account_disconnected": "disconnected an email account",
  "webhook.created": "created a webhook",
  "webhook.updated": "updated a webhook",
  "webhook.deleted": "removed a webhook",
  "webhook.delivery_replayed": "replayed a webhook delivery",
  "webhook.secret_rotated": "rotated a webhook secret",
  "token.created": "created an access token",
  "token.revoked": "revoked an access token",
  "oauth.authorization_granted": "authorized an OAuth application",
  "ai.config_updated": "updated the AI configuration",
  "ai.transcription_config_updated": "updated the audio transcription configuration",
  "ai.policy_updated": "updated the AI policy",
  "ai.writing_used": "used AI for writing",
  "ai.meeting_notes_created": "generated meeting notes with AI",
  "ai.agent_created": "created an AI agent",
  "ai.agent_grant_added": "added a permission to an AI agent",
  "ai.agent_grant_removed": "removed a permission from an AI agent",
  "ai.autofill_applied": "applied AI autofill",
  "export.completed": "exported workspace content",
  "import.completed": "imported content into the workspace",
  "search.reindexed": "reindexed workspace search",
  "sso.configured": "configured SSO",
  "sso.login_succeeded": "signed in with SSO",
  "sso.login_failed": "had an SSO login attempt rejected",
  "scim.enabled": "enabled SCIM",
  "scim.disabled": "disabled SCIM",
  "scim.user_provisioned": "provisioned a user via SCIM",
  "scim.user_deprovisioned": "deprovisioned a user via SCIM",
  "scim.group_created": "created a group via SCIM",
  "domain.claim_created": "added a domain",
  "domain.verified": "verified a domain",
  "domain.removed": "removed a domain",
  "retention.updated": "updated the retention policy",
  "retention.executed": "enforced the retention policy",
  "legal_hold.created": "applied a legal hold",
  "legal_hold.released": "released a legal hold",
  "legal_hold.exported": "exported data under legal hold",
  "admin.report_created": "generated an admin report",
  "admin.session_revoked": "revoked a session",
  "user.logged_in": "signed in to the workspace",
  "user.registered": "created the account",
  "suggestion.accepted": "accepted a suggestion",
  connected_search: "used connected search",
  meeting_notes: "generated meeting notes",
  autofill: "used autofill",
  writing: "used AI for writing",
  skill: "used an AI skill",
  share: "shared an item",
  view: "viewed an item",
  edit_content: "edited content",
  edit_structure: "edited structure",
};

const ACTIVITY_NO_TITLE = new Set([
  "workspace.created",
  "workspace.settings_updated",
  "workspace.deleted",
  "workspace.invitation_created",
  "workspace.invitation_accepted",
  "workspace.member_role_updated",
  "workspace.member_removed",
  "user.logged_in",
  "user.registered",
  "export.completed",
  "import.completed",
  "search.reindexed",
  "sso.configured",
  "sso.login_succeeded",
  "sso.login_failed",
  "scim.enabled",
  "scim.disabled",
  "retention.updated",
  "retention.executed",
  "admin.report_created",
  "admin.session_revoked",
  "ai.config_updated",
  "ai.transcription_config_updated",
  "ai.policy_updated",
]);

function activityVerb(item: ActivityEntry): string {
  if (item.action === "page.updated") {
    if (item.count > 1) return "made updates to page";
    const fields = Array.isArray(item.metadata?.fields)
      ? (item.metadata.fields as unknown[]).filter((field): field is string => typeof field === "string")
      : [];
    if (fields.length === 1) {
      if (fields[0] === "title") return "updated page title";
      if (fields[0] === "icon") return "changed the page icon";
      if (fields[0] === "cover") return "changed the page cover";
      if (fields[0] === "layout") return "changed the page layout";
    }
    return "updated the page";
  }
  return ACTIVITY_VERBS[item.action] ?? "made an update in the workspace";
}

function activityShowsTitle(item: ActivityEntry): boolean {
  if (ACTIVITY_NO_TITLE.has(item.action)) return false;
  if (item.resourceType === "workspace") return false;
  return Boolean(item.resourceTitle);
}

export function InboxPage(props: { workspaceId: string }) {
  const { notify } = useToast();
  const notifications = useLoad<{
    notifications: Array<{
      id: string;
      type: string;
      title: string;
      body: string;
      pageId: string | null;
      readAt: string | null;
      createdAt: string;
    }>;
    unread: number;
  }>(`/api/workspaces/${props.workspaceId}/notifications`);
  const activity = useLoad<{ activity: ActivityEntry[] }>(`/api/workspaces/${props.workspaceId}/activity`);
  const reminders = useLoad<{
    reminders: Array<{
      id: string;
      title: string;
      remindAt: string;
      channel: string;
      recurrence: string | null;
      sentAt: string | null;
    }>;
  }>(`/api/workspaces/${props.workspaceId}/reminders`);
  const [title, setTitle] = useState("");
  const [remindAt, setRemindAt] = useState("");
  const [recurrence, setRecurrence] = useState("");
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Inbox and activity</h1>
          <p className="page-subtitle">Notifications, recent activity, and reminders.</p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Link className="btn btn-sm" to="/app/settings?tab=notifications">
            <Icon name="bell" size={14} /> Notification settings
          </Link>
          <button
            type="button"
            className="btn btn-sm"
            onClick={async () => {
              await api.post(`/api/workspaces/${props.workspaceId}/notifications/read-all`, {});
              await notifications.reload();
            }}
          >
            <Icon name="check" size={14} /> Mark all as read
          </button>
        </div>
      </div>
      <div className="grid-2">
        <section>
          <IconHeading icon="bell" size={17} style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>
            Notifications{" "}
            {notifications.data ? <span className="badge">{notifications.data.unread} unread</span> : null}
          </IconHeading>
          {notifications.error ? <ErrorBanner message={notifications.error} /> : null}
          <div className="panel" style={{ padding: 0 }}>
            {!notifications.data ? (
              <LoadingBlock />
            ) : notifications.data.notifications.length === 0 ? (
              <div style={{ padding: 16 }} className="muted">
                No notifications.
              </div>
            ) : (
              notifications.data.notifications.map((item) => (
                <div
                  key={item.id}
                  className="item-row"
                  style={{ background: item.readAt ? undefined : "var(--color-accent-subtle)" }}
                >
                  <div style={{ flex: 1 }}>
                    <strong>{item.title}</strong>
                    <div className="small">{item.body}</div>
                    <div className="small">
                      {formatDate(item.createdAt)}
                      {item.pageId ? (
                        <>
                          {" "}
                          · <Link to={`/app/page/${item.pageId}`}>Open page</Link>
                        </>
                      ) : null}
                    </div>
                  </div>
                  {!item.readAt ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        await api.post(`/api/workspaces/${props.workspaceId}/notifications/${item.id}/read`, {});
                        await notifications.reload();
                      }}
                    >
                      Mark read
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>
          <h2 style={{ fontSize: "var(--text-lg)", margin: "20px 0 8px" }}>Reminders</h2>
          <div className="panel" style={{ marginBottom: 10 }}>
            <div className="reminder-form">
              <input
                className="input reminder-title"
                placeholder="Reminder title"
                aria-label="Reminder title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
              <DateTimeField
                value={remindAt}
                onChange={setRemindAt}
                ariaLabel="Reminder date and time"
                className="reminder-datetime"
              />
              <div style={{ width: 130 }}>
                <SelectMenu
                  value={recurrence}
                  ariaLabel="Recurrence"
                  options={[
                    { value: "", label: "Once", icon: "clock" },
                    { value: "daily", label: "Daily", icon: "refresh" },
                    { value: "weekly", label: "Weekly", icon: "refresh" },
                    { value: "monthly", label: "Monthly", icon: "calendar" },
                  ]}
                  onChange={setRecurrence}
                />
              </div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!title.trim() || !remindAt}
                onClick={async () => {
                  try {
                    await api.post(`/api/workspaces/${props.workspaceId}/reminders`, {
                      title,
                      remindAt: new Date(remindAt).toISOString(),
                      recurrence: recurrence || null,
                    });
                    setTitle("");
                    setRemindAt("");
                    await reminders.reload();
                    notify("Reminder created.");
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Create
              </button>
            </div>
          </div>
          <div className="panel" style={{ padding: 0 }}>
            {reminders.data?.reminders.length ? (
              reminders.data.reminders.map((reminder) => (
                <div key={reminder.id} className="item-row">
                  <div style={{ flex: 1 }}>
                    <strong>{reminder.title}</strong>
                    <div className="small">
                      {formatDate(reminder.remindAt)} · {reminder.channel}
                      {reminder.recurrence ? ` · ${reminder.recurrence}` : ""}
                      {reminder.sentAt ? " · sent" : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={async () => {
                      await api.delete(`/api/reminders/${reminder.id}`);
                      await reminders.reload();
                    }}
                  >
                    Delete
                  </button>
                </div>
              ))
            ) : (
              <div style={{ padding: 16 }} className="muted">
                No reminders scheduled.
              </div>
            )}
          </div>
        </section>
        <section>
          <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Activity</h2>
          {activity.error ? <ErrorBanner message={activity.error} /> : null}
          <div className="panel" style={{ padding: 0 }}>
            {!activity.data ? (
              <LoadingBlock />
            ) : activity.data.activity.length === 0 ? (
              <div style={{ padding: 16 }} className="muted">
                No recorded activity.
              </div>
            ) : (
              activity.data.activity.map((item) => (
                <div key={item.id} className="item-row activity-row">
                  <span className="activity-icon" aria-hidden="true">
                    <PageIcon icon={item.resourceIcon} size={16} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="activity-line">
                      <strong>{item.actorName ?? "System"}</strong> {activityVerb(item)}
                      {activityShowsTitle(item) ? (
                        <>
                          {" "}
                          <strong>{item.resourceTitle}</strong>
                        </>
                      ) : null}
                    </div>
                    <div className="small">
                      {formatDate(item.createdAt)}
                      {item.count > 1 ? ` · ${item.count} grouped updates` : ""}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export function TrashPage(props: { workspaceId: string; onChanged: () => void }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const trash = useLoad<{ pages: PageSummary[] }>(`/api/workspaces/${props.workspaceId}/trash`);
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Trash</h1>
          <p className="page-subtitle">Deleted items can be restored or permanently deleted.</p>
        </div>
      </div>
      {trash.error ? <ErrorBanner message={trash.error} /> : null}
      {!trash.data ? (
        <LoadingBlock />
      ) : trash.data.pages.length === 0 ? (
        <EmptyState title="Trash is empty" hint="Deleted items appear here." />
      ) : (
        <div className="panel" style={{ padding: 0 }}>
          {trash.data.pages.map((page) => (
            <div key={page.id} className="item-row">
              <PageIcon icon={page.icon} size={16} />
              <div style={{ flex: 1 }}>
                <strong>{page.title || "Untitled"}</strong>
                <div className="small">Deleted on {formatDate(page.trashedAt)}</div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  try {
                    await api.post(`/api/pages/${page.id}/restore`, {});
                    await trash.reload();
                    props.onChanged();
                    notify("Page restored.");
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Restore
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  if (
                    !(await confirm({
                      title: "Delete permanently",
                      message: "Delete permanently? This action cannot be undone.",
                      confirmLabel: "Delete permanently",
                      danger: true,
                    }))
                  )
                    return;
                  try {
                    await api.delete(`/api/pages/${page.id}/permanent`);
                    await trash.reload();
                    props.onChanged();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Delete permanently
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TemplatesPage(props: { workspaceId: string; onChanged: () => void }) {
  const { notify } = useToast();
  const templates = useLoad<{
    templates: Array<{
      id: string;
      title: string;
      description: string;
      category: string;
      icon: string;
      isPublic: boolean;
      installs: number;
      blockCount: number;
      authorName: string | null;
    }>;
  }>("/api/templates");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [newCategory, setNewCategory] = useState("general");
  const pages = useLoad<{ pages: PageSummary[] }>(`/api/workspaces/${props.workspaceId}/pages`);
  const [sourcePageId, setSourcePageId] = useState("");
  const filtered = (templates.data?.templates ?? []).filter(
    (template) =>
      (!search || template.title.toLowerCase().includes(search.toLowerCase())) &&
      (!category || template.category === category),
  );
  async function createTemplate() {
    try {
      let payload: Record<string, unknown> = {
        blocks: [
          { type: "heading_2", content: {}, richText: [{ text: title }] },
          { type: "paragraph", content: {}, richText: [] },
        ],
      };
      if (sourcePageId) {
        const pageDetail = await api.get<{ blocks: unknown[] }>(`/api/pages/${sourcePageId}`);
        payload = { blocks: pageDetail.blocks };
      }
      await api.post(`/api/workspaces/${props.workspaceId}/templates`, {
        title,
        description,
        category: newCategory,
        icon: "file-text",
        payload,
        isPublic: true,
        isPaid: false,
        priceCents: 0,
      });
      setCreating(false);
      setTitle("");
      setDescription("");
      await templates.reload();
      notify("Template published.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Icon name="layout-template" size={22} /> Templates and Marketplace
          </h1>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
          <Icon name="plus" size={15} /> Publish template
        </button>
      </div>
      <div className="row" style={{ marginBottom: 16 }}>
        <input
          className="input"
          style={{ maxWidth: 280 }}
          placeholder="Search templates…"
          aria-label="Search templates"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <input
          className="input"
          style={{ maxWidth: 180 }}
          placeholder="Category"
          aria-label="Filter category"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        />
      </div>
      {templates.error ? <ErrorBanner message={templates.error} /> : null}
      {!templates.data ? (
        <LoadingBlock />
      ) : filtered.length === 0 ? (
        <EmptyState title="No templates found" />
      ) : (
        <div className="grid-3">
          {filtered.map((template) => (
            <article key={template.id} className="card stack">
              <PageIcon icon={template.icon} size={28} />
              <div>
                <strong>{template.title}</strong>
                <div className="small">
                  {template.category} · {template.blockCount} blocks · {template.installs} installs
                </div>
              </div>
              <p className="small">{template.description || "No description."}</p>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={async () => {
                  try {
                    const result = await api.post<{ pageId?: string; databaseId?: string }>(
                      `/api/templates/${template.id}/install`,
                      { workspaceId: props.workspaceId },
                    );
                    notify("Template installed.");
                    props.onChanged();
                    await templates.reload();
                    if (result.pageId) navigate(`/app/page/${result.pageId}`);
                    else if (result.databaseId) navigate(`/app/db/${result.databaseId}`);
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Use template
              </button>
            </article>
          ))}
        </div>
      )}
      {creating ? (
        <Modal
          title="Publish template"
          onClose={() => setCreating(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCreating(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!title.trim()}
                onClick={() => void createTemplate()}
              >
                Publish
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="tpl-title">
              Title
            </label>
            <input id="tpl-title" className="input" value={title} onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="tpl-desc">
              Description
            </label>
            <textarea
              id="tpl-desc"
              className="textarea"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="tpl-cat">
              Category
            </label>
            <input
              id="tpl-cat"
              className="input"
              value={newCategory}
              onChange={(event) => setNewCategory(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="tpl-source">
              Copy blocks from a page (optional)
            </label>
            <SelectMenu
              id="tpl-source"
              value={sourcePageId}
              ariaLabel="Copy blocks from a page"
              options={[
                { value: "", label: "Use default structure", icon: "file-text" },
                ...(pages.data?.pages ?? []).map((page) => ({
                  value: page.id,
                  label: page.title || "Untitled",
                  icon: "file-text" as const,
                })),
              ]}
              onChange={setSourcePageId}
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

interface AutomationActionDraft {
  type: string;
  message: string;
  propertyName: string;
  propertyValue: string;
  url: string;
  targetDataSourceId: string;
  recordTitle: string;
}

function emptyAutomationAction(): AutomationActionDraft {
  return {
    type: "send_notification",
    message: "",
    propertyName: "",
    propertyValue: "",
    url: "",
    targetDataSourceId: "",
    recordTitle: "New record",
  };
}

export function AutomationsPage(props: { workspaceId: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const automations = useLoad<{
    automations: Array<{
      id: string;
      name: string;
      enabled: boolean;
      databaseId: string | null;
      definition: { trigger: { type: string; config?: Record<string, unknown> }; actions: Array<{ type?: string }> };
    }>;
  }>(`/api/workspaces/${props.workspaceId}/automations`);
  const databases = useLoad<{ databases: Array<{ id: string; name: string }> }>(
    `/api/workspaces/${props.workspaceId}/databases`,
  );
  const [modal, setModal] = useState(false);
  const [name, setName] = useState("");
  const [triggerType, setTriggerType] = useState("record.created");
  const [databaseId, setDatabaseId] = useState("");
  const [changedProperty, setChangedProperty] = useState("");
  const [scheduleTime, setScheduleTime] = useState("09:00");
  const [actions, setActions] = useState<AutomationActionDraft[]>([emptyAutomationAction()]);
  const [dataSources, setDataSources] = useState<Array<{ id: string; name: string }>>([]);
  const [runs, setRuns] = useState<
    Array<{
      id: string;
      status: string;
      startedAt?: string;
      started_at?: string;
      actionsLog?: unknown[];
      actions_log?: unknown[];
      error: string | null;
    }>
  >([]);
  const [runsFor, setRunsFor] = useState<string | null>(null);
  useEffect(() => {
    const databaseParam = new URLSearchParams(window.location.search).get("databaseId");
    if (!databaseParam || !(databases.data?.databases ?? []).some((database) => database.id === databaseParam)) return;
    setName("");
    setTriggerType("record.created");
    setDatabaseId(databaseParam);
    setChangedProperty("");
    setScheduleTime("09:00");
    setActions([emptyAutomationAction()]);
    setModal(true);
  }, [databases.data]);
  useEffect(() => {
    if (!databaseId) {
      setDataSources([]);
      return;
    }
    api
      .get<{ database: { dataSources: Array<{ id: string; name: string }> } }>(`/api/databases/${databaseId}`)
      .then((result) => {
        setDataSources(result.database.dataSources);
        const firstId = result.database.dataSources[0]?.id ?? "";
        setActions((current) =>
          current.map((action) => (action.targetDataSourceId ? action : { ...action, targetDataSourceId: firstId })),
        );
      })
      .catch(() => setDataSources([]));
  }, [databaseId]);

  function updateAction(index: number, patch: Partial<AutomationActionDraft>) {
    setActions((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)));
  }

  function openCreate() {
    setName("");
    setTriggerType("record.created");
    setDatabaseId("");
    setChangedProperty("");
    setScheduleTime("09:00");
    setActions([emptyAutomationAction()]);
    setModal(true);
  }

  function actionConfig(draft: AutomationActionDraft): Record<string, unknown> {
    switch (draft.type) {
      case "edit_property":
        return { property: draft.propertyName, value: draft.propertyValue };
      case "send_notification":
        return { message: draft.message };
      case "send_webhook":
      case "open_url":
        return { url: draft.url };
      case "add_comment":
        return { text: draft.message };
      case "create_record":
        return { targetDataSourceId: draft.targetDataSourceId, title: draft.recordTitle || "New record" };
      case "run_ai":
        return { prompt: draft.message };
      default:
        return {};
    }
  }

  const actionsValid =
    actions.length > 0 &&
    actions.every((action) => action.type !== "create_record" || Boolean(action.targetDataSourceId));

  async function create() {
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/automations`, {
        name,
        databaseId: databaseId || null,
        trigger: {
          type: triggerType,
          config:
            triggerType === "record.property_changed"
              ? { property: changedProperty }
              : triggerType === "schedule.daily"
                ? { time: scheduleTime }
                : {},
        },
        actions: actions.map((action) => ({ type: action.type, config: actionConfig(action) })),
      });
      setModal(false);
      await automations.reload();
      notify("Automation created.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Automations and buttons</h1>
          <p className="page-subtitle">Trigger and action rules with run history and loop protection.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openCreate}>
          <Icon name="plus" size={15} /> New automation
        </button>
      </div>
      {automations.error ? <ErrorBanner message={automations.error} /> : null}
      {!automations.data ? (
        <LoadingBlock />
      ) : automations.data.automations.length === 0 ? (
        <EmptyState
          title="No automations"
          hint="Create rules like: when the status changes, send a notification."
          action={
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              Create automation
            </button>
          }
        />
      ) : (
        <div className="stack">
          {automations.data.automations.map((automation) => (
            <article key={automation.id} className="card">
              <div className="row-between">
                <div>
                  <strong>{automation.name}</strong>
                  <div className="small">
                    Trigger: {automation.definition.trigger.type} · Actions:{" "}
                    {automation.definition.actions.map((action) => action.type ?? "action").join(", ")}
                  </div>
                </div>
                <div className="row">
                  <span className={`badge ${automation.enabled ? "badge-success" : "badge-muted"}`}>
                    {automation.enabled ? "Active" : "Paused"}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      try {
                        await api.patch(`/api/automations/${automation.id}`, {
                          enabled: !automation.enabled,
                        });
                        await automations.reload();
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    {automation.enabled ? "Pause" : "Enable"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      try {
                        await api.post(`/api/automations/${automation.id}/run`, {});
                        notify("Manual run triggered.");
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    <Icon name="play" size={13} /> Run
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      const result = await api.get<{ runs: typeof runs }>(`/api/automations/${automation.id}/runs`);
                      setRuns(result.runs);
                      setRunsFor(automation.id);
                    }}
                  >
                    Runs
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      if (
                        !(await confirm({
                          title: "Delete automation",
                          message: "Delete automation?",
                          confirmLabel: "Delete",
                          danger: true,
                        }))
                      )
                        return;
                      await api.delete(`/api/automations/${automation.id}`);
                      await automations.reload();
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
              {runsFor === automation.id ? (
                <div className="panel" style={{ marginTop: 10 }}>
                  <div className="row-between">
                    <strong>Recent runs</strong>
                    <button type="button" className="btn btn-sm" onClick={() => setRunsFor(null)}>
                      Close
                    </button>
                  </div>
                  {runs.length === 0 ? (
                    <p className="small">No recorded runs.</p>
                  ) : (
                    runs.map((run) => (
                      <div key={run.id} className="small">
                        {formatDate(run.startedAt ?? run.started_at ?? null)} ·{" "}
                        <span className={`badge ${run.status === "success" ? "badge-success" : "badge-danger"}`}>
                          {run.status}
                        </span>{" "}
                        {run.error ?? ""}
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
      {modal ? (
        <Modal
          title="New automation"
          onClose={() => setModal(false)}
          wide
          footer={
            <>
              <button type="button" className="btn" onClick={() => setModal(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!name.trim() || !actionsValid}
                onClick={() => void create()}
              >
                Create automation
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="atm-name">
              Name
            </label>
            <input id="atm-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="atm-trigger">
              Trigger
            </label>
            <SelectMenu
              id="atm-trigger"
              value={triggerType}
              ariaLabel="Trigger"
              options={[
                { value: "record.created", label: "Record created", icon: "plus" },
                { value: "record.property_changed", label: "Property changed", icon: "type" },
                { value: "record.entered_date_window", label: "Entered date window", icon: "calendar" },
                { value: "form.submitted", label: "Form submitted", icon: "form" },
                { value: "button.clicked", label: "Button clicked", icon: "play" },
                { value: "schedule.daily", label: "Scheduled (daily)", icon: "clock" },
              ]}
              onChange={setTriggerType}
            />
          </div>
          {triggerType === "record.property_changed" ? (
            <div className="field">
              <label className="label" htmlFor="atm-prop">
                Monitored property
              </label>
              <input
                id="atm-prop"
                className="input"
                value={changedProperty}
                onChange={(event) => setChangedProperty(event.target.value)}
                placeholder="Status"
              />
            </div>
          ) : null}
          {triggerType === "schedule.daily" ? (
            <div className="field">
              <label className="label" htmlFor="atm-time">
                Daily time (UTC)
              </label>
              <DateTimeField
                id="atm-time"
                mode="time"
                value={scheduleTime}
                onChange={setScheduleTime}
                ariaLabel="Daily time (UTC)"
              />
            </div>
          ) : null}
          <div className="field">
            <label className="label" htmlFor="atm-db">
              Database (optional)
            </label>
            <SelectMenu
              id="atm-db"
              value={databaseId}
              ariaLabel="Database"
              options={[
                { value: "", label: "Any database", icon: "database" },
                ...(databases.data?.databases ?? []).map((database) => ({
                  value: database.id,
                  label: database.name,
                  icon: "database" as const,
                })),
              ]}
              onChange={setDatabaseId}
            />
          </div>
          <div className="stack" style={{ gap: 10 }}>
            {actions.map((action, index) => (
              <section key={index} className="panel stack" style={{ gap: 8 }}>
                <div className="row-between">
                  <strong>Action {index + 1}</strong>
                  {actions.length > 1 ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-label={`Remove action ${index + 1}`}
                      onClick={() => setActions((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="label" htmlFor={index === 0 ? "atm-action" : `atm-action-${index}`}>
                    Action
                  </label>
                  <SelectMenu
                    id={index === 0 ? "atm-action" : `atm-action-${index}`}
                    ariaLabel={`Action type ${index + 1}`}
                    value={action.type}
                    options={[
                      { value: "send_notification", label: "Send notification", icon: "bell" },
                      { value: "edit_property", label: "Edit property", icon: "type" },
                      { value: "send_webhook", label: "Send webhook", icon: "link" },
                      { value: "open_url", label: "Open URL", icon: "globe" },
                      { value: "add_comment", label: "Add comment", icon: "message-circle" },
                      { value: "create_record", label: "Create record", icon: "plus" },
                      { value: "run_ai", label: "Run AI", icon: "sparkles" },
                    ]}
                    onChange={(value) => updateAction(index, { type: value })}
                  />
                </div>
                {action.type === "edit_property" ? (
                  <div className="row">
                    <input
                      className="input"
                      placeholder="Property"
                      aria-label={`Property ${index + 1}`}
                      value={action.propertyName}
                      onChange={(event) => updateAction(index, { propertyName: event.target.value })}
                    />
                    <input
                      className="input"
                      placeholder="Value (use {{trigger.Field}})"
                      aria-label={`Value ${index + 1}`}
                      value={action.propertyValue}
                      onChange={(event) => updateAction(index, { propertyValue: event.target.value })}
                    />
                  </div>
                ) : null}
                {action.type === "create_record" ? (
                  <>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="label" htmlFor={index === 0 ? "atm-target-ds" : `atm-target-ds-${index}`}>
                        Target data source
                      </label>
                      <SelectMenu
                        id={index === 0 ? "atm-target-ds" : `atm-target-ds-${index}`}
                        ariaLabel={`Target data source ${index + 1}`}
                        value={action.targetDataSourceId}
                        options={[
                          { value: "", label: "Select a database first", icon: "database" },
                          ...dataSources.map((source) => ({
                            value: source.id,
                            label: source.name,
                            icon: "database" as const,
                          })),
                        ]}
                        onChange={(value) => updateAction(index, { targetDataSourceId: value })}
                      />
                      {!databaseId ? (
                        <span className="small">Select a database above to choose the target data source.</span>
                      ) : null}
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="label" htmlFor={index === 0 ? "atm-record-title" : `atm-record-title-${index}`}>
                        Record title
                      </label>
                      <input
                        id={index === 0 ? "atm-record-title" : `atm-record-title-${index}`}
                        className="input"
                        aria-label={`Record title ${index + 1}`}
                        value={action.recordTitle}
                        onChange={(event) => updateAction(index, { recordTitle: event.target.value })}
                      />
                    </div>
                  </>
                ) : null}
                {["send_notification", "add_comment", "run_ai"].includes(action.type) ? (
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="label" htmlFor={index === 0 ? "atm-msg" : `atm-msg-${index}`}>
                      {action.type === "run_ai" ? "Prompt" : "Message"}
                    </label>
                    <textarea
                      id={index === 0 ? "atm-msg" : `atm-msg-${index}`}
                      className="textarea"
                      aria-label={`Message ${index + 1}`}
                      value={action.message}
                      onChange={(event) => updateAction(index, { message: event.target.value })}
                    />
                  </div>
                ) : null}
                {["send_webhook", "open_url"].includes(action.type) ? (
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="label" htmlFor={index === 0 ? "atm-url" : `atm-url-${index}`}>
                      URL
                    </label>
                    <input
                      id={index === 0 ? "atm-url" : `atm-url-${index}`}
                      className="input"
                      aria-label={`URL ${index + 1}`}
                      value={action.url}
                      onChange={(event) => updateAction(index, { url: event.target.value })}
                      placeholder="https://…"
                    />
                  </div>
                ) : null}
              </section>
            ))}
            <div className="row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setActions((current) => [...current, emptyAutomationAction()])}
              >
                <Icon name="plus" size={13} /> Add action
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export function CalendarPage(props: { workspaceId: string }) {
  const { notify } = useToast();
  const { weekStartsOn } = useUserAppPreferences();
  const confirm = useConfirm();
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const from = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1).toISOString();
  const to = new Date(cursor.getFullYear(), cursor.getMonth() + 2, 0).toISOString();
  type CalendarEvent = {
    id: string;
    title: string;
    description: string;
    startAt: string;
    endAt: string;
    allDay: boolean;
    provider: string;
    location?: string | null;
    timezone?: string;
    pageId?: string | null;
    calendarId?: string | null;
  };
  type CalendarInfo = {
    id: string;
    provider: string;
    externalId: string;
    name: string;
    color: string;
    primary: boolean;
    visible: boolean;
  };
  type CalendarAccount = { id: string; provider: string; email: string; status: string };
  const data = useLoad<{
    events: CalendarEvent[];
    calendars: CalendarInfo[];
    accounts: CalendarAccount[];
    items: Array<{
      id: string;
      source: string;
      title: string;
      startAt: string;
      endAt: string;
      pageId: string | null;
      databaseId?: string;
      recordId?: string;
    }>;
    connections: Array<{ provider: string; status: string; name: string }>;
  }>(`/api/workspaces/${props.workspaceId}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [eventEditor, setEventEditor] = useState<{ mode: "create" } | { mode: "edit"; event: CalendarEvent } | null>(
    null,
  );
  const [eventTitle, setEventTitle] = useState("");
  const [eventLocation, setEventLocation] = useState("");
  const [startAt, setStartAt] = useState("");
  const [endAt, setEndAt] = useState("");
  const [eventDescription, setEventDescription] = useState("");
  const [eventCalendarId, setEventCalendarId] = useState("");
  const [savingEvent, setSavingEvent] = useState(false);
  const [calendarModalOpen, setCalendarModalOpen] = useState(false);
  const [calendarName, setCalendarName] = useState("");
  const [calendarColor, setCalendarColor] = useState("#2352D8");
  const [savingCalendar, setSavingCalendar] = useState(false);
  const [calendarVisibilityOverrides, setCalendarVisibilityOverrides] = useState<Record<string, boolean>>({});
  const CALENDAR_COLORS = [
    { value: "#2352D8", label: "Blue" },
    { value: "#0F9D58", label: "Green" },
    { value: "#E37400", label: "Orange" },
    { value: "#7B3FBF", label: "Purple" },
    { value: "#C5221F", label: "Red" },
    { value: "#0E8A7D", label: "Teal" },
    { value: "#B8346A", label: "Pink" },
    { value: "#5F6368", label: "Gray" },
  ];
  const localCalendars = (data.data?.calendars ?? []).filter((calendar) => calendar.provider === "local");
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const startOffset = (new Date(year, month, 1).getDay() - weekStartsOn + 7) % 7;
  const cells = Array.from({ length: 42 }, (_, index) => new Date(year, month, 1 - startOffset + index));
  type CalendarEntry = {
    id: string;
    title: string;
    kind: "event" | "db";
    startAt: string;
    endAt?: string;
    event?: CalendarEvent;
    pageId?: string | null;
    databaseId?: string;
    recordId?: string;
  };
  const byDate = new Map<string, CalendarEntry[]>();
  for (const event of data.data?.events ?? []) {
    const key = event.startAt.slice(0, 10);
    byDate.set(key, [
      ...(byDate.get(key) ?? []),
      { id: event.id, title: event.title, kind: "event", startAt: event.startAt, endAt: event.endAt, event },
    ]);
  }
  for (const item of data.data?.items ?? []) {
    const key = item.startAt.slice(0, 10);
    byDate.set(key, [
      ...(byDate.get(key) ?? []),
      {
        id: item.id,
        title: item.title,
        kind: "db",
        startAt: item.startAt,
        endAt: item.endAt,
        pageId: item.pageId,
        databaseId: item.databaseId,
        recordId: item.recordId,
      },
    ]);
  }
  const selectedEvent = selectedEventId
    ? ((data.data?.events ?? []).find((event) => event.id === selectedEventId) ?? null)
    : null;
  const selectedEventCalendar = selectedEvent
    ? (data.data?.calendars ?? []).find((calendar) => calendar.id === selectedEvent.calendarId)
    : undefined;
  function pad(value: number): string {
    return String(value).padStart(2, "0");
  }
  function toLocalDateTimeInput(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  function formatEventRange(startIso: string, endIso: string): string {
    const start = new Date(startIso);
    const end = new Date(endIso);
    if (Number.isNaN(start.getTime())) return startIso;
    const dateLabel = start.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    const timeOptions: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
    if (Number.isNaN(end.getTime())) return `${dateLabel} · ${start.toLocaleTimeString("en-US", timeOptions)}`;
    const sameDay = start.toDateString() === end.toDateString();
    if (sameDay) {
      return `${dateLabel} · ${start.toLocaleTimeString("en-US", timeOptions)} - ${end.toLocaleTimeString("en-US", timeOptions)}`;
    }
    return `${start.toLocaleString("en-US", { ...timeOptions, month: "short", day: "numeric", year: "numeric" })} - ${end.toLocaleString("en-US", { ...timeOptions, month: "short", day: "numeric", year: "numeric" })}`;
  }
  function defaultLocalCalendarId(): string {
    return (localCalendars.find((calendar) => calendar.visible) ?? localCalendars[0])?.id ?? "";
  }
  function openCreateEvent() {
    setEventTitle("");
    setEventLocation("");
    setStartAt("");
    setEndAt("");
    setEventDescription("");
    setEventCalendarId(defaultLocalCalendarId());
    setEventEditor({ mode: "create" });
  }
  function openEditEvent(event: CalendarEvent) {
    setSelectedEventId(null);
    setEventTitle(event.title);
    setEventLocation(event.location ?? "");
    setStartAt(toLocalDateTimeInput(event.startAt));
    setEndAt(toLocalDateTimeInput(event.endAt));
    setEventDescription(event.description ?? "");
    setEventCalendarId(event.calendarId ?? defaultLocalCalendarId());
    setEventEditor({ mode: "edit", event });
  }
  function isCalendarVisible(calendar: CalendarInfo): boolean {
    return calendarVisibilityOverrides[calendar.id] ?? calendar.visible;
  }
  async function toggleCalendarVisibility(calendar: CalendarInfo) {
    const nextVisible = !isCalendarVisible(calendar);
    setCalendarVisibilityOverrides((current) => ({ ...current, [calendar.id]: nextVisible }));
    try {
      await retryRequest(() =>
        api.patch(`/api/workspaces/${props.workspaceId}/calendars/${calendar.id}`, {
          visible: nextVisible,
        }),
      );
      notify(nextVisible ? `${calendar.name} shown.` : `${calendar.name} hidden.`);
      await data.reload();
    } catch (caught) {
      setCalendarVisibilityOverrides((current) => ({ ...current, [calendar.id]: !nextVisible }));
      notify(errorMessage(caught), "error");
    }
  }
  async function deleteCalendar(calendar: CalendarInfo) {
    const approved = await confirm({
      title: "Delete calendar",
      message: `Delete "${calendar.name}" and its events? This cannot be undone.`,
      confirmLabel: "Delete calendar",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/workspaces/${props.workspaceId}/calendars/${calendar.id}`);
      notify("Calendar deleted.");
      await data.reload();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function addCalendar() {
    if (!calendarName.trim() || savingCalendar) return;
    setSavingCalendar(true);
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/calendars`, {
        name: calendarName.trim(),
        color: calendarColor,
      });
      setCalendarModalOpen(false);
      notify("Calendar added.");
      await data.reload();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSavingCalendar(false);
    }
  }
  async function disconnectCalendarAccount(account: CalendarAccount) {
    const approved = await confirm({
      title: "Disconnect account",
      message: `Disconnect ${account.email} from Lume? Google Calendar events stay until the next sync.`,
      confirmLabel: "Disconnect account",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/oauth-connections/${account.id}`);
      notify("Google account disconnected.");
      await data.reload();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function saveEvent() {
    if (!eventEditor || !eventTitle.trim() || !startAt || savingEvent) return;
    const startIso = new Date(startAt).toISOString();
    const endIso = new Date(endAt || startAt).toISOString();
    if (new Date(endIso).getTime() < new Date(startIso).getTime()) {
      notify("End must be the same as or after the start.", "error");
      return;
    }
    setSavingEvent(true);
    try {
      if (eventEditor.mode === "create") {
        await api.post(`/api/workspaces/${props.workspaceId}/calendar/events`, {
          title: eventTitle.trim(),
          description: eventDescription,
          startAt: startIso,
          endAt: endIso,
          allDay: false,
          location: eventLocation.trim() || undefined,
          calendarId: eventCalendarId || undefined,
        });
        notify("Event created.");
      } else {
        await api.patch(`/api/calendar/events/${eventEditor.event.id}`, {
          title: eventTitle.trim(),
          description: eventDescription,
          startAt: startIso,
          endAt: endIso,
          location: eventLocation.trim() || null,
          calendarId: eventCalendarId || null,
        });
        notify("Event updated.");
      }
      setEventEditor(null);
      await data.reload();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSavingEvent(false);
    }
  }
  async function deleteEvent(event: CalendarEvent) {
    const approved = await confirm({
      title: "Delete event",
      message: `Delete event "${event.title}"? This cannot be undone.`,
      confirmLabel: "Delete event",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/calendar/events/${event.id}`);
      setSelectedEventId(null);
      await data.reload();
      notify("Event deleted.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Calendar</h1>
          <p className="page-subtitle">Events, database records with dates and your Google Calendar.</p>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Previous month"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
          >
            <Icon name="chevron-left" size={14} />
          </button>
          <strong>{cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</strong>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Next month"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
          >
            <Icon name="chevron-right" size={14} />
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={openCreateEvent}>
            <Icon name="plus" size={14} /> Event
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              window.location.href = `/api/oauth/google/start?workspaceId=${encodeURIComponent(props.workspaceId)}&returnTo=${encodeURIComponent("/app/calendar")}`;
            }}
          >
            <Icon name="plug" size={14} /> Connect Google
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Sync Google Calendar"
            onClick={async () => {
              try {
                const result = await api.post<{ synced: number; removed?: number }>(
                  `/api/workspaces/${props.workspaceId}/calendar/google/sync`,
                  { from, to },
                );
                notify(
                  `Google Calendar synced (${result.synced} events${result.removed ? `, ${result.removed} removed` : ""}).`,
                );
                await data.reload();
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            <Icon name="refresh" size={14} /> Sync Google
          </button>
          <a
            className="btn btn-sm"
            href={`/api/workspaces/${props.workspaceId}/calendar.ics`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Export .ics
          </a>
        </div>
      </div>
      {data.error ? <ErrorBanner message={data.error} /> : null}
      <section className="card calendar-visibility-card" aria-label="Calendar visibility">
        <div className="row-between" style={{ gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <div>
            <h2 style={{ fontSize: "var(--text-lg)", margin: 0 }}>Visibility</h2>
            <p className="small muted" style={{ margin: "2px 0 0" }}>
              {data.data?.accounts.length
                ? `Connected account: ${data.data.accounts.map((account) => account.email).join(", ")}`
                : "Local calendars and Google Calendar visibility."}
            </p>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            {(data.data?.accounts ?? []).map((account) => (
              <button
                key={account.id}
                type="button"
                className="btn btn-sm"
                aria-label={`Disconnect ${account.email}`}
                onClick={() => void disconnectCalendarAccount(account)}
              >
                <Icon name="log-out" size={13} /> Disconnect account
              </button>
            ))}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setCalendarName("");
                setCalendarColor("#2352D8");
                setCalendarModalOpen(true);
              }}
            >
              <Icon name="plus" size={13} /> Add calendar
            </button>
          </div>
        </div>
        <div className="calendar-visibility-list">
          {(data.data?.calendars ?? []).map((calendar) => (
            <div key={calendar.id} className="calendar-visibility-row">
              <span className="calendar-color-dot" style={{ background: calendar.color }} aria-hidden="true" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>{calendar.name}</strong>
                <div className="small muted">
                  {calendar.provider === "google" ? "Google Calendar" : "Local calendar"}
                  {calendar.primary ? " · Primary" : ""}
                </div>
              </div>
              <label className="checkbox-row calendar-visible-toggle">
                <input
                  type="checkbox"
                  checked={isCalendarVisible(calendar)}
                  aria-label={`Show ${calendar.name}`}
                  onChange={() => void toggleCalendarVisibility(calendar)}
                />
                Show
              </label>
              {calendar.provider === "local" && !calendar.primary ? (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  aria-label={`Delete ${calendar.name}`}
                  onClick={() => void deleteCalendar(calendar)}
                >
                  <Icon name="trash" size={13} /> Delete
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </section>
      <div className="calendar-grid" role="grid" aria-label="Monthly calendar">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
          .map((_, index, days) => days[(index + weekStartsOn) % 7])
          .map((day) => (
            <div key={day} className="calendar-weekday">
              {day}
            </div>
          ))}
        {cells.map((date) => {
          const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
          return (
            <div key={iso} className={`calendar-cell${date.getMonth() === month ? "" : " other-month"}`}>
              <div>{date.getDate()}</div>
              {(byDate.get(iso) ?? []).map((entry) => (
                <button
                  key={`${entry.kind}:${entry.id}`}
                  type="button"
                  className={`calendar-event${entry.kind === "db" ? " event-db" : ""}`}
                  title={
                    entry.kind === "event"
                      ? `${entry.title} · ${formatEventRange(entry.startAt, entry.endAt ?? entry.startAt)}`
                      : `${entry.title} · database record`
                  }
                  onClick={() => {
                    if (entry.kind === "event" && entry.event) {
                      setSelectedEventId(entry.event.id);
                    } else if (entry.databaseId && entry.recordId) {
                      navigate(`/app/db/${entry.databaseId}?record=${encodeURIComponent(entry.recordId)}`);
                    } else if (entry.databaseId) {
                      navigate(`/app/db/${entry.databaseId}`);
                    } else if (entry.pageId) {
                      navigate(`/app/page/${entry.pageId}`);
                    } else {
                      void data.reload();
                    }
                  }}
                >
                  {entry.title}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <p className="small" style={{ marginTop: 10 }}>
        Calendar connections:{" "}
        {(data.data?.connections ?? []).map((connection) => `${connection.name} (${connection.status})`).join(", ") ||
          "No calendar connected yet. Use Connect Google above."}{" "}
        Green items come from databases; click a database item to open its page.
      </p>
      {selectedEvent ? (
        <Modal
          title="Event details"
          onClose={() => setSelectedEventId(null)}
          footer={
            <>
              <button type="button" className="btn btn-sm btn-danger" onClick={() => void deleteEvent(selectedEvent)}>
                Delete event
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedEventId(null)}>
                Close
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => openEditEvent(selectedEvent)}>
                Edit event
              </button>
            </>
          }
        >
          <div className="stack">
            <h3 style={{ margin: 0 }}>{selectedEvent.title}</h3>
            <p className="small" style={{ margin: 0 }}>
              <Icon name="calendar" size={13} /> {formatEventRange(selectedEvent.startAt, selectedEvent.endAt)}
            </p>
            {selectedEventCalendar ? (
              <p className="small" style={{ margin: 0 }}>
                <span
                  className="calendar-color-dot"
                  style={{ background: selectedEventCalendar.color, display: "inline-block", marginRight: 6 }}
                  aria-hidden="true"
                />
                Calendar: {selectedEventCalendar.name}
              </p>
            ) : null}
            {selectedEvent.location ? (
              <p className="small" style={{ margin: 0 }}>
                Location: {selectedEvent.location}
              </p>
            ) : null}
            {selectedEvent.description ? (
              <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{selectedEvent.description}</p>
            ) : (
              <p className="small muted" style={{ margin: 0 }}>
                No description.
              </p>
            )}
            {selectedEvent.pageId ? (
              <Link to={`/app/page/${selectedEvent.pageId}`} onClick={() => setSelectedEventId(null)}>
                Open linked page
              </Link>
            ) : null}
          </div>
        </Modal>
      ) : null}
      {eventEditor ? (
        <Modal
          title={eventEditor.mode === "create" ? "New event" : "Edit event"}
          onClose={() => setEventEditor(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEventEditor(null)} disabled={savingEvent}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!eventTitle.trim() || !startAt || savingEvent}
                onClick={() => void saveEvent()}
              >
                {eventEditor.mode === "create" ? "Create event" : savingEvent ? "Saving..." : "Save changes"}
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="cal-calendar">
              Calendar
            </label>
            <SelectMenu
              id="cal-calendar"
              value={eventCalendarId}
              ariaLabel="Calendar"
              options={localCalendars.map((calendar) => ({
                value: calendar.id,
                label: calendar.name,
                icon: "calendar",
              }))}
              onChange={setEventCalendarId}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="cal-title">
              Title
            </label>
            <input
              id="cal-title"
              className="input"
              value={eventTitle}
              onChange={(event) => setEventTitle(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="cal-location">
              Location
            </label>
            <input
              id="cal-location"
              className="input"
              placeholder="Optional place or meeting link"
              value={eventLocation}
              onChange={(event) => setEventLocation(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="cal-start">
              Start
            </label>
            <DateTimeField id="cal-start" value={startAt} onChange={setStartAt} ariaLabel="Start" />
          </div>
          <div className="field">
            <label className="label" htmlFor="cal-end">
              End
            </label>
            <DateTimeField id="cal-end" value={endAt} onChange={setEndAt} ariaLabel="End" />
          </div>
          <div className="field">
            <label className="label" htmlFor="cal-desc">
              Description
            </label>
            <textarea
              id="cal-desc"
              className="textarea"
              value={eventDescription}
              onChange={(event) => setEventDescription(event.target.value)}
            />
          </div>
        </Modal>
      ) : null}
      {calendarModalOpen ? (
        <Modal
          title="Add calendar"
          onClose={() => setCalendarModalOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCalendarModalOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!calendarName.trim() || savingCalendar}
                onClick={() => void addCalendar()}
              >
                {savingCalendar ? "Adding..." : "Create calendar"}
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="cal-new-name">
              Name
            </label>
            <input
              id="cal-new-name"
              className="input"
              placeholder="e.g. Work"
              value={calendarName}
              onChange={(event) => setCalendarName(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="cal-new-color">
              Color
            </label>
            <SelectMenu
              id="cal-new-color"
              value={calendarColor}
              ariaLabel="Color"
              options={CALENDAR_COLORS}
              onChange={setCalendarColor}
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
