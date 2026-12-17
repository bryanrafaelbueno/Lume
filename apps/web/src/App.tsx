import { useCallback, useEffect, useState } from "react";
import { api, setCsrfToken } from "./api";
import { AdminPage } from "./components/AdminPage";
import { AiPage } from "./components/AiPage";
import type { CurrentUser } from "./components/Auth";
import { AuthPage } from "./components/Auth";
import { DatabasePage } from "./components/DatabasePage";
import { DevelopersPage } from "./components/DevelopersPage";
import { EditorPage } from "./components/EditorPage";
import { MailPage } from "./components/MailPage";
import {
  AutomationsPage,
  CalendarPage,
  HomePage,
  InboxPage,
  SearchPage,
  TemplatesPage,
  TrashPage,
} from "./components/ProductivityPages";
import { InvitePage, PublicFormPage, PublicPage } from "./components/PublicPages";
import { SettingsPage } from "./components/SettingsPage";
import { Shell } from "./components/Shell";
import { StyleguidePage } from "./components/StyleguidePage";
import { ErrorBanner, errorMessage, LoadingBlock, ToastProvider } from "./components/ui";
import { navigate, useLocation } from "./navigation";
import type { PageSummary, Workspace } from "./types";

const THEME_KEY = "lume_theme";
type ThemeMode = "light" | "dark" | "high";

function applyTheme(mode: ThemeMode) {
  const root = document.documentElement;
  if (mode === "dark") {
    root.dataset.theme = "dark";
    delete root.dataset.contrast;
  } else if (mode === "high") {
    root.dataset.theme = "dark";
    root.dataset.contrast = "high";
  } else {
    root.dataset.theme = "light";
    delete root.dataset.contrast;
  }
  window.localStorage.setItem(THEME_KEY, mode);
}

function WorkspaceApp(props: { user: CurrentUser; onUserUpdate: (user: CurrentUser) => void; onLogout: () => void }) {
  const location = useLocation();
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(
    () => (window.localStorage.getItem(THEME_KEY) as ThemeMode) || (props.user.theme === "light" ? "light" : "dark"),
  );
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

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
    }
  }, [workspace]);

  useEffect(() => {
    void loadPages();
  }, [loadPages, location.pathname]);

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
        <LoadingBlock label="Carregando workspaces…" />
      </div>
    );
  if (!workspace) {
    return (
      <main className="auth-page" style={{ gridTemplateColumns: "1fr" }}>
        <section className="auth-panel">
          <div className="auth-card stack">
            <div className="brand">
              <span className="brand-mark">L</span>
              <span>Bem-vindo(a) ao Lume</span>
            </div>
            <h2>Crie seu primeiro workspace</h2>
            <p className="muted">É gratuito, open source e todos os recursos estão liberados.</p>
            <div className="field">
              <label className="label" htmlFor="first-ws">
                Nome do workspace
              </label>
              <input
                id="first-ws"
                className="input"
                autoFocus
                placeholder="Ex.: Minha equipe"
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
              Criar workspace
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
        onPagesChanged={() => {
          void loadPages();
        }}
      />
    );
  else if (path.startsWith("/app/search")) content = <SearchPage workspaceId={workspace.id} />;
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
  else if (path.startsWith("/app/ai")) content = <AiPage workspaceId={workspace.id} />;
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
  else
    content = (
      <HomePage
        workspaceId={workspace.id}
        workspaceName={workspace.name}
        onChanged={() => {
          void loadPages();
          void loadWorkspaces();
        }}
      />
    );

  return (
    <Shell
      user={props.user}
      workspace={workspace}
      workspaces={workspaces}
      pages={pages}
      onSwitchWorkspace={(next) => void switchWorkspace(next)}
      onRefreshPages={() => void loadPages()}
      onUserUpdate={props.onUserUpdate}
      onLogout={props.onLogout}
      theme={theme}
      onCycleTheme={() => setTheme((current) => (current === "light" ? "dark" : current === "dark" ? "high" : "light"))}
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
    if (["light", "dark", "high"].includes(window.localStorage.getItem(THEME_KEY) ?? ""))
      applyTheme(window.localStorage.getItem(THEME_KEY) as ThemeMode);
    api
      .get<{ user: CurrentUser; csrfToken?: string }>("/api/auth/me")
      .then((result) => {
        setUser(result.user);
        if (result.csrfToken) setCsrfToken(result.csrfToken);
        if (result.user.locale) window.localStorage.setItem("lume_locale", result.user.locale);
      })
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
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
  const formMatch = /^\/f\/([^/]+)/.exec(path);
  if (formMatch) return <PublicFormPage viewId={formMatch[1]!} />;

  if (checking)
    return (
      <div className="page-container">
        <LoadingBlock label="Verificando sessão…" />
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
      <AppInner />
    </ToastProvider>
  );
}
