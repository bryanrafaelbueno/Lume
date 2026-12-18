import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate, useLocale } from "../i18n";
import type { PageSummary, UserSummary, Workspace } from "../types";
import type { CurrentUser } from "./Auth";
import { Icon, PageIcon } from "./Icon";
import { IconPicker } from "./IconPicker";
import { Avatar, EmptyState, errorMessage, LoadingBlock, useToast } from "./ui";

const TABS = [
  ["profile", "Profile and account"],
  ["workspace", "Workspace"],
  ["members", "Members and invitations"],
  ["teamspaces", "Teamspaces"],
  ["groups", "Groups"],
  ["integrations", "Integrations"],
  ["importexport", "Import and export"],
  ["ai", "AI"],
  ["about", "About"],
] as const;

function SaveSettingsBar(props: { disabled?: boolean; onClick: () => void }) {
  return (
    <div className="settings-save-bar">
      <button type="button" className="btn btn-primary" disabled={props.disabled} onClick={props.onClick}>
        Save settings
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
  const [tab, setTab] = useState<string>("profile");
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>{t("settings.title")}</h1>
          <p className="page-subtitle">Account, workspace, members, integrations, and data.</p>
        </div>
      </div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="settings-content">
          {tab === "profile" ? (
            <ProfileTab workspaceId={props.workspaceId} user={props.user} onUserUpdate={props.onUserUpdate} />
          ) : null}
          {tab === "workspace" ? (
            <WorkspaceTab
              workspace={props.workspace}
              workspaceId={props.workspaceId}
              onWorkspaceUpdate={props.onWorkspaceUpdate}
            />
          ) : null}
          {tab === "members" ? <MembersTab workspaceId={props.workspaceId} /> : null}
          {tab === "teamspaces" ? <TeamspacesTab workspaceId={props.workspaceId} /> : null}
          {tab === "groups" ? <GroupsTab workspaceId={props.workspaceId} /> : null}
          {tab === "integrations" ? <IntegrationsTab workspaceId={props.workspaceId} /> : null}
          {tab === "importexport" ? (
            <ImportExportTab workspaceId={props.workspaceId} onChanged={props.onChanged} />
          ) : null}
          {tab === "ai" ? <AiSettingsTab workspaceId={props.workspaceId} /> : null}
          {tab === "about" ? <AboutTab /> : null}
        </div>
      </div>
    </div>
  );
}

function ProfileTab(props: { workspaceId: string; user: CurrentUser; onUserUpdate: (user: CurrentUser) => void }) {
  const { notify } = useToast();
  const [name, setName] = useState(props.user.name);
  const [timezone, setTimezone] = useState(props.user.timezone || "UTC");
  const [avatarIcon, setAvatarIcon] = useState<string | null>(props.user.avatarIcon ?? null);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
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
      const result = await api.patch<{ user: CurrentUser }>("/api/users/me", {
        name,
        timezone,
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
          <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Profile</h2>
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
                Change profile icon
              </button>
              {avatarIcon ? (
                <button type="button" className="btn btn-ghost" onClick={() => void applyProfileIcon(null)}>
                  Reset profile icon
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
              onChange={(event) => setTimezone(event.target.value)}
              placeholder="America/Sao_Paulo"
            />
          </div>
          <div className="field">
            <label className="label">Email</label>
            <div className="panel">{props.user.email}</div>
          </div>
        </section>
        <section className="card">
          <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Two-factor authentication (TOTP)</h2>
          <p className="small" style={{ marginBottom: 8 }}>
            Status: {props.user.mfaEnabled ? "enabled" : "disabled"}.
          </p>
          {!props.user.mfaEnabled ? (
            !mfaSetup ? (
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  try {
                    setMfaSetup(await api.post<{ secret: string; otpauthUrl: string }>("/api/auth/mfa/setup", {}));
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Set up MFA
              </button>
            ) : (
              <div className="stack">
                <p className="small">
                  Add this to your authenticator app: <code className="code-block">{mfaSetup.otpauthUrl}</code>
                </p>
                <div className="row">
                  <input
                    className="input"
                    style={{ maxWidth: 160 }}
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="6-digit code"
                    aria-label="MFA code"
                    value={mfaCode}
                    onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, ""))}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={async () => {
                      try {
                        await api.post("/api/auth/mfa/verify", { code: mfaCode });
                        props.onUserUpdate({ ...props.user, mfaEnabled: true });
                        setMfaSetup(null);
                        notify("MFA enabled.");
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    Enable MFA
                  </button>
                </div>
              </div>
            )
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
                Disable MFA
              </button>
            </div>
          )}
        </section>
        <section className="card">
          <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Password</h2>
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
            Change password
          </button>
        </section>
        <section className="card">
          <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Active sessions</h2>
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
                    Revoke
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
    </>
  );
}

function WorkspaceTab(props: {
  workspace: Workspace;
  workspaceId: string;
  onWorkspaceUpdate: (workspace: Workspace) => void;
}) {
  const { notify } = useToast();
  const [name, setName] = useState(props.workspace.name);
  const [icon, setIcon] = useState(props.workspace.icon);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [settings, setSettings] = useState<Record<string, unknown>>(props.workspace.settings ?? {});
  const [importStatus, setImportStatus] = useState<string | null>(null);
  useEffect(() => {
    setSettings(props.workspace.settings ?? {});
    setIcon(props.workspace.icon);
    setName(props.workspace.name);
  }, [props.workspace]);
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
    ["aiEnabled", "Enable AI features"],
    ["aiPiiRedaction", "Redact PII before sending to AI"],
    ["aiRequireConsent", "Require consent for meeting recordings"],
    ["aiAgentIntersectionPolicy", "Agents only respond within the intersection of user permissions"],
  ];
  async function save() {
    try {
      const editableSettings: Record<string, unknown> = {};
      for (const [key] of flags) {
        if (key in settings) editableSettings[key] = Boolean(settings[key]);
      }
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
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>General</h2>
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
          <label className="label">Workspace URL</label>
          <div className="panel">
            /app · public slug: <code>{props.workspace.slug}</code>
          </div>
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Policies and security</h2>
        <div className="stack">
          {flags.map(([key, label]) => (
            <label key={key} className="checkbox-row">
              <input
                type="checkbox"
                checked={Boolean(settings[key])}
                onChange={(event) => setSettings({ ...settings, [key]: event.target.checked })}
              />{" "}
              {label}
            </label>
          ))}
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Search index</h2>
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
          Reindex search
        </button>
        {importStatus ? (
          <p className="small" style={{ marginTop: 8 }}>
            {importStatus}
          </p>
        ) : null}
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Danger zone</h2>
        <button
          type="button"
          className="btn btn-danger"
          onClick={async () => {
            if (!window.confirm("Delete the workspace? All data will become inaccessible.")) return;
            try {
              await api.delete(`/api/workspaces/${props.workspaceId}`);
              notify("Workspace deleted. Reloading…");
              window.location.href = "/app";
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Delete workspace
        </button>
      </section>
      <SaveSettingsBar onClick={() => void save()} />
    </div>
  );
}

function MembersTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const { t } = useLocale();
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
  if (!data) return <LoadingBlock />;
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Invite person</h2>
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
          <select
            className="select"
            style={{ width: "auto" }}
            aria-label="Role"
            value={role}
            onChange={(event) => setRole(event.target.value)}
          >
            <option value="member">Member</option>
            <option value="admin">Admin</option>
            <option value="restricted">Restricted member</option>
            <option value="guest">Guest</option>
            <option value="owner">Owner</option>
          </select>
          {role === "guest" ? (
            <>
              <select
                className="select"
                style={{ maxWidth: 200 }}
                aria-label="Guest page"
                value={pageId}
                onChange={(event) => setPageId(event.target.value)}
              >
                <option value="">Page…</option>
                {pages.map((page) => (
                  <option key={page.id} value={page.id}>
                    {page.title || "Untitled"}
                  </option>
                ))}
              </select>
              <select
                className="select"
                style={{ width: "auto" }}
                aria-label="Guest level"
                value={level}
                onChange={(event) => setLevel(event.target.value)}
              >
                <option value="view">View</option>
                <option value="comment">Comment</option>
                <option value="edit">Edit</option>
                <option value="full">Full</option>
              </select>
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
            {t("common.invite")}
          </button>
        </div>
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
                  void navigator.clipboard?.writeText(`${window.location.origin}/invite/${inviteToken}`);
                  notify("Invitation link copied.");
                }}
              >
                Copy link
              </button>
            </div>
          </div>
        ) : null}
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Members ({data.members.length})</h2>
        <div className="stack">
          {data.members.map((member) => (
            <div key={member.userId} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{member.name}</strong>
                <div className="small">{member.email}</div>
              </div>
              <select
                className="select input-sm"
                style={{ width: "auto" }}
                aria-label={`Role for ${member.name}`}
                value={member.role}
                onChange={async (event) => {
                  try {
                    await api.patch(`/api/workspaces/${props.workspaceId}/members/${member.userId}`, {
                      role: event.target.value,
                    });
                    await load();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                <option value="owner">Owner</option>
                <option value="admin">Admin</option>
                <option value="member">Member</option>
                <option value="restricted">Restricted</option>
                <option value="guest">Guest</option>
              </select>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  if (!window.confirm(`Remove ${member.name}?`)) return;
                  try {
                    await api.delete(`/api/workspaces/${props.workspaceId}/members/${member.userId}`);
                    await load();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
        {data.invitations.length > 0 ? (
          <>
            <h3 style={{ fontSize: "var(--text-md)", margin: "14px 0 6px" }}>Pending invitations</h3>
            {data.invitations.map((invitation) => (
              <div key={invitation.id} className="small">
                {invitation.email} · {invitation.role} · expires {formatDate(invitation.expiresAt)}
              </div>
            ))}
          </>
        ) : null}
      </section>
    </div>
  );
}

function TeamspacesTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [teamspaces, setTeamspaces] = useState<
    Array<{
      id: string;
      name: string;
      description: string;
      privacy: string;
      isDefault: boolean;
      defaultLevel: string;
      archivedAt: string | null;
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
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>New teamspace</h2>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="Teamspace name"
            aria-label="Teamspace name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <select
            className="select"
            style={{ width: "auto" }}
            aria-label="Privacy"
            value={privacy}
            onChange={(event) => setPrivacy(event.target.value)}
          >
            <option value="open">Open</option>
            <option value="closed">Closed</option>
            <option value="private">Private</option>
          </select>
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
                await load();
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            Create
          </button>
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Teamspaces</h2>
        {teamspaces.length === 0 ? (
          <EmptyState title="No teamspaces" />
        ) : (
          teamspaces.map((team) => (
            <div key={team.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{team.name}</strong>
                <div className="small">
                  {team.privacy} · default level {team.defaultLevel} {team.isDefault ? "· default" : ""}{" "}
                  {team.archivedAt ? "· archived" : ""}
                </div>
              </div>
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
                {team.isDefault ? "Remove default" : "Make default"}
              </button>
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
                Join
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function GroupsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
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
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>New group</h2>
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
          Create group
        </button>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>Groups</h2>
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
                  if (!window.confirm(`Delete group ${group.name}?`)) return;
                  await api.delete(`/api/workspaces/${props.workspaceId}/groups/${group.id}`);
                  await load();
                }}
              >
                Delete
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

export function IntegrationsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [catalog, setCatalog] = useState<
    Array<{
      id: string;
      name: string;
      description: string;
      actions: string[];
      configured: boolean;
      envVars: string[];
    }>
  >([]);
  const [connections, setConnections] = useState<Array<{ id: string; provider: string; name: string; status: string }>>(
    [],
  );
  const [oauth, setOauth] = useState<{
    googleConfigured: boolean;
    connections: Array<{ id: string; provider: string; email: string; status: string }>;
  } | null>(null);
  const load = useCallback(async () => {
    const [catalogResult, connResult, oauthResult] = await Promise.all([
      api.get<{ providers: typeof catalog }>("/api/integrations/catalog"),
      api.get<{ connections: typeof connections }>(`/api/workspaces/${props.workspaceId}/integrations`),
      api.get<NonNullable<typeof oauth>>(`/api/workspaces/${props.workspaceId}/oauth-connections`),
    ]);
    setCatalog(catalogResult.providers);
    setConnections(connResult.connections);
    setOauth(oauthResult);
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>Google account</h2>
        <p className="small" style={{ marginBottom: 10 }}>
          Connect your Google account to use Gmail and Google Calendar with Lume. You can disconnect it at any time.
        </p>
        {oauth && !oauth.googleConfigured ? (
          <div className="banner" style={{ marginBottom: 10 }}>
            Google connections are temporarily unavailable. Please try again later.
          </div>
        ) : null}
        <div className="row" style={{ marginBottom: 10 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={oauth ? !oauth.googleConfigured : true}
            onClick={() => {
              window.location.href = `/api/oauth/google/start?workspaceId=${encodeURIComponent(props.workspaceId)}&returnTo=${encodeURIComponent("/app/settings")}`;
            }}
          >
            <Icon name="plug" size={14} /> Connect Google account
          </button>
        </div>
        {oauth?.connections.length ? (
          <div className="stack">
            {oauth.connections.map((connection) => (
              <div key={connection.id} className="item-row">
                <div style={{ flex: 1 }}>
                  <strong>{connection.email || "Google account"}</strong>
                  <div className="small">
                    {connection.provider === "google" ? "Google" : connection.provider} · {connection.status}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={async () => {
                    if (!window.confirm("Disconnect Google account?")) return;
                    try {
                      await api.delete(`/api/oauth-connections/${connection.id}`);
                      notify("Google account disconnected.");
                      await load();
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  Disconnect
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="small">No Google account connected.</p>
        )}
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>Integrations</h2>
        <p className="small" style={{ marginBottom: 10 }}>
          Connect the tools your team uses every day.
        </p>
        <div className="grid-2">
          {catalog.map((provider) => (
            <div key={provider.id} className="panel">
              <div className="row-between">
                <strong>{provider.name}</strong>
                <span className={`badge ${provider.configured ? "badge-success" : "badge-muted"}`}>
                  {provider.configured ? "Ready" : "Not configured"}
                </span>
              </div>
              <p className="small" style={{ margin: "6px 0" }}>
                {provider.description}
              </p>
              {!provider.configured && provider.envVars.length > 0 ? (
                <p className="small" style={{ margin: "0 0 6px" }}>
                  Set {provider.envVars.join(", ")} on the server to enable.
                </p>
              ) : null}
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ marginTop: 8 }}
                disabled={!provider.configured}
                title={provider.configured ? undefined : "Configure the integration credentials on the server first"}
                onClick={async () => {
                  try {
                    await api.post(`/api/workspaces/${props.workspaceId}/integrations`, {
                      provider: provider.id,
                      config: {},
                    });
                    await load();
                    notify(`${provider.name} connected.`);
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Connect
              </button>
            </div>
          ))}
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Connected apps</h2>
        {connections.length === 0 ? (
          <p className="small">No apps connected yet.</p>
        ) : (
          connections.map((connection) => (
            <div key={connection.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{connection.name}</strong>
                <div className="small">
                  {connection.status === "connected"
                    ? "Connected"
                    : connection.status === "error"
                      ? "Connection error"
                      : "Disconnected"}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  await api.delete(`/api/workspaces/${props.workspaceId}/integrations/${connection.id}`);
                  await load();
                }}
              >
                Remove
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function ImportExportTab(props: { workspaceId: string; onChanged: () => void }) {
  const { notify } = useToast();
  const [format, setFormat] = useState("markdown");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function importFile(file: File) {
    setBusy(true);
    try {
      const isZip = file.name.endsWith(".zip");
      let body: Record<string, unknown>;
      if (isZip) {
        const buffer = await file.arrayBuffer();
        let binary = "";
        const bytes = new Uint8Array(buffer);
        for (let index = 0; index < bytes.length; index += 0x8000)
          binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
        body = {
          format: "zip",
          base64: btoa(binary),
          filename: file.name,
          title: title || file.name,
        };
      } else {
        const text = await file.text();
        const detected = file.name.endsWith(".csv")
          ? "csv"
          : /\.html?$/i.test(file.name)
            ? "html"
            : /\.json$/i.test(file.name)
              ? "json"
              : "markdown";
        body = {
          format: detected,
          content: text,
          filename: file.name,
          title: title || file.name.replace(/\.[^.]+$/, ""),
        };
      }
      const result = await api.post<{
        pageIds: string[];
        databaseId: string | null;
        recordsImported: number;
        blocksImported: number;
      }>(`/api/workspaces/${props.workspaceId}/import`, body);
      setStatus(
        `Imported: ${result.pageIds.length} page(s), ${result.recordsImported} record(s), ${result.blocksImported} blocks.`,
      );
      props.onChanged();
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
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Import content</h2>
        <div className="grid-2">
          <div>
            <div className="field">
              <label className="label" htmlFor="imp-format">
                Format
              </label>
              <select
                id="imp-format"
                className="select"
                value={format}
                onChange={(event) => setFormat(event.target.value)}
              >
                <option value="markdown">Markdown</option>
                <option value="html">HTML</option>
                <option value="csv">CSV</option>
                <option value="json">Portable JSON (Lume export)</option>
                <option value="zip">ZIP (Markdown/HTML/CSV archive)</option>
              </select>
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
            {!["zip"].includes(format) ? (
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
                    placeholder="Paste Markdown, HTML, CSV, or JSON here…"
                  />
                </div>
              </div>
            ) : null}
            {!["zip"].includes(format) ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!content.trim() || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const result = await api.post<{
                      pageIds: string[];
                      databaseId: string | null;
                      recordsImported: number;
                      blocksImported: number;
                    }>(`/api/workspaces/${props.workspaceId}/import`, {
                      format,
                      content,
                      title: title || undefined,
                    });
                    setStatus(
                      `Imported: ${result.pageIds.length} page(s), ${result.recordsImported} record(s), ${result.blocksImported} blocks.`,
                    );
                    props.onChanged();
                    notify("Import complete.");
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Import content
              </button>
            ) : null}
          </div>
          <div className="panel">
            <h3 style={{ fontSize: "var(--text-md)", marginBottom: 8 }}>Upload file</h3>
            <p className="small" style={{ marginBottom: 8 }}>
              Supports .md, .html, .csv, .json, and .zip archives. Limit: 20 MiB.
            </p>
            <input
              type="file"
              aria-label="File to import"
              accept=".md,.markdown,.html,.htm,.csv,.json,.zip"
              onChange={(event) => {
                const file = event.target.files?.[0];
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
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 10 }}>Export workspace</h2>
        <p className="small" style={{ marginBottom: 10 }}>
          Full export requires the owner role. Includes pages in Markdown, databases in CSV, and portable JSON.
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
              Export {item === "zip" ? "ZIP" : item.toUpperCase()}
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
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>Lume</h2>
        <p className="muted" style={{ marginBottom: 12 }}>
          Collaborative web workspace for pages, databases, projects and teams.
        </p>
        <div className="banner">Open source under the MIT License.</div>
      </section>
    </div>
  );
}

function AiSettingsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [config, setConfig] = useState<{
    provider: string;
    model: string | null;
    baseUrl: string | null;
    hasApiKey: boolean;
    configured: boolean;
    source: string;
  } | null>(null);
  const [provider, setProvider] = useState("none");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const result = await api.get<{ config: NonNullable<typeof config> }>(
      `/api/workspaces/${props.workspaceId}/ai/config`,
    );
    setConfig(result.config);
    setProvider(result.config.provider === "stub" ? "none" : result.config.provider);
    setBaseUrl(result.config.baseUrl ?? "");
    setModel(result.config.model ?? "");
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  if (!config) return <LoadingBlock />;
  const savedKeyExists = config.hasApiKey;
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
      await load();
      notify("AI configuration saved.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>Lume AI</h2>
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
          <select
            id="ai-provider"
            className="select"
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
          >
            <option value="none">None (disabled)</option>
            <option value="openai">OpenAI / OpenAI-compatible</option>
            <option value="anthropic">Anthropic</option>
            <option value="ollama">Ollama (local)</option>
          </select>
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
      <SaveSettingsBar disabled={busy} onClick={() => void saveAiConfiguration()} />
    </div>
  );
}
