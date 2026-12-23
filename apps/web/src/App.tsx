import { normalizeDateMentionFormat } from "@lume/core";
import { useCallback, useEffect, useState } from "react";
import { ApiError, api, setCsrfToken } from "./api";
import { AdminPage } from "./components/AdminPage";
import { AiPage } from "./components/AiPage";
import type { CurrentUser } from "./components/Auth";
import { AuthPage } from "./components/Auth";
import { DatabasePage } from "./components/DatabasePage";
import { DevelopersPage } from "./components/DevelopersPage";
import { EditorPage } from "./components/EditorPage";
import { HelpCenterPage } from "./components/HelpCenterPage";
import { HomePage } from "./components/HomePage";
import { Icon } from "./components/Icon";
import { LibraryPage } from "./components/LibraryPage";
import { MailPage } from "./components/MailPage";
import { MeetingsPage } from "./components/MeetingsPage";
import { MyTasksPage } from "./components/MyTasksPage";
import { PeoplePage } from "./components/PeoplePage";
import {
  AutomationsPage,
  CalendarPage,
  InboxPage,
  SearchPage,
  TemplatesPage,
  TrashPage,
} from "./components/ProductivityPages";
import { PublicChatPage } from "./components/PublicChatPage";
import { InvitePage, JoinPage, PublicFormPage, PublicPage } from "./components/PublicPages";
import { RoutinesPage } from "./components/RoutinesPage";
import { SettingsPage } from "./components/SettingsPage";
import { Shell } from "./components/Shell";
import { SkillsPage } from "./components/SkillsPage";
import { SprintsPage } from "./components/SprintsPage";
import { StyleguidePage } from "./components/StyleguidePage";
import { DialogProvider, ErrorBanner, errorMessage, LoadingBlock, ToastProvider } from "./components/ui";
import { navigate, useLocation } from "./navigation";
import { applyThemePreference, getThemePreference, themeFallbackFromUser, useThemePreference } from "./theme";
import type { PageSummary, Workspace } from "./types";
import {
  detectDeviceTimezone,
  getUserAppPreferences,
  normalizeAiFollowUp,
  normalizeNumberFormat,
  setUserAppPreferences,
} from "./userPreferences";

const LAST_ROUTE_PREFIX = "lume_last_route:";

function routeForPage(page: PageSummary): string {
  const databaseId = typeof page.layout?.databaseId === "string" ? page.layout.databaseId : null;
  return databaseId ? `/app/db/${databaseId}` : `/app/page/${page.id}`;
}

function WorkspaceEmptyState(props: { workspace: Workspace; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function createFirstPage() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<{ page: PageSummary }>(`/api/workspaces/${props.workspace.id}/pages`, {
        title: "",
      });
      props.onChanged();
      navigate(`/app/page/${result.page.id}`);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="workspace-landing">
      <div className="workspace-landing-card">
        <span className="workspace-landing-mark">
          <Icon name="sparkles" size={20} />
        </span>
        <p className="workspace-landing-eyebrow">{props.workspace.name}</p>
        <h1>Start with a blank page</h1>
        <p className="workspace-landing-hint">
          Write, organize projects, and invite your team. Everything is saved in your workspace.
        </p>
        {error ? <ErrorBanner message={error} /> : null}
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void createFirstPage()}>
          <Icon name="plus" size={15} /> Create first page
        </button>
      </div>
    </div>
  );
}

function WorkspaceApp(props: { user: CurrentUser; onUserUpdate: (user: CurrentUser) => void; onLogout: () => void }) {
  const location = useLocation();
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [pagesLoaded, setPagesLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    preference: themePreference,
    resolved: theme,
    setPreference: setThemePreference,
  } = useThemePreference(themeFallbackFromUser(props.user.theme));
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    setUserAppPreferences({
      weekStartsOn: props.user.weekStartsOn === 1 ? 1 : 0,
      startupPage: props.user.startupPage === "home" ? "home" : "last",
      enterForNewLine: props.user.enterForNewLine === true,
      dateFormat: normalizeDateMentionFormat(props.user.dateFormat),
      numberFormat: normalizeNumberFormat(props.user.numberFormat),
      showTextDirection: props.user.showTextDirection === true,
      aiFollowUp: normalizeAiFollowUp(props.user.aiFollowUp),
      profileDiscoverable: props.user.profileDiscoverable !== false,
    });
  }, [
    props.user.weekStartsOn,
    props.user.startupPage,
    props.user.enterForNewLine,
    props.user.dateFormat,
    props.user.numberFormat,
    props.user.showTextDirection,
    props.user.aiFollowUp,
    props.user.profileDiscoverable,
  ]);

  useEffect(() => {
    if (!props.user.autoTimezone) return;
    const detected = detectDeviceTimezone();
    if (!detected || detected === props.user.timezone) return;
    let cancelled = false;
    void api
      .patch<{ user: CurrentUser }>("/api/users/me", { timezone: detected })
      .then((result) => {
        if (!cancelled) props.onUserUpdate(result.user);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [props.user.autoTimezone, props.user.timezone, props.onUserUpdate]);

  const loadWorkspaces = useCallback(async () => {
    try {
      const result = await api.get<{ workspaces: Workspace[] }>("/api/workspaces");
      setWorkspaces(result.workspaces);
      const storedId = window.localStorage.getItem("lume_workspace_id");
      const selected = result.workspaces.find((item) => item.id === storedId) ?? result.workspaces[0] ?? null;
      setWorkspace(selected);
      if (selected) {
        window.localStorage.setItem("lume_workspace_id", selected.id);
        window.localStorage.setItem("lume_workspace_slug", selected.slug);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  const loadPages = useCallback(async () => {
    if (!workspace) return;
    try {
      setPages((await api.get<{ pages: PageSummary[] }>(`/api/workspaces/${workspace.id}/pages`)).pages);
    } catch {
      /* ignore transient */
    } finally {
      setPagesLoaded(true);
    }
  }, [workspace]);

  useEffect(() => {
    void loadPages();
  }, [loadPages, location.pathname]);

  // Remembers the last page/database opened in each workspace.
  useEffect(() => {
    if (!workspace) return;
    const route = location.pathname;
    if (route.startsWith("/app/page/") || route.startsWith("/app/db/")) {
      window.localStorage.setItem(`${LAST_ROUTE_PREFIX}${workspace.id}`, route);
    }
  }, [location.pathname, workspace]);

  // /app and / open directly on the last visited project (or the first page of the workspace).
  useEffect(() => {
    const path = location.pathname;
    if (path !== "/app" && path !== "/") return;
    if (!workspace || !pagesLoaded) return;
    if (getUserAppPreferences().startupPage === "home") {
      navigate("/app/home", true);
      return;
    }
    let cancelled = false;
    const visible = pages.filter((page) => !page.inTrash);
    const validSavedRoute = (candidate: string | null): string | null => {
      if (!candidate) return null;
      if (candidate.startsWith("/app/page/")) {
        const id = candidate.slice("/app/page/".length).split(/[/?#]/)[0];
        const match = visible.find((page) => page.id === id);
        return match ? routeForPage(match) : null;
      }
      if (candidate.startsWith("/app/db/")) {
        const id = candidate.slice("/app/db/".length).split(/[/?#]/)[0];
        const match = visible.find(
          (page) => typeof page.layout?.databaseId === "string" && page.layout.databaseId === id,
        );
        return match ? `/app/db/${id}` : null;
      }
      return null;
    };
    const saved = validSavedRoute(window.localStorage.getItem(`${LAST_ROUTE_PREFIX}${workspace.id}`));
    if (saved) {
      navigate(saved, true);
      return;
    }
    const configuredDefault =
      typeof workspace.settings?.defaultPageId === "string"
        ? visible.find((page) => page.id === workspace.settings.defaultPageId)
        : undefined;
    if (configuredDefault) {
      navigate(routeForPage(configuredDefault), true);
      return;
    }
    const fallback = visible.length > 0 ? routeForPage(visible[0]!) : null;
    if (!fallback) return;
    void (async () => {
      let target: string | null = null;
      try {
        const recent = await api.get<{ recent: Array<{ id?: string; pageId?: string }> }>(
          `/api/workspaces/${workspace.id}/recent`,
        );
        for (const item of recent.recent) {
          const id = item.id ?? item.pageId;
          const match = visible.find((page) => page.id === id);
          if (match) {
            target = routeForPage(match);
            break;
          }
        }
      } catch {
        /* fallback to the first page */
      }
      if (cancelled) return;
      navigate(target ?? fallback, true);
    })();
    return () => {
      cancelled = true;
    };
  }, [location.pathname, workspace, pages, pagesLoaded]);

  useEffect(() => {
    const onFocus = () => {
      if (workspace) void loadPages();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [workspace, loadPages]);

  async function switchWorkspace(next: Workspace) {
    window.localStorage.setItem("lume_workspace_id", next.id);
    window.localStorage.setItem("lume_workspace_slug", next.slug);
    setPages([]);
    setPagesLoaded(false);
    setWorkspace(next);
    navigate("/app");
    const result = await api.get<{ workspaces: Workspace[] }>("/api/workspaces");
    setWorkspaces(result.workspaces);
  }

  async function createFirstWorkspace() {
    if (!newWorkspaceName.trim()) return;
    setCreating(true);
    try {
      await api.post("/api/workspaces", { name: newWorkspaceName.trim() });
      setNewWorkspaceName("");
      await loadWorkspaces();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setCreating(false);
    }
  }

  if (error)
    return (
      <div className="page-container">
        <ErrorBanner
          message={error}
          onRetry={() => {
            setError(null);
            void loadWorkspaces();
          }}
        />
      </div>
    );
  if (!workspaces)
    return (
      <div className="page-container">
        <LoadingBlock label="Loading workspaces…" />
      </div>
    );
  if (!workspace) {
    return (
      <main className="auth-page" style={{ gridTemplateColumns: "1fr" }}>
        <section className="auth-panel">
          <div className="auth-card stack">
            <div className="brand">
              <span className="brand-mark">L</span>
              <span>Welcome to Lume</span>
            </div>
            <h2>Create your first workspace</h2>
            <p className="muted">Set up a workspace to get started.</p>
            <div className="field">
              <label className="label" htmlFor="first-ws">
                Workspace name
              </label>
              <input
                id="first-ws"
                className="input"
                autoFocus
                placeholder="e.g. My team"
                value={newWorkspaceName}
                onChange={(event) => setNewWorkspaceName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void createFirstWorkspace();
                }}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={creating || !newWorkspaceName.trim()}
              onClick={() => void createFirstWorkspace()}
            >
              Create workspace
            </button>
          </div>
        </section>
      </main>
    );
  }

  let content: React.ReactNode;
  const path = location.pathname;
  const pageMatch = /^\/app\/page\/([^/]+)/.exec(path);
  const dbMatch = /^\/app\/db\/([^/]+)/.exec(path);
  if (pageMatch)
    content = (
      <EditorPage
        pageId={pageMatch[1]!}
        workspaceId={workspace.id}
        userId={props.user.id}
        userName={props.user.name}
        showDeveloperTools={Boolean(workspace.settings?.showDeveloperTools)}
        onPagesChanged={() => {
          void loadPages();
        }}
      />
    );
  else if (dbMatch)
    content = (
      <DatabasePage
        databaseId={dbMatch[1]!}
        workspaceId={workspace.id}
        userId={props.user.id}
        showDeveloperTools={Boolean(workspace.settings?.showDeveloperTools)}
        onPagesChanged={() => {
          void loadPages();
        }}
      />
    );
  else if (path.startsWith("/app/home"))
    content = <HomePage workspaceId={workspace.id} userId={props.user.id} userName={props.user.name} />;
  else if (path.startsWith("/app/meetings")) content = <MeetingsPage workspaceId={workspace.id} />;
  else if (path.startsWith("/app/people")) content = <PeoplePage workspaceId={workspace.id} />;
  else if (path.startsWith("/app/search"))
    content = <SearchPage workspaceId={workspace.id} currentUserId={props.user.id} />;
  else if (path.startsWith("/app/inbox")) content = <InboxPage workspaceId={workspace.id} />;
  else if (path.startsWith("/app/trash"))
    content = (
      <TrashPage
        workspaceId={workspace.id}
        onChanged={() => {
          void loadPages();
          void loadWorkspaces();
        }}
      />
    );
  else if (path.startsWith("/app/routines")) content = <RoutinesPage workspaceId={workspace.id} />;
  else if (path.startsWith("/app/sprints")) content = <SprintsPage workspaceId={workspace.id} />;
  else if (path.startsWith("/app/tasks")) content = <MyTasksPage workspaceId={workspace.id} />;
  else if (path.startsWith("/app/help")) content = <HelpCenterPage />;
  else if (path.startsWith("/app/skills")) content = <SkillsPage workspaceId={workspace.id} />;
  else if (path.startsWith("/app/library"))
    content = (
      <LibraryPage
        workspaceId={workspace.id}
        onChanged={() => {
          void loadPages();
          void loadWorkspaces();
        }}
      />
    );
  else if (path.startsWith("/app/templates"))
    content = (
      <TemplatesPage
        workspaceId={workspace.id}
        onChanged={() => {
          void loadPages();
          void loadWorkspaces();
        }}
      />
    );
  else if (path.startsWith("/app/automations")) content = <AutomationsPage workspaceId={workspace.id} />;
  else if (path.startsWith("/app/calendar")) content = <CalendarPage workspaceId={workspace.id} />;
  else if (path.startsWith("/app/ai")) content = <AiPage workspaceId={workspace.id} user={props.user} />;
  else if (path.startsWith("/app/mail")) content = <MailPage workspaceId={workspace.id} userEmail={props.user.email} />;
  else if (path.startsWith("/app/developers")) content = <DevelopersPage workspaceId={workspace.id} />;
  else if (path.startsWith("/app/styleguide")) content = <StyleguidePage />;
  else if (path.startsWith("/app/admin")) content = <AdminPage workspaceId={workspace.id} />;
  else if (path.startsWith("/app/settings"))
    content = (
      <SettingsPage
        workspaceId={workspace.id}
        workspace={workspace}
        user={props.user}
        onUserUpdate={props.onUserUpdate}
        onWorkspaceUpdate={(updated) => {
          setWorkspace(updated);
          void loadWorkspaces();
        }}
        onChanged={() => {
          void loadPages();
          void loadWorkspaces();
        }}
      />
    );
  else if (path === "/app" || path === "/") {
    const hasPages = pages.some((page) => !page.inTrash);
    content =
      pagesLoaded && !hasPages ? (
        <WorkspaceEmptyState
          workspace={workspace}
          onChanged={() => {
            void loadPages();
            void loadWorkspaces();
          }}
        />
      ) : (
        <div className="page-container">
          <LoadingBlock label="Opening workspace…" />
        </div>
      );
  } else
    content = (
      <div className="page-container">
        <LoadingBlock label="Opening workspace…" />
      </div>
    );

  return (
    <Shell
      user={props.user}
      workspace={workspace}
      workspaces={workspaces}
      pages={pages}
      onSwitchWorkspace={(next) => void switchWorkspace(next)}
      onRefreshPages={async () => {
        await loadPages();
      }}
      onUserUpdate={props.onUserUpdate}
      onLogout={props.onLogout}
      theme={theme}
      onCycleTheme={() => {
        const next =
          themePreference === "light"
            ? "dark"
            : themePreference === "dark"
              ? "high"
              : themePreference === "high"
                ? "system"
                : "light";
        setThemePreference(next);
      }}
    >
      {content}
    </Shell>
  );
}

function AppInner() {
  const location = useLocation();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [checking, setChecking] = useState(true);
  const path = location.pathname;

  useEffect(() => {
    applyThemePreference(getThemePreference("dark"), { persist: false });
    let cancelled = false;
    async function checkSession() {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          const result = await api.get<{ user: CurrentUser; csrfToken?: string }>("/api/auth/me");
          if (cancelled) return;
          setUser(result.user);
          if (result.csrfToken) setCsrfToken(result.csrfToken);
          if (result.user.locale) window.localStorage.setItem("lume_locale", result.user.locale);
          return;
        } catch (caught) {
          if (cancelled) return;
          if (caught instanceof ApiError && (caught.status === 401 || caught.status === 403)) {
            setUser(null);
            return;
          }
          if (attempt === 3) {
            setUser(null);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
        }
      }
    }
    void checkSession().finally(() => {
      if (!cancelled) setChecking(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (path.startsWith("/app") || path.startsWith("/invite")) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && user) {
        event.preventDefault();
        navigate("/app/search");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [path, user]);

  if (path.startsWith("/p/")) return <PublicPage slug={decodeURIComponent(path.slice(3))} />;
  const sharedChatMatch = /^\/share\/chat\/([^/]+)/.exec(path);
  if (sharedChatMatch) return <PublicChatPage token={decodeURIComponent(sharedChatMatch[1]!)} />;
  const formMatch = /^\/f\/([^/]+)/.exec(path);
  if (formMatch) return <PublicFormPage viewId={formMatch[1]!} />;

  if (checking)
    return (
      <div className="page-container">
        <LoadingBlock label="Checking session…" />
      </div>
    );

  const inviteMatch = /^\/invite\/([^/]+)/.exec(path);
  if (inviteMatch) {
    if (!user) {
      return (
        <AuthPage
          inviteToken={inviteMatch[1]}
          onAuthenticated={(nextUser) => {
            setUser(nextUser);
          }}
        />
      );
    }
    return <InvitePage token={inviteMatch[1]!} loggedIn onAccepted={() => undefined} />;
  }

  const joinMatch = /^\/join\/([^/]+)/.exec(path);
  if (joinMatch) {
    if (!user) {
      return (
        <AuthPage
          joinToken={joinMatch[1]}
          onAuthenticated={(nextUser) => {
            setUser(nextUser);
          }}
        />
      );
    }
    return <JoinPage token={joinMatch[1]!} loggedIn onAccepted={() => undefined} />;
  }

  if (!user) {
    return (
      <AuthPage
        onAuthenticated={(nextUser) => {
          setUser(nextUser);
        }}
      />
    );
  }

  return (
    <WorkspaceApp
      user={user}
      onUserUpdate={(next) => setUser(next)}
      onLogout={async () => {
        try {
          await api.post("/api/auth/logout", {});
        } catch {
          /* ignore */
        }
        setCsrfToken(null);
        setUser(null);
        navigate("/");
      }}
    />
  );
}

export function App() {
  return (
    <ToastProvider>
      <DialogProvider>
        <AppInner />
      </DialogProvider>
    </ToastProvider>
  );
}
