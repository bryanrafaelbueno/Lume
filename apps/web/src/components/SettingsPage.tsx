import {
  AI_ASSISTANT_ICON_LABELS,
  AI_ASSISTANT_ICONS,
  AI_ASSISTANT_INSTRUCTION_PRESETS,
  AI_ASSISTANT_INSTRUCTION_TEMPLATES,
  type DateMentionFormat,
  effectiveAiModel,
  isModelAllowed,
  normalizeDateMentionFormat,
} from "@lume/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate, useLocale } from "../i18n";
import { Link, navigate, useLocation } from "../navigation";
import { type ThemePreference, themeFallbackFromUser, useThemePreference } from "../theme";
import type { PageSummary, UserSummary, Workspace } from "../types";
import {
  detectDeviceTimezone,
  normalizeAiFollowUp,
  normalizeNumberFormat,
  setUserAppPreferences,
} from "../userPreferences";
import { AccessRequestsPanel } from "./AccessRequestsPanel";
import type { CurrentUser } from "./Auth";
import { ConnectionsPanel } from "./ConnectionsPanel";
import { ContactsPanel } from "./ContactsPanel";
import { EmojiSettingsPanel } from "./EmojiSettingsPanel";
import { Icon, type IconName, PageIcon } from "./Icon";
import { IconPicker } from "./IconPicker";
import { NotificationChannelsPanel } from "./NotificationChannelsPanel";
import { NotificationPreferencesPanel } from "./NotificationPreferencesPanel";
import { PersonHoverCard } from "./PersonHoverCard";
import { PublicPagesPanel } from "./PublicPagesPanel";
import { SelectMenu } from "./SelectMenu";
import {
  Avatar,
  EmptyState,
  ErrorBanner,
  errorMessage,
  IconHeading,
  LoadingBlock,
  Modal,
  Spinner,
  useConfirm,
  usePrompt,
  useToast,
} from "./ui";

interface SettingsTabDef {
  id: string;
  label: string;
  icon: IconName;
  keywords: string[];
}

const TAB_GROUPS: Array<{ id: string; label: string; tabs: SettingsTabDef[] }> = [
  {
    id: "account",
    label: "Account",
    tabs: [
      {
        id: "profile",
        label: "Profile and account",
        icon: "user",
        keywords: [
          "profile",
          "account",
          "avatar",
          "name",
          "timezone",
          "week",
          "startup",
          "password",
          "mfa",
          "two-factor",
          "sessions",
          "security",
          "email",
        ],
      },
      {
        id: "notifications",
        label: "Notifications",
        icon: "bell",
        keywords: ["alerts", "inbox", "comments", "mentions", "sharing", "reminders", "invitations"],
      },
    ],
  },
  {
    id: "workspace",
    label: "Workspace",
    tabs: [
      {
        id: "workspace",
        label: "Workspace",
        icon: "settings",
        keywords: [
          "general",
          "name",
          "icon",
          "domains",
          "auto-join",
          "policies",
          "search",
          "danger",
          "leave",
          "delete",
        ],
      },
      {
        id: "emojis",
        label: "Emoji",
        icon: "smile",
        keywords: ["custom emoji", "icons", "stickers", "workspace emojis"],
      },
      {
        id: "members",
        label: "Members and invitations",
        icon: "user-plus",
        keywords: ["people", "invite", "roles", "guests", "permissions", "contacts", "contact import"],
      },
      {
        id: "requests",
        label: "Access requests",
        icon: "inbox",
        keywords: ["permissions", "approve", "reject", "private pages"],
      },
      {
        id: "teamspaces",
        label: "Teamspaces",
        icon: "building",
        keywords: ["team", "spaces", "default", "privacy"],
      },
      {
        id: "groups",
        label: "Groups",
        icon: "users",
        keywords: ["teams", "members", "collaboration"],
      },
      {
        id: "importexport",
        label: "Import and export",
        icon: "download",
        keywords: [
          "markdown",
          "html",
          "csv",
          "txt",
          "json",
          "zip",
          "backup",
          "pdf",
          "docx",
          "epub",
          "enex",
          "trello",
          "evernote",
        ],
      },
    ],
  },
  {
    id: "features",
    label: "Features",
    tabs: [
      {
        id: "ai",
        label: "AI",
        icon: "sparkles",
        keywords: ["lume ai", "provider", "openai", "anthropic", "ollama", "transcription", "audio", "meeting"],
      },
      {
        id: "meetings",
        label: "Meeting notes",
        icon: "video",
        keywords: ["notetaker", "meeting", "transcript", "audio", "consent", "database"],
      },
      {
        id: "connections",
        label: "Connections",
        icon: "plug",
        keywords: ["integrations", "oauth", "github", "google", "figma", "zendesk", "mcp", "connectors"],
      },
      {
        id: "public-pages",
        label: "Public pages",
        icon: "globe",
        keywords: ["sites", "forms", "shared chats", "links", "publish"],
      },
    ],
  },
  {
    id: "about",
    label: "About",
    tabs: [
      {
        id: "about",
        label: "About",
        icon: "info",
        keywords: ["version", "license", "lume", "open source"],
      },
    ],
  },
];

const TABS = TAB_GROUPS.flatMap((group) => group.tabs);

function SaveSettingsBar(props: { disabled?: boolean; onClick: () => void }) {
  return (
    <div className="settings-save-bar">
      <button type="button" className="btn btn-primary" disabled={props.disabled} onClick={props.onClick}>
        <Icon name="check" size={14} /> Save settings
      </button>
    </div>
  );
}

export function SettingsPage(props: {
  workspaceId: string;
  workspace: Workspace;
  user: CurrentUser;
  onUserUpdate: (user: CurrentUser) => void;
  onWorkspaceUpdate: (workspace: Workspace) => void;
  onChanged: () => void;
}) {
  const { t } = useLocale();
  const location = useLocation();
  const requestedTab = new URLSearchParams(location.search).get("tab");
  const resolvedTab = TABS.some((item) => item.id === requestedTab) ? requestedTab! : "profile";
  const [tab, setTab] = useState<string>(resolvedTab);
  useEffect(() => {
    setTab(resolvedTab);
  }, [resolvedTab]);
  const [search, setSearch] = useState("");
  const normalizedSearch = search.trim().toLowerCase();
  const visibleGroups = useMemo(() => {
    return TAB_GROUPS.map((group) => ({
      ...group,
      tabs: group.tabs.filter((item) => {
        if (!normalizedSearch) return true;
        return [item.label, ...item.keywords].some((term) => term.toLowerCase().includes(normalizedSearch));
      }),
    })).filter((group) => group.tabs.length > 0);
  }, [normalizedSearch]);
  const firstSearchMatch = visibleGroups[0]?.tabs[0];

  function selectTab(next: string) {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    navigate(`${url.pathname}${url.search}${url.hash}`, true);
  }

  function chooseTab(next: string) {
    selectTab(next);
    setSearch("");
  }

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <IconHeading as="h1" icon="settings" size={22}>
            {t("settings.title")}
          </IconHeading>
          <p className="page-subtitle">Account, workspace, members, and data.</p>
        </div>
      </div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <div className="settings-nav-search">
            <Icon name="search" size={14} />
            <input
              type="text"
              className="input input-sm settings-nav-search-input"
              placeholder="Search settings"
              aria-label="Search settings"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && firstSearchMatch) {
                  event.preventDefault();
                  chooseTab(firstSearchMatch.id);
                } else if (event.key === "Escape" && search) {
                  event.stopPropagation();
                  setSearch("");
                }
              }}
            />
            {search ? (
              <button
                type="button"
                className="icon-btn settings-nav-search-clear"
                aria-label="Clear settings search"
                onClick={() => setSearch("")}
              >
                <Icon name="x" size={12} />
              </button>
            ) : null}
          </div>
          {visibleGroups.map((group) => (
            <div key={group.id} className="settings-nav-group" role="group" aria-label={group.label}>
              <div className="settings-nav-group-label">{group.label}</div>
              {group.tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={tab === item.id ? "active" : ""}
                  aria-current={tab === item.id ? "page" : undefined}
                  onClick={() => chooseTab(item.id)}
                >
                  <Icon name={item.icon} size={15} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          ))}
          {visibleGroups.length === 0 ? (
            <div className="settings-nav-empty" role="status">
              <Icon name="search" size={15} />
              <span>No settings match &quot;{search.trim()}&quot;.</span>
            </div>
          ) : null}
        </nav>
        <div className="settings-content">
          {tab === "profile" ? (
            <ProfileTab workspaceId={props.workspaceId} user={props.user} onUserUpdate={props.onUserUpdate} />
          ) : null}
          {tab === "notifications" ? (
            <div className="stack">
              <NotificationPreferencesPanel
                user={props.user}
                workspaceSettings={props.workspace.settings}
                onUserUpdate={props.onUserUpdate}
              />
              {["owner", "admin"].includes(props.workspace.role ?? "") ? (
                <NotificationChannelsPanel workspaceId={props.workspaceId} />
              ) : null}
            </div>
          ) : null}
          {tab === "workspace" ? (
            <WorkspaceTab
              workspace={props.workspace}
              workspaceId={props.workspaceId}
              onWorkspaceUpdate={props.onWorkspaceUpdate}
            />
          ) : null}
          {tab === "emojis" ? <EmojiSettingsPanel workspaceId={props.workspaceId} /> : null}
          {tab === "members" ? (
            <MembersTab
              workspaceId={props.workspaceId}
              workspaceName={props.workspace.name}
              canManage={["owner", "admin"].includes(props.workspace.role ?? "")}
            />
          ) : null}
          {tab === "requests" ? <AccessRequestsPanel workspaceId={props.workspaceId} /> : null}
          {tab === "teamspaces" ? <TeamspacesTab workspaceId={props.workspaceId} /> : null}
          {tab === "groups" ? <GroupsTab workspaceId={props.workspaceId} /> : null}
          {tab === "importexport" ? (
            <ImportExportTab workspaceId={props.workspaceId} onChanged={props.onChanged} />
          ) : null}
          {tab === "ai" ? (
            <AiSettingsTab
              workspaceId={props.workspaceId}
              workspace={props.workspace}
              user={props.user}
              onUserUpdate={props.onUserUpdate}
              onWorkspaceUpdate={props.onWorkspaceUpdate}
            />
          ) : null}
          {tab === "meetings" ? (
            <MeetingNotesSettingsTab
              workspaceId={props.workspaceId}
              workspace={props.workspace}
              onWorkspaceUpdate={props.onWorkspaceUpdate}
            />
          ) : null}
          {tab === "connections" ? (
            <ConnectionsPanel
              workspaceId={props.workspaceId}
              canManage={["owner", "admin"].includes(props.workspace.role ?? "")}
            />
          ) : null}
          {tab === "public-pages" ? (
            <PublicPagesPanel
              workspaceId={props.workspaceId}
              canManage={["owner", "admin"].includes(props.workspace.role ?? "")}
            />
          ) : null}
          {tab === "about" ? <AboutTab /> : null}
        </div>
      </div>
    </div>
  );
}

function MeetingNotesSettingsTab(props: {
  workspaceId: string;
  workspace: Workspace;
  onWorkspaceUpdate: (workspace: Workspace) => void;
}) {
  const { notify } = useToast();
  const [enabled, setEnabled] = useState(props.workspace.settings?.meetingsEnabled !== false);
  const [defaultDatabaseId, setDefaultDatabaseId] = useState(
    typeof props.workspace.settings?.defaultMeetingDatabaseId === "string"
      ? props.workspace.settings.defaultMeetingDatabaseId
      : "",
  );
  const [databases, setDatabases] = useState<Array<{ id: string; name: string }>>([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setEnabled(props.workspace.settings?.meetingsEnabled !== false);
    setDefaultDatabaseId(
      typeof props.workspace.settings?.defaultMeetingDatabaseId === "string"
        ? props.workspace.settings.defaultMeetingDatabaseId
        : "",
    );
  }, [props.workspace]);
  useEffect(() => {
    api
      .get<{ databases: Array<{ id: string; name: string }> }>(`/api/workspaces/${props.workspaceId}/databases`)
      .then((result) => setDatabases(result.databases.map((database) => ({ id: database.id, name: database.name }))))
      .catch(() => undefined);
  }, [props.workspaceId]);
  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const result = await api.patch<{ workspace: Workspace }>(`/api/workspaces/${props.workspaceId}`, {
        settings: {
          meetingsEnabled: enabled,
          defaultMeetingDatabaseId: defaultDatabaseId || null,
        },
      });
      props.onWorkspaceUpdate(result.workspace);
      notify("Meeting notes settings saved.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="stack">
      <div>
        <IconHeading icon="video" style={{ fontSize: "var(--text-xl)", margin: "0 0 4px" }}>
          Meeting notes
        </IconHeading>
        <p className="small" style={{ margin: 0 }}>
          Manage meeting notes for everyone in this workspace and choose where new notes are stored.
        </p>
      </div>
      <section className="card stack">
        <IconHeading as="h3" icon="settings" size={16} style={{ margin: 0 }}>
          Workspace settings
        </IconHeading>
        <label className="notification-pref-row">
          <span className="notification-pref-copy">
            <strong>Enable meeting notes in this workspace</strong>
            <span className="small muted">
              Allow everyone in this workspace to create meeting notes from transcripts or audio.
            </span>
          </span>
          <input
            type="checkbox"
            aria-label="Enable meeting notes in this workspace"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
        </label>
        <div className="field">
          <label className="label" htmlFor="meeting-default-database">
            Default meetings database
          </label>
          <SelectMenu
            id="meeting-default-database"
            value={defaultDatabaseId}
            ariaLabel="Default meetings database"
            options={[
              { value: "", label: "No default database", icon: "file-text" },
              ...databases.map((database) => ({
                value: database.id,
                label: database.name,
                icon: "database" as const,
              })),
            ]}
            onChange={setDefaultDatabaseId}
          />
          <p className="small muted" style={{ marginTop: 4 }}>
            New meeting notes are created as records in this database for all members. Leave empty to create standalone
            pages.
          </p>
        </div>
        <div className="settings-save-bar">
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
            {saving ? <Spinner /> : <Icon name="check" size={14} />} Save meeting notes settings
          </button>
        </div>
      </section>
    </div>
  );
}

function ProfileTab(props: { workspaceId: string; user: CurrentUser; onUserUpdate: (user: CurrentUser) => void }) {
  const { notify } = useToast();
  const [name, setName] = useState(props.user.name);
  const [timezone, setTimezone] = useState(props.user.timezone || "UTC");
  const [autoTimezone, setAutoTimezone] = useState(props.user.autoTimezone === true);
  const [weekStartsOn, setWeekStartsOn] = useState<0 | 1>(props.user.weekStartsOn === 1 ? 1 : 0);
  const [startupPage, setStartupPage] = useState<"last" | "home">(props.user.startupPage === "home" ? "home" : "last");
  const [enterForNewLine, setEnterForNewLine] = useState(props.user.enterForNewLine === true);
  const [dateFormat, setDateFormat] = useState<DateMentionFormat>(normalizeDateMentionFormat(props.user.dateFormat));
  const [numberFormat, setNumberFormat] = useState<"default" | "comma" | "dot">(
    normalizeNumberFormat(props.user.numberFormat),
  );
  const [showTextDirection, setShowTextDirection] = useState(props.user.showTextDirection === true);
  const [aiFollowUp, setAiFollowUp] = useState<"automatic" | "steer" | "queue">(
    normalizeAiFollowUp(props.user.aiFollowUp),
  );
  const [profileDiscoverable, setProfileDiscoverable] = useState(props.user.profileDiscoverable !== false);
  const { preference: themePreference, setPreference: setThemePreference } = useThemePreference(
    themeFallbackFromUser(props.user.theme),
  );
  const [avatarIcon, setAvatarIcon] = useState<string | null>(props.user.avatarIcon ?? null);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUrl: string; qrDataUrl?: string | null } | null>(
    null,
  );
  const [mfaCode, setMfaCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [sessions, setSessions] = useState<
    Array<{
      id: string;
      createdAt: string;
      ip: string | null;
      userAgent: string | null;
      current: boolean;
    }>
  >([]);
  const loadSessions = useCallback(async () => {
    try {
      setSessions((await api.get<{ sessions: typeof sessions }>("/api/auth/sessions")).sessions);
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);
  useEffect(() => {
    setAvatarIcon(props.user.avatarIcon ?? null);
  }, [props.user.avatarIcon]);
  useEffect(() => {
    setWeekStartsOn(props.user.weekStartsOn === 1 ? 1 : 0);
    setStartupPage(props.user.startupPage === "home" ? "home" : "last");
    setEnterForNewLine(props.user.enterForNewLine === true);
    setDateFormat(normalizeDateMentionFormat(props.user.dateFormat));
    setAutoTimezone(props.user.autoTimezone === true);
    setNumberFormat(normalizeNumberFormat(props.user.numberFormat));
    setShowTextDirection(props.user.showTextDirection === true);
    setAiFollowUp(normalizeAiFollowUp(props.user.aiFollowUp));
    setProfileDiscoverable(props.user.profileDiscoverable !== false);
  }, [
    props.user.weekStartsOn,
    props.user.startupPage,
    props.user.enterForNewLine,
    props.user.dateFormat,
    props.user.autoTimezone,
    props.user.numberFormat,
    props.user.showTextDirection,
    props.user.aiFollowUp,
    props.user.profileDiscoverable,
  ]);
  async function applyProfileIcon(value: string | null) {
    try {
      const result = await api.patch<{ user: CurrentUser }>("/api/users/me", { avatarIcon: value });
      setAvatarIcon(result.user.avatarIcon ?? null);
      props.onUserUpdate(result.user);
      notify(value ? "Profile icon updated." : "Profile icon reset.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function saveProfile() {
    try {
      const timezoneToSave = autoTimezone ? (detectDeviceTimezone() ?? timezone) : timezone;
      const result = await api.patch<{ user: CurrentUser }>("/api/users/me", {
        name,
        timezone: timezoneToSave,
        weekStartsOn,
        startupPage,
        enterForNewLine,
        dateFormat,
        autoTimezone,
        numberFormat,
        showTextDirection,
        aiFollowUp,
        profileDiscoverable,
      });
      setTimezone(result.user.timezone);
      setUserAppPreferences({
        weekStartsOn: result.user.weekStartsOn === 1 ? 1 : 0,
        startupPage: result.user.startupPage === "home" ? "home" : "last",
        enterForNewLine: result.user.enterForNewLine === true,
        dateFormat: normalizeDateMentionFormat(result.user.dateFormat),
        numberFormat: normalizeNumberFormat(result.user.numberFormat),
        showTextDirection: result.user.showTextDirection === true,
        aiFollowUp: normalizeAiFollowUp(result.user.aiFollowUp),
        profileDiscoverable: result.user.profileDiscoverable !== false,
      });
      props.onUserUpdate(result.user);
      notify("Profile updated.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <>
      <div className="stack">
        <section className="card">
          <IconHeading icon="user" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
            Profile
          </IconHeading>
          <div className="profile-icon-setting">
            <Avatar name={props.user.name} color={props.user.avatarColor} icon={avatarIcon} size={56} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>Profile icon</strong>
              <p className="small">
                Shown next to your name in the sidebar, comments, and presence. Choose a Lume icon, emoji, brand icon,
                or upload a custom image.
              </p>
            </div>
            <div className="row">
              <button type="button" className="btn" onClick={() => setIconPickerOpen(true)}>
                <Icon name="image" size={14} /> Change profile icon
              </button>
              {avatarIcon ? (
                <button type="button" className="btn btn-ghost" onClick={() => void applyProfileIcon(null)}>
                  <Icon name="refresh" size={14} /> Reset profile icon
                </button>
              ) : null}
            </div>
          </div>
          <div className="field">
            <label className="label" htmlFor="profile-name">
              Name
            </label>
            <input id="profile-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="profile-tz">
              Time zone (IANA)
            </label>
            <input
              id="profile-tz"
              className="input"
              value={timezone}
              disabled={autoTimezone}
              onChange={(event) => setTimezone(event.target.value)}
              placeholder="America/Sao_Paulo"
            />
            <label className="checkbox-row" style={{ marginTop: 8 }}>
              <input
                type="checkbox"
                checked={autoTimezone}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setAutoTimezone(checked);
                  if (checked) {
                    const detected = detectDeviceTimezone();
                    if (detected) setTimezone(detected);
                  }
                }}
              />
              Detect timezone automatically
            </label>
            <p className="small muted" style={{ marginTop: 4 }}>
              {autoTimezone
                ? `Using this device's timezone (${timezone}). Manual time zone is ignored while enabled.`
                : "Uses this device's timezone for reminders, notifications and dates when enabled."}
            </p>
          </div>
          <div className="field">
            <label className="label" htmlFor="profile-week-start">
              Start week on
            </label>
            <SelectMenu
              id="profile-week-start"
              value={String(weekStartsOn)}
              ariaLabel="Start week on"
              options={[
                { value: "0", label: "Sunday", icon: "calendar" },
                { value: "1", label: "Monday", icon: "calendar" },
              ]}
              onChange={(value) => setWeekStartsOn(value === "1" ? 1 : 0)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="profile-startup">
              Open at startup
            </label>
            <SelectMenu
              id="profile-startup"
              value={startupPage}
              ariaLabel="Open at startup"
              options={[
                { value: "last", label: "Last visited page", icon: "history" },
                { value: "home", label: "Home", icon: "home" },
              ]}
              onChange={(value) => setStartupPage(value === "home" ? "home" : "last")}
            />
            <p className="small muted" style={{ marginTop: 4 }}>
              Choose what opens when you go to /app or switch workspaces.
            </p>
          </div>
          <div className="field">
            <label className="label">Email</label>
            <div className="panel">{props.user.email}</div>
          </div>
        </section>
        <section className="card">
          <IconHeading icon="sliders" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
            Preferences
          </IconHeading>
          <div className="field">
            <label className="label" htmlFor="profile-theme">
              Theme
            </label>
            <SelectMenu
              id="profile-theme"
              value={themePreference}
              ariaLabel="Theme"
              options={[
                { value: "light", label: "Light", icon: "sun" },
                { value: "dark", label: "Dark", icon: "moon" },
                { value: "high", label: "High contrast", icon: "contrast" },
                { value: "system", label: "Use system setting", icon: "monitor" },
              ]}
              onChange={(value) => setThemePreference(value as ThemePreference)}
            />
            <p className="small muted" style={{ marginTop: 4 }}>
              Choose light, dark, high contrast or match this device. Applies immediately on this device.
            </p>
          </div>
          <div className="field">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={enterForNewLine}
                onChange={(event) => setEnterForNewLine(event.target.checked)}
              />
              Press Enter to add a new line
            </label>
            <p className="small muted" style={{ marginTop: 4 }}>
              Applies to Lume AI chat and comments. When enabled, use Ctrl/Cmd+Enter to send.
            </p>
          </div>
          <div className="field">
            <label className="label" htmlFor="profile-date-format">
              Date format for @date mentions
            </label>
            <SelectMenu
              id="profile-date-format"
              value={dateFormat}
              ariaLabel="Date format"
              options={[
                { value: "relative", label: "Relative (Today, Tomorrow)", icon: "calendar" },
                { value: "mdy", label: "Month day, year (Dec 25, 2026)", icon: "calendar" },
                { value: "dmy", label: "Day month, year (25 Dec 2026)", icon: "calendar" },
                { value: "ymd", label: "Year-month-day (2026-12-25)", icon: "calendar" },
              ]}
              onChange={(value) => setDateFormat(normalizeDateMentionFormat(value))}
            />
            <p className="small muted" style={{ marginTop: 4 }}>
              Sets how relative and custom dates appear when you insert an @date mention.
            </p>
          </div>
          <div className="field">
            <label className="label" htmlFor="profile-number-format">
              Number format
            </label>
            <SelectMenu
              id="profile-number-format"
              value={numberFormat}
              ariaLabel="Number format"
              options={[
                { value: "default", label: "Default", icon: "hash" },
                { value: "comma", label: "1,000,000.00", icon: "hash" },
                { value: "dot", label: "1.000.000,00", icon: "hash" },
              ]}
              onChange={(value) => setNumberFormat(normalizeNumberFormat(value))}
            />
            <p className="small muted" style={{ marginTop: 4 }}>
              Choose how numbers and currencies are formatted. Default uses the standard Lume display.
            </p>
          </div>
          <div className="field">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={showTextDirection}
                onChange={(event) => setShowTextDirection(event.target.checked)}
              />
              Always show text direction controls
            </label>
            <p className="small muted" style={{ marginTop: 4 }}>
              Show left-to-right and right-to-left controls in the block menu regardless of the page language.
            </p>
          </div>
          <div className="field">
            <label className="label" htmlFor="profile-ai-follow-up">
              AI follow-up messages
            </label>
            <SelectMenu
              id="profile-ai-follow-up"
              value={aiFollowUp}
              ariaLabel="AI follow-up messages"
              options={[
                { value: "automatic", label: "Automatic", icon: "sparkles" },
                { value: "steer", label: "Steer", icon: "send" },
                { value: "queue", label: "Queue", icon: "list" },
              ]}
              onChange={(value) => setAiFollowUp(normalizeAiFollowUp(value))}
            />
            <p className="small muted" style={{ marginTop: 4 }}>
              {aiFollowUp === "steer"
                ? "Sending a follow-up while Lume AI is working stops the current answer and steers it immediately."
                : aiFollowUp === "queue"
                  ? "Follow-ups sent while Lume AI is working are queued and sent after the current answer finishes."
                  : "Uses the default delivery: follow-ups wait until the current answer finishes."}
            </p>
          </div>
          <div className="field">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={profileDiscoverable}
                onChange={(event) => setProfileDiscoverable(event.target.checked)}
              />
              Profile discoverability
            </label>
            <p className="small muted" style={{ marginTop: 4 }}>
              When enabled, people who know your email can see your name and profile icon when inviting you to a
              workspace. Turn off to hide your profile from email lookups.
            </p>
          </div>
        </section>
        <section className="card">
          <IconHeading icon="shield" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
            Two-factor authentication (TOTP)
          </IconHeading>
          <p className="small" style={{ marginBottom: 8 }}>
            Status: {props.user.mfaEnabled ? "enabled" : "disabled"}.
          </p>
          {!props.user.mfaEnabled ? (
            <button
              type="button"
              className="btn"
              disabled={mfaBusy}
              onClick={async () => {
                setMfaBusy(true);
                try {
                  const setup = await api.post<{ secret: string; otpauthUrl: string; qrDataUrl?: string | null }>(
                    "/api/auth/mfa/setup",
                    {},
                  );
                  setMfaSetup(setup);
                  setMfaCode("");
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                } finally {
                  setMfaBusy(false);
                }
              }}
            >
              <Icon name="shield" size={14} /> {mfaBusy ? "Preparing…" : "Set up MFA"}
            </button>
          ) : (
            <div className="row">
              <input
                className="input"
                style={{ maxWidth: 160 }}
                inputMode="numeric"
                maxLength={6}
                placeholder="6-digit code"
                aria-label="MFA code to disable"
                value={mfaCode}
                onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, ""))}
              />
              <button
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  try {
                    await api.post("/api/auth/mfa/disable", { code: mfaCode });
                    props.onUserUpdate({ ...props.user, mfaEnabled: false });
                    notify("MFA disabled.");
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                <Icon name="unlock" size={14} /> Disable MFA
              </button>
            </div>
          )}
        </section>
        <section className="card">
          <IconHeading icon="lock" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
            Password
          </IconHeading>
          <div className="field">
            <label className="label" htmlFor="pwd-current">
              Current password
            </label>
            <input
              id="pwd-current"
              className="input"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="pwd-new">
              New password
            </label>
            <input
              id="pwd-new"
              className="input"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn"
            disabled={!currentPassword || !newPassword}
            onClick={async () => {
              try {
                await api.post("/api/users/me/password", { currentPassword, newPassword });
                setCurrentPassword("");
                setNewPassword("");
                notify("Password changed; other sessions were revoked.");
                await loadSessions();
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            <Icon name="lock" size={14} /> Change password
          </button>
        </section>
        <section className="card">
          <IconHeading icon="history" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
            Active sessions
          </IconHeading>
          <div className="stack">
            {sessions.map((session) => (
              <div key={session.id} className="item-row">
                <div style={{ flex: 1 }}>
                  <strong>{session.current ? "Current session" : "Session"}</strong>
                  <div className="small">
                    {session.ip ?? "Unknown IP"} · {formatDate(session.createdAt)}
                  </div>
                </div>
                {!session.current ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      await api.delete(`/api/auth/sessions/${session.id}`);
                      await loadSessions();
                    }}
                  >
                    <Icon name="x" size={13} /> Revoke
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </section>
        <SaveSettingsBar onClick={() => void saveProfile()} />
      </div>
      {iconPickerOpen ? (
        <IconPicker
          value={avatarIcon}
          title="Choose profile icon"
          workspaceId={props.workspaceId}
          onSelect={applyProfileIcon}
          onClose={() => setIconPickerOpen(false)}
        />
      ) : null}
      {mfaSetup ? (
        <Modal
          title="Set up two-factor authentication"
          className="mfa-setup-modal"
          onClose={() => {
            setMfaSetup(null);
            setMfaCode("");
          }}
          footer={
            <>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setMfaSetup(null);
                  setMfaCode("");
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={mfaCode.length !== 6 || mfaBusy}
                onClick={async () => {
                  setMfaBusy(true);
                  try {
                    await api.post("/api/auth/mfa/verify", { code: mfaCode });
                    props.onUserUpdate({ ...props.user, mfaEnabled: true });
                    setMfaSetup(null);
                    setMfaCode("");
                    notify("MFA enabled.");
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  } finally {
                    setMfaBusy(false);
                  }
                }}
              >
                {mfaBusy ? "Enabling…" : "Enable MFA"}
              </button>
            </>
          }
        >
          <div className="mfa-setup">
            {mfaSetup.qrDataUrl ? (
              <div className="mfa-qr">
                <img
                  src={mfaSetup.qrDataUrl}
                  alt="QR code for two-factor authentication setup"
                  width={200}
                  height={200}
                />
                <span className="small">Scan with your authenticator app</span>
              </div>
            ) : (
              <div className="mfa-qr mfa-qr-fallback">
                <span className="small">Add the secret key or setup URL below to your authenticator app.</span>
              </div>
            )}
            <div className="mfa-setup-details stack">
              <p className="small" style={{ margin: 0 }}>
                Scan the QR code with your authenticator app (Google Authenticator, 1Password, Authy, and similar), or
                add the key manually. Then enter the 6-digit code to enable two-factor authentication.
              </p>
              <div>
                <div className="row-between" style={{ marginBottom: 6 }}>
                  <label className="label" htmlFor="mfa-secret-code">
                    Secret key
                  </label>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(mfaSetup.secret).catch(() => undefined);
                        notify("Secret key copied.");
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    Copy key
                  </button>
                </div>
                <code id="mfa-secret-code" className="code-block mfa-secret-code">
                  {mfaSetup.secret}
                </code>
              </div>
              <div>
                <div className="row-between" style={{ marginBottom: 6 }}>
                  <label className="label" htmlFor="mfa-setup-url">
                    Setup URL
                  </label>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(mfaSetup.otpauthUrl).catch(() => undefined);
                        notify("Setup URL copied.");
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    Copy URL
                  </button>
                </div>
                <code id="mfa-setup-url" className="code-block mfa-setup-url">
                  {mfaSetup.otpauthUrl}
                </code>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="label" htmlFor="mfa-setup-code">
                  6-digit code
                </label>
                <input
                  id="mfa-setup-code"
                  className="input"
                  style={{ maxWidth: 200 }}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={mfaCode}
                  data-autofocus
                  onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, ""))}
                />
              </div>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

function WorkspaceTab(props: {
  workspace: Workspace;
  workspaceId: string;
  onWorkspaceUpdate: (workspace: Workspace) => void;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState(props.workspace.name);
  const [icon, setIcon] = useState(props.workspace.icon);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [settings, setSettings] = useState<Record<string, unknown>>(props.workspace.settings ?? {});
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [defaultPageId, setDefaultPageId] = useState(
    typeof props.workspace.settings?.defaultPageId === "string" ? props.workspace.settings.defaultPageId : "",
  );
  const [allowedDomainsText, setAllowedDomainsText] = useState(
    Array.isArray(props.workspace.settings?.allowedEmailDomains)
      ? props.workspace.settings.allowedEmailDomains
          .filter((item): item is string => typeof item === "string")
          .join(", ")
      : "",
  );
  const [pages, setPages] = useState<Array<{ id: string; title: string; icon: string | null; inTrash?: boolean }>>([]);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    setSettings(props.workspace.settings ?? {});
    setIcon(props.workspace.icon);
    setName(props.workspace.name);
    setDefaultPageId(
      typeof props.workspace.settings?.defaultPageId === "string" ? props.workspace.settings.defaultPageId : "",
    );
    setAllowedDomainsText(
      Array.isArray(props.workspace.settings?.allowedEmailDomains)
        ? props.workspace.settings.allowedEmailDomains
            .filter((item): item is string => typeof item === "string")
            .join(", ")
        : "",
    );
  }, [props.workspace]);
  useEffect(() => {
    api
      .get<{ pages: Array<{ id: string; title: string; icon: string | null; inTrash?: boolean }> }>(
        `/api/workspaces/${props.workspaceId}/pages`,
      )
      .then((result) => setPages(result.pages.filter((page) => !page.inTrash)))
      .catch(() => undefined);
  }, [props.workspaceId]);
  async function applyWorkspaceIcon(value: string) {
    setIcon(value);
    try {
      const result = await api.patch<{ workspace: Workspace }>(`/api/workspaces/${props.workspaceId}`, { icon: value });
      props.onWorkspaceUpdate(result.workspace);
      notify("Workspace icon updated.");
    } catch (caught) {
      setIcon(props.workspace.icon);
      notify(errorMessage(caught), "error");
    }
  }
  const flags: Array<[string, string]> = [
    ["disableGuests", "Disable guests"],
    ["disablePublicLinks", "Disable public links, Sites, and forms"],
    ["limitTeamspaceCreationToOwners", "Only owners can create teamspaces"],
    ["allowMembersInviteGuests", "Members can invite guests"],
    ["allowPageAccessRequests", "Allow access requests"],
    ["showPublicBadge", "Show 'Published with Lume' badge on public pages"],
    ["collectPageViews", "Collect and show page view metrics"],
    ["showPeopleDirectory", "Enable people directory and profile pages"],
    ["showPeopleRecentActivity", "Show recent activity on people profiles"],
    ["showPeopleHoverCards", "Show profile cards when hovering over people's names"],
    ["restrictCustomEmojiCreation", "Limit custom emoji creation to workspace owners"],
    ["aiEnabled", "Enable AI features"],
    ["aiPiiRedaction", "Redact PII before sending to AI"],
    ["aiRequireConsent", "Require consent for meeting recordings"],
    ["aiAgentIntersectionPolicy", "Agents only respond within the intersection of user permissions"],
    ["showDeveloperTools", "Show developer tools and resource IDs"],
  ];
  const digestFlags: Array<[string, string]> = [
    ["allowWorkspaceDigestEmails", "Allow members to receive workspace digest emails"],
    ["allowPageUpdateEmails", "Allow members to receive page update emails"],
  ];
  async function save() {
    try {
      const editableSettings: Record<string, unknown> = {};
      const defaultOnFlags = new Set([
        "showPublicBadge",
        "collectPageViews",
        "showPeopleDirectory",
        "showPeopleRecentActivity",
        "showPeopleHoverCards",
        "allowWorkspaceDigestEmails",
        "allowPageUpdateEmails",
      ]);
      for (const [key] of [...flags, ...digestFlags]) {
        if (defaultOnFlags.has(key)) editableSettings[key] = settings[key] !== false;
        else if (key in settings) editableSettings[key] = Boolean(settings[key]);
      }
      editableSettings.defaultPageId = defaultPageId || null;
      editableSettings.allowedEmailDomains = allowedDomainsText
        .split(/[,\s]+/)
        .map((item) => item.trim().toLowerCase().replace(/^@+/, ""))
        .filter(Boolean);
      const result = await api.patch<{ workspace: Workspace }>(`/api/workspaces/${props.workspaceId}`, {
        name,
        icon,
        settings: editableSettings,
      });
      props.onWorkspaceUpdate(result.workspace);
      notify("Workspace updated.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <div className="stack">
      <section className="card">
        <IconHeading icon="settings" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
          General
        </IconHeading>
        <div className="field">
          <label className="label" htmlFor="ws-name">
            Name
          </label>
          <input id="ws-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <span className="label">Icon</span>
          <button
            type="button"
            className="icon-field-btn"
            aria-label="Change workspace icon"
            onClick={() => setIconPickerOpen(true)}
          >
            <span className="icon-field-glyph">
              <PageIcon icon={icon} size={20} emojiLabel="Workspace icon" />
            </span>
            <span className="icon-field-value">Choose icon</span>
            <Icon name="chevron-down" size={14} />
          </button>
          {iconPickerOpen ? (
            <IconPicker
              title="Choose workspace icon"
              workspaceId={props.workspaceId}
              value={icon}
              onSelect={(value) => applyWorkspaceIcon(value)}
              onClose={() => setIconPickerOpen(false)}
            />
          ) : null}
        </div>
        <div className="field">
          <label className="label" htmlFor="ws-default-page">
            Default page for new members
          </label>
          <SelectMenu
            id="ws-default-page"
            value={defaultPageId}
            ariaLabel="Default page for new members"
            options={[
              { value: "", label: "First available page", icon: "file-text" },
              ...pages.map((page) => ({
                value: page.id,
                label: page.title || "Untitled",
                icon: "file-text" as const,
              })),
            ]}
            onChange={setDefaultPageId}
          />
          <p className="small muted" style={{ marginTop: 4 }}>
            Opens first when a new member joins or when someone opens this workspace without a saved page.
          </p>
        </div>
        <div className="field">
          <label className="label" htmlFor="ws-allowed-domains">
            Allowed email domains
          </label>
          <input
            id="ws-allowed-domains"
            className="input"
            placeholder="example.com, team.example.org"
            value={allowedDomainsText}
            onChange={(event) => setAllowedDomainsText(event.target.value)}
          />
          <p className="small muted" style={{ marginTop: 4 }}>
            People who sign up or sign in with an email at these domains join this workspace automatically as members.
          </p>
        </div>
        <div className="field">
          <label className="label">Workspace URL</label>
          <div className="panel">
            /app · public slug: <code>{props.workspace.slug}</code>
          </div>
        </div>
      </section>
      <section className="card">
        <IconHeading icon="shield" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
          Policies and security
        </IconHeading>
        <div className="stack">
          {flags.map(([key, label]) => (
            <label key={key} className="checkbox-row">
              <input
                type="checkbox"
                checked={
                  [
                    "showPublicBadge",
                    "collectPageViews",
                    "showPeopleDirectory",
                    "showPeopleRecentActivity",
                    "showPeopleHoverCards",
                    "allowWorkspaceDigestEmails",
                    "allowPageUpdateEmails",
                  ].includes(key)
                    ? settings[key] !== false
                    : Boolean(settings[key])
                }
                onChange={(event) => setSettings({ ...settings, [key]: event.target.checked })}
              />{" "}
              {label}
            </label>
          ))}
        </div>
      </section>
      <section className="card">
        <IconHeading icon="mail" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
          Email digests
        </IconHeading>
        <p className="small" style={{ marginTop: 0, marginBottom: 8 }}>
          Allow members to opt in to periodic email summaries. Members can still turn each summary off in their own
          notification settings.
        </p>
        <div className="stack">
          {digestFlags.map(([key, label]) => (
            <label key={key} className="checkbox-row">
              <input
                type="checkbox"
                checked={settings[key] !== false}
                onChange={(event) => setSettings({ ...settings, [key]: event.target.checked })}
              />{" "}
              {label}
            </label>
          ))}
        </div>
      </section>
      <section className="card">
        <IconHeading icon="search" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
          Search index
        </IconHeading>
        <p className="small" style={{ marginBottom: 8 }}>
          Rebuilds the asynchronous search index for pages, records, and comments.
        </p>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            try {
              const result = await api.post<{
                result: { pages: number; records: number; comments: number };
              }>(`/api/workspaces/${props.workspaceId}/search/reindex`, {});
              setImportStatus(
                `Indexed: ${result.result.pages} pages, ${result.result.records} records, ${result.result.comments} comments.`,
              );
              notify("Search reindexed.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          <Icon name="refresh" size={14} /> Reindex search
        </button>
        {importStatus ? (
          <p className="small" style={{ marginTop: 8 }}>
            {importStatus}
          </p>
        ) : null}
      </section>
      <section className="card">
        <IconHeading icon="alert-triangle" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
          Danger zone
        </IconHeading>
        <div className="stack" style={{ gap: 10 }}>
          <div>
            <p className="small" style={{ marginBottom: 8 }}>
              Leave this workspace and lose access to its pages and content. Other members keep their access.
            </p>
            <button
              type="button"
              className="btn btn-danger"
              disabled={leaving}
              onClick={async () => {
                if (
                  !(await confirm({
                    title: "Leave workspace",
                    message: `Leave "${props.workspace.name}"? You will lose access to its pages and content.`,
                    confirmLabel: "Leave workspace",
                    danger: true,
                  }))
                )
                  return;
                setLeaving(true);
                try {
                  await api.delete(`/api/workspaces/${props.workspaceId}/leave`);
                  notify("You left the workspace.");
                  window.location.href = "/app";
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                  setLeaving(false);
                }
              }}
            >
              <Icon name="log-out" size={14} /> Leave workspace
            </button>
          </div>
          <div>
            <p className="small" style={{ marginBottom: 8 }}>
              Delete the workspace permanently, including its pages and files, for every member.
            </p>
            <button
              type="button"
              className="btn btn-danger"
              onClick={async () => {
                if (
                  !(await confirm({
                    title: "Delete workspace",
                    message: "Delete the workspace? All data will become inaccessible.",
                    confirmLabel: "Delete workspace",
                    danger: true,
                  }))
                )
                  return;
                try {
                  await api.delete(`/api/workspaces/${props.workspaceId}`);
                  notify("Workspace deleted. Reloading…");
                  window.location.href = "/app";
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              <Icon name="trash" size={14} /> Delete workspace
            </button>
          </div>
        </div>
      </section>
      <SaveSettingsBar onClick={() => void save()} />
    </div>
  );
}

function MembersTab(props: { workspaceId: string; workspaceName: string; canManage: boolean }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t } = useLocale();
  const [peopleView, setPeopleView] = useState<"members" | "contacts">(() =>
    new URLSearchParams(window.location.search).get("people") === "contacts" ? "contacts" : "members",
  );
  const showContacts = props.canManage && peopleView === "contacts";
  function switchPeopleView(next: "members" | "contacts") {
    setPeopleView(next);
    const url = new URL(window.location.href);
    if (next === "contacts") url.searchParams.set("people", "contacts");
    else url.searchParams.delete("people");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }
  const [data, setData] = useState<{
    members: UserSummary[];
    invitations: Array<{
      id: string;
      email: string;
      role: string;
      expiresAt: string;
      pageId: string | null;
      level: string | null;
    }>;
  } | null>(null);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [pageId, setPageId] = useState("");
  const [level, setLevel] = useState("view");
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [inviteStatus, setInviteStatus] = useState<{
    emailSent: boolean;
    provider: string;
    error?: string;
  } | null>(null);
  const [inviteLink, setInviteLink] = useState<{ token: string; path: string; createdAt: string } | null>(null);
  const [inviteLinkError, setInviteLinkError] = useState<string | null>(null);
  const [inviteLinkBusy, setInviteLinkBusy] = useState(false);
  const [discoverPreview, setDiscoverPreview] = useState<{
    email: string;
    discoverable: boolean;
    profile?: { name: string; avatarColor: string; avatarIcon: string | null };
  } | null>(null);
  useEffect(() => {
    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setDiscoverPreview(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .get<{ discoverable: boolean; profile?: { name: string; avatarColor: string; avatarIcon: string | null } }>(
          `/api/users/discover?email=${encodeURIComponent(trimmed)}`,
        )
        .then((result) => {
          if (!cancelled) setDiscoverPreview({ email: trimmed, ...result });
        })
        .catch(() => {
          if (!cancelled) setDiscoverPreview({ email: trimmed, discoverable: false });
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [email]);
  const load = useCallback(async () => {
    const [members, pagesResult] = await Promise.all([
      api.get<NonNullable<typeof data>>(`/api/workspaces/${props.workspaceId}/members`),
      api.get<{ pages: PageSummary[] }>(`/api/workspaces/${props.workspaceId}/pages`),
    ]);
    setData(members);
    setPages(pagesResult.pages);
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  useEffect(() => {
    if (!props.canManage) return;
    api
      .get<{ link: { token: string; path: string; createdAt: string } }>(
        `/api/workspaces/${props.workspaceId}/invite-link`,
      )
      .then((result) => setInviteLink(result.link))
      .catch((caught) => setInviteLinkError(errorMessage(caught)));
  }, [props.canManage, props.workspaceId]);
  async function rotateInviteLink() {
    if (inviteLinkBusy) return;
    const approved = await confirm({
      title: "Generate a new invite link?",
      message: "The current link will stop working immediately. Share the new link with people you want to invite.",
      confirmLabel: "Generate new link",
      danger: true,
    });
    if (!approved) return;
    setInviteLinkBusy(true);
    setInviteLinkError(null);
    try {
      const result = await api.post<{ link: { token: string; path: string; createdAt: string } }>(
        `/api/workspaces/${props.workspaceId}/invite-link`,
      );
      setInviteLink(result.link);
      notify("New invite link generated.");
    } catch (caught) {
      setInviteLinkError(errorMessage(caught));
    } finally {
      setInviteLinkBusy(false);
    }
  }
  if (!data) return <LoadingBlock />;
  return (
    <div className="stack">
      <div className="tabs" role="tablist" aria-label="People settings" style={{ marginBottom: 4 }}>
        <button
          type="button"
          role="tab"
          aria-selected={!showContacts}
          className={`tab${!showContacts ? " active" : ""}`}
          onClick={() => switchPeopleView("members")}
        >
          <Icon name="users" size={14} /> Members
        </button>
        {props.canManage ? (
          <button
            type="button"
            role="tab"
            aria-selected={showContacts}
            className={`tab${showContacts ? " active" : ""}`}
            onClick={() => switchPeopleView("contacts")}
          >
            <Icon name="user-plus" size={14} /> Contacts
          </button>
        ) : null}
      </div>
      {showContacts ? (
        <ContactsPanel workspaceId={props.workspaceId} />
      ) : (
        <>
          <section className="card">
            <IconHeading icon="user-plus" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
              Invite person
            </IconHeading>
            <div className="row">
              <input
                className="input"
                style={{ flex: 1, minWidth: 200 }}
                type="email"
                placeholder="email@example.com"
                aria-label="Invitee email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              <div style={{ width: 180 }}>
                <SelectMenu
                  value={role}
                  ariaLabel="Role"
                  options={[
                    { value: "member", label: "Member", icon: "user" },
                    { value: "admin", label: "Admin", icon: "shield" },
                    { value: "restricted", label: "Restricted member", icon: "lock" },
                    { value: "guest", label: "Guest", icon: "link" },
                    { value: "owner", label: "Owner", icon: "star-filled" },
                  ]}
                  onChange={setRole}
                />
              </div>
              {role === "guest" ? (
                <>
                  <div style={{ width: 200 }}>
                    <SelectMenu
                      value={pageId}
                      ariaLabel="Guest page"
                      options={[
                        { value: "", label: "Page...", icon: "file-text" },
                        ...pages.map((page) => ({
                          value: page.id,
                          label: page.title || "Untitled",
                          icon: "file-text" as const,
                        })),
                      ]}
                      onChange={setPageId}
                    />
                  </div>
                  <div style={{ width: 140 }}>
                    <SelectMenu
                      value={level}
                      ariaLabel="Guest level"
                      options={[
                        { value: "view", label: "View", icon: "search" },
                        { value: "comment", label: "Comment", icon: "message-circle" },
                        { value: "edit", label: "Edit", icon: "type" },
                        { value: "full", label: "Full", icon: "shield" },
                      ]}
                      onChange={setLevel}
                    />
                  </div>
                </>
              ) : null}
              <button
                type="button"
                className="btn btn-primary"
                disabled={!email.trim() || (role === "guest" && !pageId)}
                onClick={async () => {
                  try {
                    const recipient = email.trim();
                    const result = await api.post<{
                      inviteToken: string;
                      email?: { sent: boolean; provider: string; error?: string };
                    }>(`/api/workspaces/${props.workspaceId}/invitations`, {
                      email: recipient,
                      role,
                      ...(role === "guest" ? { pageId, level } : {}),
                    });
                    setInviteToken(result.inviteToken);
                    setInviteStatus({
                      emailSent: Boolean(result.email?.sent),
                      provider: result.email?.provider ?? "none",
                      ...(result.email?.error ? { error: result.email.error } : {}),
                    });
                    setEmail("");
                    await load();
                    notify(
                      result.email?.sent
                        ? `Invitation email sent to ${recipient}.`
                        : "Invitation created. Email delivery is not configured, so share the link below.",
                    );
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                <Icon name="mail" size={14} /> {t("common.invite")}
              </button>
            </div>
            {discoverPreview && discoverPreview.email === email.trim() ? (
              <div className="invite-profile-preview" aria-live="polite" style={{ marginTop: 8 }}>
                {discoverPreview.discoverable && discoverPreview.profile ? (
                  <>
                    <Avatar
                      name={discoverPreview.profile.name}
                      color={discoverPreview.profile.avatarColor}
                      icon={discoverPreview.profile.avatarIcon}
                      size={20}
                    />
                    <span>
                      Inviting <strong>{discoverPreview.profile.name}</strong>
                    </span>
                  </>
                ) : (
                  <span className="small muted">We will send an email invitation.</span>
                )}
              </div>
            ) : null}
            {inviteToken ? (
              <div className="stack" style={{ marginTop: 8 }}>
                <div
                  className={`banner${inviteStatus?.emailSent ? " banner-success" : ""}`}
                  role="status"
                  style={{ margin: 0 }}
                >
                  {inviteStatus?.emailSent
                    ? "Invitation email sent."
                    : inviteStatus?.error && inviteStatus.provider !== "none"
                      ? `Email could not be sent: ${inviteStatus.error}`
                      : "Invitation created. Email delivery is not configured, so share this link manually:"}
                </div>
                <div className="row">
                  <code className="code-block" style={{ flex: 1, overflowWrap: "anywhere" }}>
                    {window.location.origin}/invite/{inviteToken}
                  </code>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      void navigator.clipboard
                        ?.writeText(`${window.location.origin}/invite/${inviteToken}`)
                        .catch(() => undefined);
                      notify("Invitation link copied.");
                    }}
                  >
                    <Icon name="copy" size={13} /> Copy link
                  </button>
                </div>
              </div>
            ) : null}
          </section>
          {props.canManage ? (
            <section className="card stack">
              <IconHeading icon="link" style={{ fontSize: "var(--text-xl)", margin: 0 }}>
                Invite link
              </IconHeading>
              <p className="small" style={{ margin: 0 }}>
                Anyone with this link can join {props.workspaceName} as a member. Only people who can invite members can
                see this link. Generate a new link to replace the current one.
              </p>
              {inviteLinkError ? <ErrorBanner message={inviteLinkError} /> : null}
              {inviteLink ? (
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <code className="code-block" style={{ flex: 1, minWidth: 220, overflowWrap: "anywhere" }}>
                    {window.location.origin}
                    {inviteLink.path}
                  </code>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      void navigator.clipboard
                        ?.writeText(`${window.location.origin}${inviteLink.path}`)
                        .catch(() => undefined);
                      notify("Invite link copied.");
                    }}
                  >
                    <Icon name="copy" size={13} /> Copy invite link
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={inviteLinkBusy}
                    onClick={() => void rotateInviteLink()}
                  >
                    {inviteLinkBusy ? <Spinner /> : <Icon name="refresh" size={13} />} New link
                  </button>
                </div>
              ) : !inviteLinkError ? (
                <LoadingBlock label="Loading invite link" />
              ) : null}
            </section>
          ) : null}
          <section className="card">
            <div className="row-between" style={{ gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
              <IconHeading icon="users" style={{ fontSize: "var(--text-xl)", margin: 0 }}>
                Members ({data.members.length})
              </IconHeading>
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                {props.canManage ? (
                  <a className="btn btn-sm" href={`/api/workspaces/${props.workspaceId}/members/export`} download>
                    <Icon name="download" size={14} /> Export members CSV
                  </a>
                ) : null}
                <Link className="btn btn-sm" to="/app/people">
                  <Icon name="users" size={14} /> People directory
                </Link>
              </div>
            </div>
            <div className="stack">
              {data.members.map((member) => (
                <div key={member.userId} className="item-row">
                  <div style={{ flex: 1 }}>
                    <strong>
                      <PersonHoverCard workspaceId={props.workspaceId} userId={member.userId} name={member.name} />
                    </strong>
                    <div className="small">{member.email}</div>
                  </div>
                  <div style={{ width: 150 }}>
                    <SelectMenu
                      value={member.role}
                      ariaLabel={`Role for ${member.name}`}
                      options={[
                        { value: "owner", label: "Owner", icon: "star-filled" },
                        { value: "admin", label: "Admin", icon: "shield" },
                        { value: "member", label: "Member", icon: "user" },
                        { value: "restricted", label: "Restricted", icon: "lock" },
                        { value: "guest", label: "Guest", icon: "link" },
                      ]}
                      onChange={async (value) => {
                        try {
                          await api.patch(`/api/workspaces/${props.workspaceId}/members/${member.userId}`, {
                            role: value,
                          });
                          await load();
                        } catch (caught) {
                          notify(errorMessage(caught), "error");
                        }
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      if (
                        !(await confirm({
                          title: "Remove member",
                          message: `Remove ${member.name}?`,
                          confirmLabel: "Remove",
                          danger: true,
                        }))
                      )
                        return;
                      try {
                        await api.delete(`/api/workspaces/${props.workspaceId}/members/${member.userId}`);
                        await load();
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    <Icon name="trash" size={13} /> Remove
                  </button>
                </div>
              ))}
            </div>
            {data.invitations.length > 0 ? (
              <>
                <IconHeading as="h3" icon="mail" size={16} style={{ fontSize: "var(--text-md)", margin: "14px 0 6px" }}>
                  Pending invitations
                </IconHeading>
                {data.invitations.map((invitation) => (
                  <div key={invitation.id} className="small">
                    {invitation.email} · {invitation.role} · expires {formatDate(invitation.expiresAt)}
                  </div>
                ))}
              </>
            ) : null}
          </section>
        </>
      )}
    </div>
  );
}

function TeamspacesTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const prompt = usePrompt();
  const [teamspaces, setTeamspaces] = useState<
    Array<{
      id: string;
      name: string;
      description: string;
      privacy: string;
      isDefault: boolean;
      defaultLevel: string;
      archivedAt: string | null;
      myRole: string | null;
      canManage: boolean;
      members: Array<{ userId: string; role: string; name: string; email: string }>;
    }>
  >([]);
  const [name, setName] = useState("");
  const [privacy, setPrivacy] = useState("open");
  const load = useCallback(async () => {
    setTeamspaces(
      (await api.get<{ teamspaces: typeof teamspaces }>(`/api/workspaces/${props.workspaceId}/teamspaces`)).teamspaces,
    );
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);

  async function duplicateTeamspace(team: (typeof teamspaces)[number]) {
    const nextName = await prompt({
      title: "Duplicate teamspace",
      message: "Copies privacy, description and default access level. Pages and members are not copied.",
      label: "New teamspace name",
      defaultValue: `${team.name} copy`.slice(0, 80),
      confirmLabel: "Duplicate",
    });
    if (nextName === null) return;
    const trimmed = nextName.trim();
    if (!trimmed) {
      notify("Enter a name for the duplicated teamspace.", "error");
      return;
    }
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/teamspaces/${team.id}/duplicate`, { name: trimmed });
      notify("Teamspace duplicated. Pages and members were not copied.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function leaveTeamspace(team: (typeof teamspaces)[number]) {
    const approved = await confirm({
      title: "Leave teamspace",
      message: `Leave "${team.name}"? You will lose teamspace access unless it is shared again.`,
      confirmLabel: "Leave teamspace",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/workspaces/${props.workspaceId}/teamspaces/${team.id}/leave`);
      notify("You left the teamspace.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <IconHeading icon="plus" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
          New teamspace
        </IconHeading>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="Teamspace name"
            aria-label="Teamspace name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <div style={{ width: 150 }}>
            <SelectMenu
              value={privacy}
              ariaLabel="Privacy"
              options={[
                { value: "open", label: "Open", icon: "globe" },
                { value: "closed", label: "Closed", icon: "lock" },
                { value: "private", label: "Private", icon: "shield" },
              ]}
              onChange={setPrivacy}
            />
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!name.trim()}
            onClick={async () => {
              try {
                await api.post(`/api/workspaces/${props.workspaceId}/teamspaces`, {
                  name,
                  privacy,
                });
                setName("");
                notify("Teamspace created.");
                await load();
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            <Icon name="plus" size={14} /> Create
          </button>
        </div>
      </section>
      <section className="card">
        <IconHeading icon="building" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
          Teamspaces
        </IconHeading>
        {teamspaces.length === 0 ? (
          <EmptyState title="No teamspaces" />
        ) : (
          teamspaces.map((team) => (
            <div key={team.id} className="item-row teamspace-row">
              <div style={{ flex: 1, minWidth: 180 }}>
                <strong>{team.name}</strong>{" "}
                <span className={`badge ${team.isDefault ? "badge-success" : "badge-muted"}`}>
                  {team.isDefault ? "Default" : team.privacy}
                </span>{" "}
                {team.myRole ? <span className="badge badge-muted">{team.myRole}</span> : null}
                <div className="small">
                  {team.description || "No description"} · default level {team.defaultLevel} · {team.members.length}{" "}
                  member{team.members.length === 1 ? "" : "s"}
                  {team.archivedAt ? " · archived" : ""}
                </div>
              </div>
              <div className="row teamspace-actions" style={{ gap: 6, flexWrap: "wrap" }}>
                {team.canManage ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        try {
                          await api.patch(`/api/workspaces/${props.workspaceId}/teamspaces/${team.id}`, {
                            isDefault: !team.isDefault,
                          });
                          await load();
                        } catch (caught) {
                          notify(errorMessage(caught), "error");
                        }
                      }}
                    >
                      <Icon name="star" size={13} /> {team.isDefault ? "Remove default" : "Make default"}
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => void duplicateTeamspace(team)}>
                      <Icon name="copy" size={13} /> Duplicate
                    </button>
                  </>
                ) : null}
                {team.myRole ? (
                  team.isDefault || team.archivedAt ? null : (
                    <button type="button" className="btn btn-sm" onClick={() => void leaveTeamspace(team)}>
                      <Icon name="log-out" size={13} /> Leave
                    </button>
                  )
                ) : team.privacy === "open" ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      try {
                        await api.post(`/api/workspaces/${props.workspaceId}/teamspaces/${team.id}/members`, {
                          role: "member",
                        });
                        notify("You joined the teamspace.");
                        await load();
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    <Icon name="plus" size={13} /> Join
                  </button>
                ) : (
                  <span className="small muted">Invite only</span>
                )}
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function GroupsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [groups, setGroups] = useState<
    Array<{
      id: string;
      name: string;
      description: string;
      members: Array<{ userId: string; name: string; email: string }>;
    }>
  >([]);
  const [members, setMembers] = useState<UserSummary[]>([]);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const load = useCallback(async () => {
    const [groupResult, memberResult] = await Promise.all([
      api.get<{ groups: typeof groups }>(`/api/workspaces/${props.workspaceId}/groups`),
      api.get<{ members: UserSummary[] }>(`/api/workspaces/${props.workspaceId}/members`),
    ]);
    setGroups(groupResult.groups);
    setMembers(memberResult.members.filter((member) => member.role !== "guest"));
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  return (
    <div className="stack">
      <section className="card">
        <IconHeading icon="plus" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
          New group
        </IconHeading>
        <div className="field">
          <label className="label" htmlFor="grp-name">
            Name
          </label>
          <input id="grp-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <span className="label">Members</span>
          <div className="row">
            {members.map((member) => (
              <label key={member.userId} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={selected.includes(member.userId)}
                  onChange={(event) =>
                    setSelected((current) =>
                      event.target.checked ? [...current, member.userId] : current.filter((id) => id !== member.userId),
                    )
                  }
                />{" "}
                {member.name}
              </label>
            ))}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!name.trim()}
          onClick={async () => {
            try {
              await api.post(`/api/workspaces/${props.workspaceId}/groups`, {
                name,
                memberIds: selected,
              });
              setName("");
              setSelected([]);
              await load();
              notify("Group created.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          <Icon name="plus" size={14} /> Create group
        </button>
      </section>
      <section className="card">
        <IconHeading icon="users" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
          Groups
        </IconHeading>
        {groups.length === 0 ? (
          <EmptyState title="No groups" />
        ) : (
          groups.map((group) => (
            <div key={group.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{group.name}</strong>
                <div className="small">{group.members.map((member) => member.name).join(", ") || "No members"}</div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  if (
                    !(await confirm({
                      title: "Delete group",
                      message: `Delete group ${group.name}?`,
                      confirmLabel: "Delete",
                      danger: true,
                    }))
                  )
                    return;
                  await api.delete(`/api/workspaces/${props.workspaceId}/groups/${group.id}`);
                  await load();
                }}
              >
                <Icon name="trash" size={13} /> Delete
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

type ImportHistoryItem = {
  id: string;
  format: string;
  filename: string | null;
  title: string | null;
  pageCount: number;
  databaseCount: number;
  recordCount: number;
  blockCount: number;
  createdAt: string;
};

const IMPORT_FORMAT_LABELS: Record<string, string> = {
  markdown: "Markdown",
  html: "HTML",
  csv: "CSV",
  txt: "Plain text",
  pdf: "PDF",
  docx: "Word",
  epub: "EPUB",
  json: "Portable JSON",
  enex: "Evernote",
  trello: "Trello",
  workflowy: "Workflowy",
  google_doc: "Google Docs",
  zip: "ZIP",
};

const BINARY_IMPORT_FORMATS = new Set(["pdf", "docx", "epub", "zip"]);

function fileToBase64(file: File): Promise<string> {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary);
  });
}

function ImportExportTab(props: { workspaceId: string; onChanged: () => void }) {
  const { notify } = useToast();
  const [format, setFormat] = useState("markdown");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<ImportHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [driveFiles, setDriveFiles] = useState<
    Array<{ id: string; name: string; modifiedTime: string | null; webViewLink: string | null }>
  >([]);
  const [driveQuery, setDriveQuery] = useState("");
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveLoaded, setDriveLoaded] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveBusyId, setDriveBusyId] = useState<string | null>(null);
  const binaryFormat = BINARY_IMPORT_FORMATS.has(format);
  const loadHistory = useCallback(async () => {
    try {
      const result = await api.getWithRetry<{ imports: ImportHistoryItem[] }>(
        `/api/workspaces/${props.workspaceId}/imports`,
      );
      setHistory(result.imports);
    } catch {
      // Keep the previous history when a transient read fails.
    } finally {
      setHistoryLoading(false);
    }
  }, [props.workspaceId]);
  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);
  async function runImport(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const result = await api.post<{
        pageIds: string[];
        databaseId: string | null;
        databaseIds?: string[];
        recordsImported: number;
        blocksImported: number;
      }>(`/api/workspaces/${props.workspaceId}/import`, body);
      const databaseCount = result.databaseIds?.length ?? (result.databaseId ? 1 : 0);
      setStatus(
        `Imported: ${result.pageIds.length} page(s), ${databaseCount} database(s), ${result.recordsImported} record(s), ${result.blocksImported} blocks.`,
      );
      props.onChanged();
      await loadHistory();
      notify("Import complete.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }
  async function loadGoogleDocs() {
    setDriveLoading(true);
    setDriveError(null);
    try {
      const result = await api.getWithRetry<{ files: typeof driveFiles }>(
        `/api/workspaces/${props.workspaceId}/imports/google-drive`,
      );
      setDriveFiles(result.files);
      setDriveLoaded(true);
    } catch (caught) {
      setDriveError(errorMessage(caught));
    } finally {
      setDriveLoading(false);
    }
  }
  async function importGoogleDoc(file: { id: string; name: string }) {
    if (driveBusyId) return;
    setDriveBusyId(file.id);
    try {
      const result = await api.post<{ pageIds: string[]; blocksImported: number }>(
        `/api/workspaces/${props.workspaceId}/imports/google-drive`,
        { fileId: file.id },
      );
      setStatus(
        `Imported Google Doc "${file.name}": ${result.pageIds.length} page(s), ${result.blocksImported} blocks.`,
      );
      props.onChanged();
      await loadHistory();
      notify("Import complete.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setDriveBusyId(null);
    }
  }
  async function importFile(file: File) {
    try {
      const extension = file.name.toLowerCase().split(".").pop() ?? "";
      const explicitTitle = title.trim() || undefined;
      if (BINARY_IMPORT_FORMATS.has(extension)) {
        await runImport({
          format: extension,
          base64: await fileToBase64(file),
          filename: file.name,
          title: explicitTitle,
        });
        return;
      }
      const text = await file.text();
      let detected = extension;
      if (format === "workflowy" && extension === "txt") detected = "workflowy";
      else if (extension === "md" || extension === "markdown") detected = "markdown";
      else if (extension === "htm" || extension === "html") detected = "html";
      else if (extension === "json") {
        try {
          const parsed = JSON.parse(text) as unknown;
          const first = Array.isArray(parsed) ? parsed[0] : parsed;
          const candidate = first && typeof first === "object" ? (first as Record<string, unknown>) : null;
          if (candidate && (Array.isArray(candidate.lists) || Array.isArray(candidate.cards))) detected = "trello";
        } catch {
          // Let the server report invalid JSON.
        }
      }
      if (!["markdown", "html", "csv", "txt", "json", "enex", "trello", "workflowy"].includes(detected)) {
        throw new Error(
          "Unsupported file type. Choose a Markdown, HTML, CSV, TXT, JSON, PDF, DOCX, EPUB, ENEX or ZIP file.",
        );
      }
      await runImport({ format: detected, content: text, filename: file.name, title: explicitTitle });
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function importWorkflowyFiles(fileList: FileList | null) {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;
    if (files.length > 10) {
      notify("You can import up to 10 Workflowy files at a time.", "error");
      return;
    }
    if (files.some((file) => file.size > 5 * 1024 * 1024)) {
      notify("Workflowy export files can be up to 5 MiB each.", "error");
      return;
    }
    setBusy(true);
    try {
      let pages = 0;
      let blocks = 0;
      for (const file of files) {
        const text = await file.text();
        const result = await api.post<{ pageIds: string[]; blocksImported: number }>(
          `/api/workspaces/${props.workspaceId}/import`,
          { format: "workflowy", content: text, filename: file.name },
        );
        pages += result.pageIds.length;
        blocks += result.blocksImported;
      }
      setStatus(`Imported Workflowy: ${pages} page(s), ${blocks} blocks.`);
      props.onChanged();
      await loadHistory();
      notify("Import complete.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <section className="card">
        <IconHeading icon="upload" style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>
          Import content
        </IconHeading>
        <div className="grid-2">
          <div>
            <div className="field">
              <label className="label" htmlFor="imp-format">
                Format
              </label>
              <SelectMenu
                id="imp-format"
                value={format}
                ariaLabel="Format"
                options={[
                  { value: "markdown", label: "Markdown", icon: "file-text" },
                  { value: "html", label: "HTML", icon: "code" },
                  { value: "csv", label: "CSV", icon: "table" },
                  { value: "txt", label: "Plain text (TXT)", icon: "file-text" },
                  { value: "pdf", label: "PDF document", icon: "file" },
                  { value: "docx", label: "Word document (DOCX)", icon: "file-text" },
                  { value: "epub", label: "EPUB book", icon: "library" },
                  { value: "json", label: "Portable JSON (Lume export)", icon: "code" },
                  { value: "enex", label: "Evernote export (ENEX)", icon: "archive" },
                  { value: "trello", label: "Trello board (JSON)", icon: "board" },
                  { value: "workflowy", label: "Workflowy outline (TXT)", icon: "list" },
                  { value: "zip", label: "ZIP archive", icon: "file" },
                ]}
                onChange={setFormat}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="imp-title">
                Title (optional)
              </label>
              <input
                id="imp-title"
                className="input"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            {!binaryFormat ? (
              <div className="field">
                <label className="label" htmlFor="imp-content">
                  Content
                </label>
                <div className="import-editor">
                  <div className="import-editor-bar" aria-hidden="true">
                    <span className="import-editor-dot" />
                    <span className="import-editor-format">{format}</span>
                    <span className="import-editor-count">{content.length.toLocaleString("en-US")} characters</span>
                  </div>
                  <textarea
                    id="imp-content"
                    className="textarea import-editor-input"
                    rows={8}
                    value={content}
                    onChange={(event) => setContent(event.target.value)}
                    placeholder="Paste Markdown, HTML, CSV, TXT, JSON, ENEX, or Trello JSON here…"
                  />
                </div>
              </div>
            ) : (
              <div className="banner" style={{ marginBottom: 10 }}>
                {format === "pdf"
                  ? "PDF documents are imported from an uploaded file using the Upload file panel."
                  : format === "docx"
                    ? "Word documents are imported from an uploaded .docx file using the Upload file panel."
                    : format === "epub"
                      ? "EPUB books are imported from an uploaded .epub file using the Upload file panel."
                      : "ZIP archives are imported from an uploaded file using the Upload file panel."}
              </div>
            )}
            {!binaryFormat ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!content.trim() || busy}
                onClick={() => void runImport({ format, content, title: title || undefined })}
              >
                <Icon name="upload" size={14} /> Import content
              </button>
            ) : null}
          </div>
          <div className="panel">
            <IconHeading as="h3" icon="paperclip" size={16} style={{ fontSize: "var(--text-md)", marginBottom: 8 }}>
              Upload file
            </IconHeading>
            <p className="small" style={{ marginBottom: 8 }}>
              Supports .md, .html, .csv, .txt, .json, .pdf, .docx, .epub, .enex, and .zip archives. Limit: 20 MiB.
            </p>
            <input
              type="file"
              aria-label="File to import"
              accept=".md,.markdown,.html,.htm,.csv,.txt,.json,.pdf,.docx,.epub,.enex,.zip"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void importFile(file);
              }}
            />
            {busy ? (
              <p className="small" style={{ marginTop: 8 }}>
                Processing…
              </p>
            ) : null}
          </div>
        </div>
        {status ? (
          <div className="banner banner-success" style={{ marginTop: 10 }}>
            {status}
          </div>
        ) : null}
      </section>
      <section className="card">
        <IconHeading icon="globe" style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>
          Import from Google Drive
        </IconHeading>
        <p className="small" style={{ marginBottom: 10 }}>
          Import a Google Doc as a new page using your connected Google account. Connect Google in Settings -&gt;
          Connections first.
        </p>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 200 }}
            aria-label="Search Google Docs"
            placeholder="Search Google Docs by name"
            value={driveQuery}
            onChange={(event) => setDriveQuery(event.target.value)}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={driveLoading}
            onClick={() => void loadGoogleDocs()}
          >
            {driveLoading ? <Spinner /> : <Icon name="refresh" size={14} />} Load Google Docs
          </button>
        </div>
        {driveError ? (
          <p className="small" role="alert" style={{ marginTop: 8 }}>
            {driveError}
          </p>
        ) : null}
        {driveLoaded && driveFiles.length === 0 && !driveError ? (
          <p className="small" style={{ marginTop: 8 }}>
            No Google Docs found in this Google account.
          </p>
        ) : null}
        {driveFiles.length > 0 ? (
          <div className="stack" style={{ gap: 8, marginTop: 10 }}>
            {driveFiles.filter((file) => file.name.toLowerCase().includes(driveQuery.trim().toLowerCase())).length ===
            0 ? (
              <p className="small" style={{ margin: 0 }}>
                No Google Docs match your search.
              </p>
            ) : (
              driveFiles
                .filter((file) => file.name.toLowerCase().includes(driveQuery.trim().toLowerCase()))
                .map((file) => (
                  <div key={file.id} className="item-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <strong>{file.name}</strong>
                      {file.modifiedTime ? (
                        <div className="small muted">Modified {formatDate(file.modifiedTime)}</div>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      aria-label={`Import ${file.name}`}
                      disabled={driveBusyId !== null}
                      onClick={() => void importGoogleDoc(file)}
                    >
                      {driveBusyId === file.id ? <Spinner /> : <Icon name="download" size={14} />} Import
                    </button>
                  </div>
                ))
            )}
          </div>
        ) : null}
      </section>
      <section className="card">
        <IconHeading icon="list" style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>
          Import from Workflowy
        </IconHeading>
        <p className="small" style={{ marginBottom: 10 }}>
          Import topics and lists exported from Workflowy as plain text. Export your outline as a plain text file in
          Workflowy, then upload up to 10 files of 5 MiB each. Each file becomes a page with nested bulleted items.
        </p>
        <input
          type="file"
          aria-label="Workflowy export files"
          accept=".txt,text/plain"
          multiple
          onChange={(event) => {
            const files = event.target.files;
            const copy = files ? Array.from(files) : [];
            event.target.value = "";
            if (copy.length > 0) void importWorkflowyFiles(copy as unknown as FileList);
          }}
        />
        {busy ? (
          <p className="small" style={{ marginTop: 8 }}>
            Processing…
          </p>
        ) : null}
      </section>
      <section className="card">
        <IconHeading icon="history" style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>
          Import history
        </IconHeading>
        <p className="small" style={{ marginBottom: 10 }}>
          Completed imports in this workspace, newest first.
        </p>
        {historyLoading ? (
          <LoadingBlock />
        ) : history.length === 0 ? (
          <EmptyState title="No completed imports yet" hint="Upload a file or paste content above to start." />
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {history.map((item) => (
              <div key={item.id} className="item-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    <strong>{item.title ?? item.filename ?? IMPORT_FORMAT_LABELS[item.format] ?? item.format}</strong>
                    <span className="badge badge-muted">{IMPORT_FORMAT_LABELS[item.format] ?? item.format}</span>
                  </div>
                  <div className="small muted">
                    {item.pageCount} page(s), {item.databaseCount} database(s), {item.recordCount} record(s),{" "}
                    {item.blockCount} block(s)
                  </div>
                </div>
                <span className="small muted">{formatDate(item.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="card">
        <IconHeading icon="download" style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>
          Export workspace
        </IconHeading>
        <p className="small" style={{ marginBottom: 10 }}>
          Full export requires the owner role. Includes pages in Markdown, databases in CSV, and portable JSON. PDF
          exports include subpages and embedded images.
        </p>
        <div className="row">
          {(["json", "zip", "html", "markdown", "pdf"] as const).map((item) => (
            <a
              key={item}
              className="btn"
              href={`/api/workspaces/${props.workspaceId}/export?format=${item}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="download" size={14} /> Export {item === "zip" ? "ZIP" : item.toUpperCase()}
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}

function AboutTab() {
  return (
    <div className="stack">
      <section className="card">
        <IconHeading icon="lume" style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>
          Lume
        </IconHeading>
        <p className="muted" style={{ marginBottom: 12 }}>
          Collaborative web workspace for pages, databases, projects and teams.
        </p>
        <div className="banner">Open source under the MIT License.</div>
      </section>
    </div>
  );
}

type AiConfigView = {
  provider: string;
  model: string | null;
  baseUrl: string | null;
  hasApiKey: boolean;
  configured: boolean;
  source: string;
};

type WebSearchConfigView = {
  provider: string;
  baseUrl: string | null;
  hasApiKey: boolean;
  configured: boolean;
  source: string;
};

type AiMemory = {
  id: string;
  content: string;
  source: string;
  createdAt: string;
  updatedAt: string;
};

const WEB_SEARCH_PROVIDER_LABELS: Record<string, string> = {
  none: "None (disabled)",
  tavily: "Tavily",
  brave: "Brave Search",
  serper: "Serper",
};

function AiSettingsTab(props: {
  workspaceId: string;
  workspace: Workspace;
  user: CurrentUser;
  onUserUpdate: (user: CurrentUser) => void;
  onWorkspaceUpdate: (workspace: Workspace) => void;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const prompt = usePrompt();
  const [config, setConfig] = useState<AiConfigView | null>(null);
  const [provider, setProvider] = useState("none");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [disableSkills, setDisableSkills] = useState(props.workspace.settings?.disableSkills === true);
  const [allowSkillDownloads, setAllowSkillDownloads] = useState(
    props.workspace.settings?.allowSkillDownloads !== false,
  );
  const [allowMemories, setAllowMemories] = useState(props.workspace.settings?.aiMemories !== false);
  const [allowAgentMemories, setAllowAgentMemories] = useState(props.workspace.settings?.aiAgentMemories === true);
  const [skipApprovals, setSkipApprovals] = useState(props.workspace.settings?.aiSkipApprovals === true);
  const [aiControlsBusy, setAiControlsBusy] = useState(false);
  const [transcriptionConfig, setTranscriptionConfig] = useState<AiConfigView | null>(null);
  const [transcriptionProvider, setTranscriptionProvider] = useState("none");
  const [transcriptionApiKey, setTranscriptionApiKey] = useState("");
  const [transcriptionBaseUrl, setTranscriptionBaseUrl] = useState("");
  const [transcriptionModel, setTranscriptionModel] = useState("");
  const [removeTranscriptionKey, setRemoveTranscriptionKey] = useState(false);
  const [transcriptionBusy, setTranscriptionBusy] = useState(false);
  const [webSearchConfig, setWebSearchConfig] = useState<WebSearchConfigView | null>(null);
  const [webSearchEnabled, setWebSearchEnabled] = useState(props.workspace.settings?.aiWebSearch === true);
  const [webBrowserEnabled, setWebBrowserEnabled] = useState(props.workspace.settings?.aiBrowserEnabled === true);
  const [webSearchProvider, setWebSearchProvider] = useState("none");
  const [webSearchApiKey, setWebSearchApiKey] = useState("");
  const [webSearchBaseUrl, setWebSearchBaseUrl] = useState("");
  const [removeWebSearchKey, setRemoveWebSearchKey] = useState(false);
  const [webSearchBusy, setWebSearchBusy] = useState(false);
  const [memories, setMemories] = useState<AiMemory[]>([]);
  const [memoriesEnabled, setMemoriesEnabled] = useState(props.workspace.settings?.aiMemories !== false);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [allowedModels, setAllowedModels] = useState<string[]>([]);
  const [modelRestrictionsEnabled, setModelRestrictionsEnabled] = useState(false);
  const [modelDraft, setModelDraft] = useState("");
  const [modelRestrictionsBusy, setModelRestrictionsBusy] = useState(false);
  const [assistantName, setAssistantName] = useState(props.user.aiAssistantName ?? "");
  const [assistantIcon, setAssistantIcon] = useState(props.user.aiAssistantIcon ?? "sparkles");
  const [assistantInstructions, setAssistantInstructions] = useState(props.user.aiAssistantInstructions ?? "");
  const [assistantPage, setAssistantPage] = useState<{ id: string; title: string } | null>(
    props.user.aiAssistantInstructionsPageId
      ? {
          id: props.user.aiAssistantInstructionsPageId,
          title: props.user.aiAssistantInstructionsPageTitle ?? "Untitled page",
        }
      : null,
  );
  const [assistantPagePickerOpen, setAssistantPagePickerOpen] = useState(false);
  const [assistantPageQuery, setAssistantPageQuery] = useState("");
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [templateQuery, setTemplateQuery] = useState("");
  const [assistantPages, setAssistantPages] = useState<Array<{ id: string; title: string }>>([]);
  const [assistantPagesLoading, setAssistantPagesLoading] = useState(false);
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [databases, setDatabases] = useState<Array<{ id: string; name: string }>>([]);
  const [defaultSkillDatabaseId, setDefaultSkillDatabaseId] = useState(
    typeof props.workspace.settings?.defaultSkillDatabaseId === "string"
      ? props.workspace.settings.defaultSkillDatabaseId
      : "",
  );
  const loadAi = useCallback(async () => {
    const result = await api.getWithRetry<{ config: AiConfigView }>(`/api/workspaces/${props.workspaceId}/ai/config`);
    setConfig(result.config);
    setProvider(["openai", "anthropic", "ollama"].includes(result.config.provider) ? result.config.provider : "none");
    setBaseUrl(result.config.baseUrl ?? "");
    setModel(result.config.model ?? "");
  }, [props.workspaceId]);
  const loadTranscription = useCallback(async () => {
    const result = await api.getWithRetry<{ config: AiConfigView }>(
      `/api/workspaces/${props.workspaceId}/ai/transcription-config`,
    );
    setTranscriptionConfig(result.config);
    setTranscriptionProvider(result.config.provider === "openai" ? "openai" : "none");
    setTranscriptionBaseUrl(result.config.baseUrl ?? "");
    setTranscriptionModel(result.config.model ?? "");
  }, [props.workspaceId]);
  const loadWebSearch = useCallback(async () => {
    const result = await api.getWithRetry<{ config: WebSearchConfigView }>(
      `/api/workspaces/${props.workspaceId}/ai/web-search-config`,
    );
    setWebSearchConfig(result.config);
    setWebSearchProvider(
      ["tavily", "brave", "serper"].includes(result.config.provider) ? result.config.provider : "none",
    );
    setWebSearchBaseUrl(result.config.baseUrl ?? "");
  }, [props.workspaceId]);
  const loadMemories = useCallback(async () => {
    const result = await api.getWithRetry<{ enabled: boolean; memories: AiMemory[] }>(
      `/api/workspaces/${props.workspaceId}/ai/memories`,
    );
    setMemories(result.memories);
    setMemoriesEnabled(result.enabled);
  }, [props.workspaceId]);
  const loadModelPolicy = useCallback(async () => {
    const status = await api.getWithRetry<{ policy?: { allowedModels?: unknown } }>(
      `/api/workspaces/${props.workspaceId}/ai/status`,
    );
    const models = Array.isArray(status.policy?.allowedModels)
      ? status.policy.allowedModels.filter((item): item is string => typeof item === "string")
      : [];
    setAllowedModels(models);
    setModelRestrictionsEnabled(models.length > 0);
  }, [props.workspaceId]);
  const loadDatabases = useCallback(async () => {
    const result = await api.getWithRetry<{ databases: Array<{ id: string; name: string }> }>(
      `/api/workspaces/${props.workspaceId}/databases`,
    );
    setDatabases(result.databases);
  }, [props.workspaceId]);
  useEffect(() => {
    void Promise.all([
      loadAi(),
      loadTranscription(),
      loadWebSearch(),
      loadMemories(),
      loadModelPolicy(),
      loadDatabases(),
    ]).catch((caught) => notify(errorMessage(caught), "error"));
  }, [loadAi, loadTranscription, loadWebSearch, loadMemories, loadModelPolicy, loadDatabases, notify]);
  useEffect(() => {
    setAssistantName(props.user.aiAssistantName ?? "");
    setAssistantIcon(props.user.aiAssistantIcon ?? "sparkles");
    setAssistantInstructions(props.user.aiAssistantInstructions ?? "");
    setAssistantPage(
      props.user.aiAssistantInstructionsPageId
        ? {
            id: props.user.aiAssistantInstructionsPageId,
            title: props.user.aiAssistantInstructionsPageTitle ?? "Untitled page",
          }
        : null,
    );
  }, [
    props.user.aiAssistantName,
    props.user.aiAssistantIcon,
    props.user.aiAssistantInstructions,
    props.user.aiAssistantInstructionsPageId,
    props.user.aiAssistantInstructionsPageTitle,
  ]);
  useEffect(() => {
    setDisableSkills(props.workspace.settings?.disableSkills === true);
    setAllowSkillDownloads(props.workspace.settings?.allowSkillDownloads !== false);
    setAllowMemories(props.workspace.settings?.aiMemories !== false);
    setAllowAgentMemories(props.workspace.settings?.aiAgentMemories === true);
    setSkipApprovals(props.workspace.settings?.aiSkipApprovals === true);
    setWebSearchEnabled(props.workspace.settings?.aiWebSearch === true);
    setWebBrowserEnabled(props.workspace.settings?.aiBrowserEnabled === true);
    setDefaultSkillDatabaseId(
      typeof props.workspace.settings?.defaultSkillDatabaseId === "string"
        ? props.workspace.settings.defaultSkillDatabaseId
        : "",
    );
  }, [
    props.workspace.settings?.disableSkills,
    props.workspace.settings?.allowSkillDownloads,
    props.workspace.settings?.aiMemories,
    props.workspace.settings?.aiAgentMemories,
    props.workspace.settings?.aiSkipApprovals,
    props.workspace.settings?.aiWebSearch,
    props.workspace.settings?.aiBrowserEnabled,
    props.workspace.settings?.defaultSkillDatabaseId,
  ]);
  if (!config || !transcriptionConfig || !webSearchConfig) return <LoadingBlock />;
  const savedKeyExists = config.hasApiKey;
  const currentAiModel = effectiveAiModel(config.provider, config.model);
  const currentModelBlocked =
    config.configured &&
    modelRestrictionsEnabled &&
    allowedModels.length > 0 &&
    !isModelAllowed(currentAiModel, allowedModels);
  const savedTranscriptionKeyExists = transcriptionConfig.hasApiKey;
  async function saveAiConfiguration() {
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        provider,
        baseUrl: baseUrl.trim() || null,
        model: model.trim() || null,
      };
      if (provider !== "none" && provider !== "ollama") {
        const key = apiKey.trim();
        if (key === " ") payload.apiKey = null;
        else if (key) payload.apiKey = key;
        if (!key && !savedKeyExists) throw new Error("Enter the API key.");
      }
      if (provider === "none") payload.apiKey = null;
      await api.put(`/api/workspaces/${props.workspaceId}/ai/config`, payload);
      setApiKey("");
      await loadAi();
      notify("AI configuration saved.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }
  async function saveAiControls() {
    setAiControlsBusy(true);
    try {
      const result = await api.patch<{ workspace: Workspace }>(`/api/workspaces/${props.workspaceId}`, {
        settings: {
          disableSkills,
          allowSkillDownloads,
          aiMemories: allowMemories,
          aiAgentMemories: allowAgentMemories,
          aiSkipApprovals: skipApprovals,
          defaultSkillDatabaseId: defaultSkillDatabaseId || null,
        },
      });
      props.onWorkspaceUpdate(result.workspace);
      await loadMemories();
      notify("Workspace AI controls saved.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setAiControlsBusy(false);
    }
  }
  async function openAssistantPagePicker() {
    setAssistantPageQuery("");
    setAssistantPagePickerOpen(true);
    setAssistantPagesLoading(true);
    try {
      const result = await api.getWithRetry<{
        pages: Array<{ id: string; title: string; inTrash?: boolean }>;
      }>(`/api/workspaces/${props.workspaceId}/pages`);
      setAssistantPages(
        result.pages
          .filter((page) => !page.inTrash)
          .map((page) => ({ id: page.id, title: page.title || "Untitled page" })),
      );
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setAssistantPagesLoading(false);
    }
  }
  async function saveAssistantProfile() {
    setAssistantBusy(true);
    try {
      const result = await api.patch<{ user: CurrentUser }>("/api/users/me", {
        aiAssistantName: assistantName.trim(),
        aiAssistantIcon: assistantIcon,
        aiAssistantInstructions: assistantInstructions.trim(),
        aiAssistantInstructionsPageId: assistantPage?.id ?? null,
      });
      props.onUserUpdate(result.user);
      notify("Assistant profile saved.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setAssistantBusy(false);
    }
  }
  function addAllowedModel() {
    const candidate = modelDraft.trim();
    if (!candidate) return;
    if (!/^[a-zA-Z0-9._:/*-]+$/.test(candidate)) {
      notify(
        "Model names can only contain letters, numbers, dots, colons, slashes, asterisks, underscores and hyphens.",
        "error",
      );
      return;
    }
    if (allowedModels.some((model) => model.toLowerCase() === candidate.toLowerCase())) {
      setModelDraft("");
      return;
    }
    if (allowedModels.length >= 50) {
      notify("At most 50 models can be allowed.", "error");
      return;
    }
    setAllowedModels([...allowedModels, candidate]);
    setModelDraft("");
  }
  async function saveModelRestrictions() {
    if (modelRestrictionsEnabled && allowedModels.length === 0) {
      notify("Add at least one allowed model.", "error");
      return;
    }
    setModelRestrictionsBusy(true);
    try {
      const models = modelRestrictionsEnabled ? allowedModels : [];
      await api.patch(`/api/workspaces/${props.workspaceId}/ai/policies`, { allowedModels: models });
      setAllowedModels(models);
      setModelRestrictionsEnabled(models.length > 0);
      notify("Model restrictions saved.");
      await loadModelPolicy().catch(() => undefined);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setModelRestrictionsBusy(false);
    }
  }
  async function saveWebSearchConfiguration() {
    setWebSearchBusy(true);
    try {
      const key = webSearchApiKey.trim();
      const hasSavedKey = webSearchConfig?.hasApiKey && !removeWebSearchKey;
      if (webSearchProvider !== "none" && !key && !hasSavedKey) {
        throw new Error("Enter the API key for the selected web search provider.");
      }
      const payload: Record<string, unknown> = {
        provider: webSearchProvider,
        baseUrl: webSearchProvider === "none" ? null : webSearchBaseUrl.trim() || null,
      };
      if (webSearchProvider === "none") payload.apiKey = null;
      else if (removeWebSearchKey && !key) payload.apiKey = null;
      else if (key) payload.apiKey = key;
      const savedConfig = await api.put<{ config: WebSearchConfigView }>(
        `/api/workspaces/${props.workspaceId}/ai/web-search-config`,
        payload,
      );
      const workspaceResult = await api.patch<{ workspace: Workspace }>(`/api/workspaces/${props.workspaceId}`, {
        settings: { aiWebSearch: webSearchEnabled, aiBrowserEnabled: webBrowserEnabled },
      });
      props.onWorkspaceUpdate(workspaceResult.workspace);
      setWebSearchConfig(savedConfig.config);
      setWebSearchProvider(
        ["tavily", "brave", "serper"].includes(savedConfig.config.provider) ? savedConfig.config.provider : "none",
      );
      setWebSearchBaseUrl(savedConfig.config.baseUrl ?? "");
      setWebSearchApiKey("");
      setRemoveWebSearchKey(false);
      notify("Web search settings saved.");
      await loadWebSearch().catch(() => undefined);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setWebSearchBusy(false);
    }
  }
  async function addMemory() {
    const content = memoryDraft.trim();
    if (!content) return;
    setMemoryBusy(true);
    try {
      const result = await api.post<{ memory: AiMemory }>(`/api/workspaces/${props.workspaceId}/ai/memories`, {
        content,
      });
      setMemoryDraft("");
      setMemories((current) => [result.memory, ...current.filter((item) => item.id !== result.memory.id)]);
      notify("Memory saved.");
      await loadMemories().catch(() => undefined);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setMemoryBusy(false);
    }
  }
  async function editMemory(memory: AiMemory) {
    const next = await prompt({
      title: "Edit memory",
      label: "Memory",
      defaultValue: memory.content,
      confirmLabel: "Save memory",
      placeholder: "What should Lume AI remember?",
    });
    if (next === null) return;
    const content = next.trim();
    if (!content) {
      notify("Enter the memory text.", "error");
      return;
    }
    try {
      const result = await api.patch<{ memory: AiMemory }>(`/api/ai/memories/${memory.id}`, { content });
      setMemories((current) => current.map((item) => (item.id === result.memory.id ? result.memory : item)));
      notify("Memory updated.");
      await loadMemories().catch(() => undefined);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function deleteMemory(memory: AiMemory) {
    const approved = await confirm({
      title: "Delete memory",
      message: `Delete "${memory.content.slice(0, 80)}${memory.content.length > 80 ? "..." : ""}"? Lume AI will stop using it in future chats.`,
      confirmLabel: "Delete memory",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/ai/memories/${memory.id}`);
      setMemories((current) => current.filter((item) => item.id !== memory.id));
      notify("Memory deleted.");
      await loadMemories().catch(() => undefined);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function saveTranscriptionConfiguration() {
    setTranscriptionBusy(true);
    try {
      const payload: Record<string, unknown> = {
        provider: transcriptionProvider,
        baseUrl: transcriptionBaseUrl.trim() || null,
        model: transcriptionModel.trim() || null,
      };
      const key = transcriptionApiKey.trim();
      if (transcriptionProvider === "openai") {
        if (removeTranscriptionKey) payload.apiKey = null;
        else if (key) payload.apiKey = key;
        const hasKey = !removeTranscriptionKey && (Boolean(key) || savedTranscriptionKeyExists);
        if (!hasKey && !payload.baseUrl) {
          throw new Error("Enter the API key or a base URL for the transcription provider.");
        }
      } else {
        payload.apiKey = null;
      }
      await api.put(`/api/workspaces/${props.workspaceId}/ai/transcription-config`, payload);
      setTranscriptionApiKey("");
      setRemoveTranscriptionKey(false);
      await loadTranscription();
      notify("Transcription configuration saved.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setTranscriptionBusy(false);
    }
  }
  const transcriptionProviderLabel =
    transcriptionConfig.provider === "openai" ? "OpenAI-compatible" : transcriptionConfig.provider;
  return (
    <div className="stack">
      <section className="card">
        <IconHeading icon="sparkles" style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>
          Lume AI
        </IconHeading>
        <p className="small" style={{ marginBottom: 12 }}>
          Choose the AI provider Lume uses for chat, writing, agents and automations. Your key is encrypted and is never
          shown again.
        </p>
        <div className="banner" style={{ marginBottom: 12 }}>
          Status:{" "}
          {config.configured ? `AI is ready (${config.provider})` : "AI is off. Add a provider below to enable it."}
        </div>
        <div className="field">
          <label className="label" htmlFor="ai-provider">
            Provider
          </label>
          <SelectMenu
            id="ai-provider"
            value={provider}
            ariaLabel="AI provider"
            options={[
              { value: "none", label: "None (disabled)", icon: "x" },
              { value: "openai", label: "OpenAI / OpenAI-compatible", icon: "sparkles" },
              { value: "anthropic", label: "Anthropic", icon: "sparkles" },
              { value: "ollama", label: "Ollama (local)", icon: "sparkles" },
            ]}
            onChange={setProvider}
          />
        </div>
        {provider !== "none" ? (
          <>
            <div className="field">
              <label className="label" htmlFor="ai-base-url">
                API base URL {provider === "ollama" ? "(required)" : "(optional)"}
              </label>
              <input
                id="ai-base-url"
                className="input"
                placeholder={
                  provider === "openai"
                    ? "https://api.openai.com/v1"
                    : provider === "anthropic"
                      ? "https://api.anthropic.com"
                      : "http://localhost:11434"
                }
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
              />
              {provider === "openai" ? (
                <p className="small" style={{ marginTop: 4 }}>
                  Accepts the base URL (e.g., https://api.openai.com/v1) or the full endpoint (.../chat/completions).
                </p>
              ) : null}
            </div>
            {provider !== "ollama" ? (
              <div className="field">
                <label className="label" htmlFor="ai-api-key">
                  API key
                </label>
                <input
                  id="ai-api-key"
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder={config.hasApiKey ? "Saved key - leave blank to keep" : "Enter your API key"}
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                />
                {config.hasApiKey ? (
                  <label className="checkbox-row" style={{ marginTop: 6 }}>
                    <input type="checkbox" onChange={(event) => setApiKey(event.target.checked ? " " : "")} /> Remove
                    saved key
                  </label>
                ) : null}
              </div>
            ) : null}
            <div className="field">
              <label className="label" htmlFor="ai-model">
                Model (optional)
              </label>
              <input
                id="ai-model"
                className="input"
                placeholder={
                  provider === "openai"
                    ? "gpt-4o-mini"
                    : provider === "anthropic"
                      ? "claude-3-5-haiku-latest"
                      : "llama3.2"
                }
                value={model}
                onChange={(event) => setModel(event.target.value)}
              />
            </div>
          </>
        ) : null}
      </section>
      <section className="card">
        <IconHeading icon="bot" style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>
          Your AI assistant
        </IconHeading>
        <p className="small" style={{ marginBottom: 12 }}>
          Personalize how Lume AI refers to itself and behaves in your conversations. These settings are private to you.
        </p>
        <div className="field">
          <label className="label" htmlFor="ai-assistant-name">
            Assistant name
          </label>
          <input
            id="ai-assistant-name"
            className="input"
            maxLength={60}
            placeholder="Lume AI"
            value={assistantName}
            onChange={(event) => setAssistantName(event.target.value)}
          />
        </div>
        <div className="field">
          <span className="label" id="ai-assistant-appearance-label">
            Assistant appearance
          </span>
          <div
            className="row"
            role="group"
            aria-labelledby="ai-assistant-appearance-label"
            style={{ gap: 6, flexWrap: "wrap" }}
          >
            {AI_ASSISTANT_ICONS.map((icon) => (
              <button
                key={icon}
                type="button"
                className={`btn btn-sm${assistantIcon === icon ? " btn-primary" : ""}`}
                aria-label={AI_ASSISTANT_ICON_LABELS[icon]}
                aria-pressed={assistantIcon === icon}
                title={AI_ASSISTANT_ICON_LABELS[icon]}
                onClick={() => setAssistantIcon(icon)}
              >
                <Icon name={icon} size={14} />
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label className="label" htmlFor="ai-assistant-instructions">
            Assistant instructions
          </label>
          <textarea
            id="ai-assistant-instructions"
            className="textarea"
            rows={4}
            maxLength={10_000}
            placeholder="Tell Lume AI how to respond, e.g. be concise and cite sources."
            value={assistantInstructions}
            onChange={(event) => setAssistantInstructions(event.target.value)}
          />
          <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 8 }}>
            {AI_ASSISTANT_INSTRUCTION_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="btn btn-sm"
                title={preset.description}
                aria-label={`Use ${preset.label} preset`}
                onClick={() => setAssistantInstructions(preset.instructions)}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setTemplateQuery("");
                setTemplatePickerOpen(true);
              }}
            >
              <Icon name="search" size={14} /> Browse templates
            </button>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => void openAssistantPagePicker()}>
              <Icon name="file-text" size={14} /> {assistantPage ? "Change page" : "Use a page"}
            </button>
            {assistantPage ? (
              <>
                <span className="chip">
                  <Icon name="file-text" size={13} /> {assistantPage.title}
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove instructions page ${assistantPage.title}`}
                    onClick={() => setAssistantPage(null)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </span>
                <Link className="btn btn-sm" to={`/app/page/${assistantPage.id}`}>
                  <Icon name="external-link" size={14} /> Open page
                </Link>
              </>
            ) : null}
          </div>
          <p className="small muted" style={{ marginTop: 6 }}>
            Choose a preset, write your own style or use an existing page. Instructions apply to your personal AI
            conversations and do not override custom agents.
          </p>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={assistantBusy}
            onClick={() => void saveAssistantProfile()}
          >
            {assistantBusy ? <Spinner /> : <Icon name="check" size={14} />} Save assistant profile
          </button>
        </div>
      </section>
      <section className="card">
        <IconHeading icon="sliders" style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>
          Workspace AI controls
        </IconHeading>
        <p className="small" style={{ marginBottom: 12 }}>
          Control how members and agents can use skills and memories, and whether skills can be downloaded for local
          use.
        </p>
        <div className="stack" style={{ gap: 8 }}>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={disableSkills}
              onChange={(event) => setDisableSkills(event.target.checked)}
            />
            Disable skills for this workspace
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={allowSkillDownloads}
              onChange={(event) => setAllowSkillDownloads(event.target.checked)}
            />
            Allow members to download skills
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={allowMemories}
              onChange={(event) => setAllowMemories(event.target.checked)}
            />
            Allow members to use memories
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={allowAgentMemories}
              onChange={(event) => setAllowAgentMemories(event.target.checked)}
            />
            Allow custom agents to use memories
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={skipApprovals}
              onChange={(event) => setSkipApprovals(event.target.checked)}
            />
            Allow MCP write tools to skip approval
          </label>
          <p className="small muted" style={{ margin: 0 }}>
            When skills are disabled, members cannot create, edit, run or delete skills. Downloads export a skill as a
            Markdown file. Memories are private to each member and are only used in their own chats; custom agent
            memories are shared with everyone who can chat with that agent. When MCP write approval is skipped,
            create_page, append_blocks and create_comment no longer require confirm=true (capabilities and permissions
            still apply).
          </p>
        </div>
        <div className="field" style={{ marginTop: 12 }}>
          <label className="label" htmlFor="default-skill-database">
            Default skills database
          </label>
          <SelectMenu
            id="default-skill-database"
            value={defaultSkillDatabaseId}
            ariaLabel="Default skills database"
            options={[
              { value: "", label: "None", icon: "x" },
              ...databases.map((database) => ({
                value: database.id,
                label: database.name,
                icon: "database" as const,
              })),
            ]}
            onChange={setDefaultSkillDatabaseId}
          />
          <p className="small muted" style={{ marginTop: 4 }}>
            New skills created by members are added to this database by default.
          </p>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={aiControlsBusy}
            onClick={() => void saveAiControls()}
          >
            {aiControlsBusy ? <Spinner /> : <Icon name="check" size={14} />} Save AI controls
          </button>
        </div>
      </section>
      <section className="card">
        <IconHeading icon="sliders" style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>
          Model restrictions
        </IconHeading>
        <p className="small" style={{ marginBottom: 12 }}>
          Limit which AI models members and custom agents can use in this workspace. Leave off to allow every model
          configured by the workspace provider.
        </p>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={modelRestrictionsEnabled}
            onChange={(event) => setModelRestrictionsEnabled(event.target.checked)}
          />
          Restrict AI models for this workspace
        </label>
        {modelRestrictionsEnabled ? (
          <>
            <div className="row" style={{ gap: 8, marginTop: 10 }}>
              <input
                className="input"
                style={{ flex: 1 }}
                aria-label="Add allowed model"
                placeholder="e.g. gpt-4o-mini or claude-*"
                value={modelDraft}
                onChange={(event) => setModelDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    addAllowedModel();
                  }
                }}
              />
              <button type="button" className="btn btn-primary" disabled={!modelDraft.trim()} onClick={addAllowedModel}>
                <Icon name="plus" size={14} /> Add model
              </button>
            </div>
            <p className="small muted" style={{ margin: "6px 0 0" }}>
              Use * at the end for a prefix match (for example, claude-* allows every Claude model).
            </p>
            {allowedModels.length === 0 ? (
              <p className="small" style={{ marginTop: 8 }}>
                No models allowed yet.
              </p>
            ) : (
              <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                {allowedModels.map((model) => (
                  <span key={model} className="chip">
                    {model}
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove ${model}`}
                      onClick={() => setAllowedModels((current) => current.filter((item) => item !== model))}
                    >
                      <Icon name="x" size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="small muted" style={{ marginTop: 8 }}>
            All models are allowed.
          </p>
        )}
        {currentModelBlocked ? (
          <div className="banner" style={{ marginTop: 10 }}>
            Current model "{currentAiModel}" is not in the allowed list. AI calls will be blocked until it is allowed or
            the workspace model changes.
          </div>
        ) : null}
        {config.configured && currentAiModel ? (
          <p className="small muted" style={{ marginTop: 8 }}>
            Current model: {currentAiModel}
          </p>
        ) : null}
        <div className="row" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={modelRestrictionsBusy}
            onClick={() => void saveModelRestrictions()}
          >
            {modelRestrictionsBusy ? <Spinner /> : <Icon name="check" size={14} />} Save model restrictions
          </button>
        </div>
      </section>
      <section className="card">
        <IconHeading icon="search" style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>
          Web search
        </IconHeading>
        <p className="small" style={{ marginBottom: 12 }}>
          Let Lume AI search the web for current information during chat. Choose a search provider and add its API key.
          The key is encrypted and is never shown again.
        </p>
        <div className="banner" style={{ marginBottom: 12 }}>
          {webSearchConfig.configured
            ? `Web search is ready (${WEB_SEARCH_PROVIDER_LABELS[webSearchConfig.provider] ?? webSearchConfig.provider})`
            : webSearchEnabled
              ? "Web search is enabled but no provider is configured. Add a provider below."
              : "Web search is off. Enable it and add a provider to let chat search the web."}
        </div>
        <div className="stack" style={{ gap: 8, marginBottom: 12 }}>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={webSearchEnabled}
              onChange={(event) => setWebSearchEnabled(event.target.checked)}
            />
            Allow web search in chat
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={webBrowserEnabled}
              onChange={(event) => setWebBrowserEnabled(event.target.checked)}
            />
            Allow AI to browse web pages
          </label>
          <p className="small muted" style={{ margin: 0 }}>
            Fetches readable text from public pages linked in chat or from the top web search results. Private network
            addresses are blocked.
          </p>
        </div>
        <div className="field">
          <label className="label" htmlFor="web-search-provider">
            Web search provider
          </label>
          <SelectMenu
            id="web-search-provider"
            value={webSearchProvider}
            ariaLabel="Web search provider"
            options={[
              { value: "none", label: "None (disabled)", icon: "x" },
              { value: "tavily", label: "Tavily", icon: "search" },
              { value: "brave", label: "Brave Search", icon: "search" },
              { value: "serper", label: "Serper", icon: "search" },
            ]}
            onChange={setWebSearchProvider}
          />
        </div>
        {webSearchProvider !== "none" ? (
          <>
            <div className="field">
              <label className="label" htmlFor="web-search-api-key">
                Web search API key
              </label>
              <input
                id="web-search-api-key"
                className="input"
                type="password"
                autoComplete="off"
                placeholder={
                  webSearchConfig.hasApiKey && !removeWebSearchKey
                    ? "Saved key - leave blank to keep"
                    : "Enter your search provider API key"
                }
                value={webSearchApiKey}
                onChange={(event) => {
                  setWebSearchApiKey(event.target.value);
                  if (event.target.value.trim()) setRemoveWebSearchKey(false);
                }}
              />
              {webSearchConfig.hasApiKey ? (
                <label className="checkbox-row" style={{ marginTop: 6 }}>
                  <input
                    type="checkbox"
                    checked={removeWebSearchKey}
                    onChange={(event) => setRemoveWebSearchKey(event.target.checked)}
                  />{" "}
                  Remove saved web search key
                </label>
              ) : null}
            </div>
            <div className="field">
              <label className="label" htmlFor="web-search-base-url">
                Web search base URL (optional)
              </label>
              <input
                id="web-search-base-url"
                className="input"
                placeholder={
                  webSearchProvider === "tavily"
                    ? "https://api.tavily.com"
                    : webSearchProvider === "brave"
                      ? "https://api.search.brave.com"
                      : "https://google.serper.dev"
                }
                value={webSearchBaseUrl}
                onChange={(event) => setWebSearchBaseUrl(event.target.value)}
              />
              <p className="small" style={{ marginTop: 4 }}>
                Override the provider endpoint only when using a compatible self-hosted or regional service.
              </p>
            </div>
          </>
        ) : null}
        <div className="row" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={webSearchBusy}
            onClick={() => void saveWebSearchConfiguration()}
          >
            {webSearchBusy ? <Spinner /> : <Icon name="check" size={14} />} Save web search
          </button>
        </div>
      </section>
      <section className="card">
        <IconHeading icon="sparkles" style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>
          Memories
        </IconHeading>
        <p className="small" style={{ marginBottom: 12 }}>
          Save facts and preferences for Lume AI to remember in future chats. Personal memories are private to you and
          are only included when you chat with Personal AI.
        </p>
        {!memoriesEnabled ? (
          <div className="banner" style={{ marginBottom: 12 }}>
            Memories are disabled for this workspace. An owner or admin can enable them in Workspace AI controls.
          </div>
        ) : null}
        <div className="row" style={{ gap: 8, marginBottom: 12 }}>
          <input
            className="input"
            style={{ flex: 1 }}
            aria-label="New memory"
            placeholder="e.g. Prefer concise answers with bullet points"
            value={memoryDraft}
            disabled={!memoriesEnabled || memoryBusy}
            onChange={(event) => setMemoryDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void addMemory();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!memoriesEnabled || memoryBusy || !memoryDraft.trim()}
            onClick={() => void addMemory()}
          >
            {memoryBusy ? <Spinner /> : <Icon name="plus" size={14} />} Add memory
          </button>
        </div>
        {memories.length === 0 ? (
          <p className="small" style={{ margin: 0 }}>
            No memories saved yet.
          </p>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {memories.map((memory) => (
              <div key={memory.id} className="item-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div>{memory.content}</div>
                  <div className="small muted">Updated {formatDate(memory.updatedAt)}</div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Edit memory: ${memory.content}`}
                  onClick={() => void editMemory(memory)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  aria-label={`Delete memory: ${memory.content}`}
                  onClick={() => void deleteMemory(memory)}
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="card">
        <IconHeading icon="audio" style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>
          Audio transcription
        </IconHeading>
        <p className="small" style={{ marginBottom: 12 }}>
          Choose the speech-to-text provider used to transcribe meeting recordings. It is configured independently from
          Lume AI, so you can use a different provider for text and audio. Your key is encrypted and is never shown
          again.
        </p>
        <div className="banner" style={{ marginBottom: 12 }}>
          {transcriptionConfig.configured
            ? `Audio transcription is ready (${transcriptionProviderLabel})`
            : "Audio transcription is off. Add a provider below to transcribe meeting audio."}
        </div>
        <div className="field">
          <label className="label" htmlFor="transcription-provider">
            Provider
          </label>
          <SelectMenu
            id="transcription-provider"
            value={transcriptionProvider}
            ariaLabel="Transcription provider"
            options={[
              { value: "none", label: "None (disabled)", icon: "x" },
              { value: "openai", label: "OpenAI-compatible Whisper", icon: "sparkles" },
            ]}
            onChange={setTranscriptionProvider}
          />
        </div>
        {transcriptionProvider !== "none" ? (
          <>
            <div className="field">
              <label className="label" htmlFor="transcription-base-url">
                API base URL (required for local servers without a key)
              </label>
              <input
                id="transcription-base-url"
                className="input"
                placeholder="https://api.openai.com/v1"
                value={transcriptionBaseUrl}
                onChange={(event) => setTranscriptionBaseUrl(event.target.value)}
              />
              <p className="small" style={{ marginTop: 4 }}>
                Accepts the base URL (e.g., https://api.openai.com/v1) or the full endpoint (.../audio/transcriptions).
              </p>
            </div>
            <div className="field">
              <label className="label" htmlFor="transcription-api-key">
                API key
              </label>
              <input
                id="transcription-api-key"
                className="input"
                type="password"
                autoComplete="off"
                placeholder={
                  transcriptionConfig.hasApiKey && !removeTranscriptionKey
                    ? "Saved key - leave blank to keep"
                    : "Enter your API key"
                }
                value={transcriptionApiKey}
                onChange={(event) => {
                  setTranscriptionApiKey(event.target.value);
                  if (event.target.value.trim()) setRemoveTranscriptionKey(false);
                }}
              />
              {transcriptionConfig.hasApiKey ? (
                <label className="checkbox-row" style={{ marginTop: 6 }}>
                  <input
                    type="checkbox"
                    checked={removeTranscriptionKey}
                    onChange={(event) => setRemoveTranscriptionKey(event.target.checked)}
                  />{" "}
                  Remove saved key
                </label>
              ) : null}
            </div>
            <div className="field">
              <label className="label" htmlFor="transcription-model">
                Model (optional)
              </label>
              <input
                id="transcription-model"
                className="input"
                placeholder="whisper-1"
                value={transcriptionModel}
                onChange={(event) => setTranscriptionModel(event.target.value)}
              />
            </div>
          </>
        ) : null}
      </section>
      <div className="settings-save-bar" style={{ gap: 8 }}>
        <button
          type="button"
          className="btn"
          disabled={transcriptionBusy}
          onClick={() => void saveTranscriptionConfiguration()}
        >
          Save transcription
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void saveAiConfiguration()}>
          Save settings
        </button>
      </div>
      {templatePickerOpen ? (
        <Modal title="Instruction templates" onClose={() => setTemplatePickerOpen(false)} wide>
          <div className="stack">
            <p className="small" style={{ margin: 0 }}>
              Choose a template to prefill your assistant instructions, then customize it as needed.
            </p>
            <input
              className="input"
              aria-label="Search instruction templates"
              placeholder="Search by name, category or description"
              value={templateQuery}
              onChange={(event) => setTemplateQuery(event.target.value)}
            />
            <div className="stack" style={{ gap: 8, maxHeight: 380, overflowY: "auto" }}>
              {AI_ASSISTANT_INSTRUCTION_TEMPLATES.filter((template) =>
                `${template.name} ${template.category} ${template.description}`
                  .toLowerCase()
                  .includes(templateQuery.trim().toLowerCase()),
              ).length === 0 ? (
                <p className="small" style={{ margin: 0 }}>
                  No instruction templates match your search.
                </p>
              ) : (
                AI_ASSISTANT_INSTRUCTION_TEMPLATES.filter((template) =>
                  `${template.name} ${template.category} ${template.description}`
                    .toLowerCase()
                    .includes(templateQuery.trim().toLowerCase()),
                ).map((template) => (
                  <article key={template.id} className="connection-card" aria-label={template.name}>
                    <div className="row-between" style={{ gap: 8 }}>
                      <strong>{template.name}</strong>
                      <span className="badge badge-muted">{template.category}</span>
                    </div>
                    <p className="small muted" style={{ margin: "6px 0 8px" }}>
                      {template.description}
                    </p>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        setAssistantInstructions(template.instructions);
                        setTemplatePickerOpen(false);
                      }}
                    >
                      Use template
                    </button>
                  </article>
                ))
              )}
            </div>
          </div>
        </Modal>
      ) : null}
      {assistantPagePickerOpen ? (
        <Modal title="Use a page as instructions" onClose={() => setAssistantPagePickerOpen(false)} wide>
          <div className="stack">
            <p className="small" style={{ margin: 0 }}>
              The content of the selected page is included with your personal assistant instructions when you chat.
            </p>
            <input
              className="input"
              aria-label="Search pages"
              placeholder="Search pages by title"
              value={assistantPageQuery}
              onChange={(event) => setAssistantPageQuery(event.target.value)}
            />
            {assistantPagesLoading ? (
              <LoadingBlock />
            ) : (
              <div className="stack" style={{ gap: 6, maxHeight: 320, overflowY: "auto" }}>
                {assistantPages.filter((page) =>
                  page.title.toLowerCase().includes(assistantPageQuery.trim().toLowerCase()),
                ).length === 0 ? (
                  <p className="small" style={{ margin: 0 }}>
                    No pages found.
                  </p>
                ) : (
                  assistantPages
                    .filter((page) => page.title.toLowerCase().includes(assistantPageQuery.trim().toLowerCase()))
                    .map((page) => (
                      <button
                        key={page.id}
                        type="button"
                        className="btn"
                        style={{ justifyContent: "flex-start" }}
                        onClick={() => {
                          setAssistantPage({ id: page.id, title: page.title });
                          setAssistantPagePickerOpen(false);
                        }}
                      >
                        <Icon name="file-text" size={14} /> {page.title}
                      </button>
                    ))
                )}
              </div>
            )}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
