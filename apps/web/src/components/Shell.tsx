import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { useLocale } from "../i18n";
import { Link, navigate, useLocation } from "../navigation";
import type { PageSummary, Workspace } from "../types";
import type { CurrentUser } from "./Auth";
import { Icon, LumeLogo, PageIcon } from "./Icon";
import { Avatar, Modal } from "./ui";

export function Shell(props: {
  user: CurrentUser;
  workspace: Workspace;
  workspaces: Workspace[];
  pages: PageSummary[];
  onSwitchWorkspace: (workspace: Workspace) => void;
  onRefreshPages: () => void;
  onUserUpdate: (user: CurrentUser) => void;
  onLogout: () => void;
  theme: "light" | "dark" | "high";
  onCycleTheme: () => void;
  children: ReactNode;
}) {
  const { t, locale, changeLocale } = useLocale();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [workspaceMenu, setWorkspaceMenu] = useState(false);
  const [userMenu, setUserMenu] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [createMenu, setCreateMenu] = useState(false);
  const [databaseModal, setDatabaseModal] = useState(false);
  const [databaseName, setDatabaseName] = useState("");
  const [creatingDatabase, setCreatingDatabase] = useState(false);
  const [visibilityMenu, setVisibilityMenu] = useState(false);
  const [visibility, setVisibility] = useState<"private" | "workspace" | "public">("private");
  const [savingVisibility, setSavingVisibility] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const createMenuRef = useRef<HTMLDivElement>(null);
  const visibilityMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSidebarOpen(false);
    setWorkspaceMenu(false);
    setUserMenu(false);
    setCreateMenu(false);
    setVisibilityMenu(false);
  }, [location.pathname]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        navigate("/app/search");
      }
      if (event.key === "Escape") {
        setWorkspaceMenu(false);
        setUserMenu(false);
        setCreateMenu(false);
        setVisibilityMenu(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current && !menuRef.current.contains(target)) setWorkspaceMenu(false);
      if (userMenuRef.current && !userMenuRef.current.contains(target)) setUserMenu(false);
      if (createMenuRef.current && !createMenuRef.current.contains(target)) setCreateMenu(false);
      if (visibilityMenuRef.current && !visibilityMenuRef.current.contains(target)) setVisibilityMenu(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const tree = useMemo(() => {
    const visible = props.pages.filter(
      (page) => !page.inTrash && page.parentType !== "database" && page.parentType !== "data_source",
    );
    const byParent = new Map<string | null, PageSummary[]>();
    for (const page of visible) {
      const key = page.parentType === "page" ? page.parentId : null;
      const list = byParent.get(key) ?? [];
      list.push(page);
      byParent.set(key, list);
    }
    const ordered: Array<{ page: PageSummary; depth: number }> = [];
    const walk = (parentId: string | null, depth: number) => {
      for (const page of byParent.get(parentId) ?? []) {
        ordered.push({ page, depth });
        if (depth < 4) walk(page.id, depth + 1);
      }
    };
    walk(null, 0);
    return ordered;
  }, [props.pages]);

  async function createPage() {
    try {
      const result = await api.post<{ page: PageSummary }>(`/api/workspaces/${props.workspace.id}/pages`, {
        title: "",
      });
      props.onRefreshPages();
      navigate(`/app/page/${result.page.id}`);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Erro ao criar página");
    }
  }

  async function createWorkspace() {
    if (!newWorkspaceName.trim()) return;
    setCreatingWorkspace(true);
    try {
      const result = await api.post<{ workspace: Workspace }>("/api/workspaces", {
        name: newWorkspaceName.trim(),
      });
      setNewWorkspaceName("");
      setWorkspaceMenu(false);
      await props.onSwitchWorkspace(result.workspace);
    } finally {
      setCreatingWorkspace(false);
    }
  }

  async function createDatabase() {
    if (!databaseName.trim()) return;
    setCreatingDatabase(true);
    try {
      const result = await api.post<{ database: { database: { id: string } } }>(
        `/api/workspaces/${props.workspace.id}/databases`,
        { name: databaseName.trim() },
      );
      setDatabaseName("");
      setDatabaseModal(false);
      props.onRefreshPages();
      navigate(`/app/db/${result.database.database.id}`);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Erro ao criar database");
    } finally {
      setCreatingDatabase(false);
    }
  }

  const isActive = (path: string) =>
    location.pathname === path || (path !== "/app" && location.pathname.startsWith(`${path}/`));
  const currentPageId = /^\/app\/(?:page|db)\/([^/]+)/.exec(location.pathname)?.[1] ?? null;
  const currentPage = currentPageId
    ? (props.pages.find(
        (page) =>
          page.id === currentPageId ||
          (typeof page.layout?.databaseId === "string" && page.layout.databaseId === currentPageId),
      ) ?? null)
    : null;

  useEffect(() => {
    if (!currentPage) return;
    const next = currentPage.generalAccess;
    if (next === "private" || next === "workspace" || next === "public") setVisibility(next);
  }, [currentPage]);

  async function changeVisibility(next: "private" | "workspace" | "public") {
    setVisibilityMenu(false);
    if (!currentPage || next === visibility) return;
    setSavingVisibility(true);
    try {
      await api.put(`/api/pages/${currentPage.id}/access`, { generalAccess: next });
      setVisibility(next);
      props.onRefreshPages();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Erro ao alterar visibilidade");
    } finally {
      setSavingVisibility(false);
    }
  }

  const visibilityOptions = [
    {
      value: "private" as const,
      label: t("visibility.private"),
      hint: t("visibility.privateHint"),
      icon: "lock" as const,
    },
    {
      value: "workspace" as const,
      label: t("visibility.workspace"),
      hint: t("visibility.workspaceHint"),
      icon: "users" as const,
    },
    {
      value: "public" as const,
      label: t("visibility.public"),
      hint: t("visibility.publicHint"),
      icon: "globe" as const,
    },
  ];
  const activeVisibility = visibilityOptions.find((option) => option.value === visibility) ?? visibilityOptions[0]!;

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Pular para o conteúdo
      </a>
      {sidebarOpen ? (
        <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} aria-hidden="true" />
      ) : null}
      <aside className={`sidebar${sidebarOpen ? " open" : ""}`} aria-label="Navegação principal">
        <div className="sidebar-header" ref={menuRef} style={{ position: "relative" }}>
          <div className="row-between">
            <Link to="/app" className="brand">
              <span className="brand-mark">
                <LumeLogo size={26} title="Lume" />
              </span>
              <span>Lume</span>
            </Link>
            <button
              type="button"
              className="icon-btn"
              aria-label="Alternar tema"
              title={`${t("theme.label")}: ${props.theme}`}
              onClick={props.onCycleTheme}
            >
              <Icon name={props.theme === "dark" ? "sun" : props.theme === "high" ? "contrast" : "moon"} size={16} />
            </button>
          </div>
          <button
            type="button"
            className="workspace-switcher"
            aria-haspopup="menu"
            aria-expanded={workspaceMenu}
            onClick={() => setWorkspaceMenu((open) => !open)}
          >
            <PageIcon icon={props.workspace.icon} size={14} />
            <span
              style={{
                flex: 1,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                fontWeight: 600,
              }}
            >
              {props.workspace.name}
            </span>
            <Icon name="chevron-down" size={13} />
          </button>
          {workspaceMenu ? (
            <div className="menu" style={{ top: 78, left: 12, right: 12 }} role="menu">
              <div className="menu-label">Workspaces</div>
              {props.workspaces.map((workspace) => (
                <button
                  key={workspace.id}
                  type="button"
                  className="menu-item"
                  role="menuitem"
                  onClick={() => {
                    setWorkspaceMenu(false);
                    void props.onSwitchWorkspace(workspace);
                  }}
                >
                  <PageIcon icon={workspace.icon} size={14} />
                  <span style={{ flex: 1 }}>{workspace.name}</span>
                  {workspace.id === props.workspace.id ? (
                    <span aria-label="Atual">
                      <Icon name="check" size={14} />
                    </span>
                  ) : null}
                </button>
              ))}
              <div style={{ borderTop: "1px solid var(--color-border-subtle)", margin: "4px 0" }} />
              <div style={{ padding: 6, display: "flex", gap: 4 }}>
                <input
                  className="input input-sm"
                  placeholder="Novo workspace"
                  aria-label="Nome do novo workspace"
                  value={newWorkspaceName}
                  onChange={(event) => setNewWorkspaceName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void createWorkspace();
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={creatingWorkspace || !newWorkspaceName.trim()}
                  onClick={() => void createWorkspace()}
                >
                  +
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <nav className="sidebar-nav" aria-label="Seções do workspace">
          <Link to="/app/search" className={`sidebar-link sidebar-search${isActive("/app/search") ? " active" : ""}`}>
            <span>Busque ou peça</span>
            <kbd>Ctrl+K</kbd>
          </Link>
          <Link to="/app/inbox" className={`sidebar-link${isActive("/app/inbox") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="inbox" size={15} />
            </span>{" "}
            {t("nav.inbox")}
            {(props.workspace.unreadNotifications ?? 0) > 0 ? (
              <span className="badge" style={{ marginLeft: "auto" }}>
                {props.workspace.unreadNotifications}
              </span>
            ) : null}
          </Link>
          <Link to="/app/calendar" className={`sidebar-link${isActive("/app/calendar") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="calendar" size={15} />
            </span>{" "}
            {t("nav.calendar")}
          </Link>
          <Link to="/app/ai" className={`sidebar-link${isActive("/app/ai") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="sparkles" size={15} />
            </span>{" "}
            {t("nav.ai")}
          </Link>
          <Link to="/app/mail" className={`sidebar-link${isActive("/app/mail") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="mail" size={15} />
            </span>{" "}
            {t("nav.mail")}
          </Link>

          <div className="sidebar-section" ref={createMenuRef} style={{ position: "relative" }}>
            <span>Particular</span>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 24, height: 24 }}
              aria-label="Criar página ou database"
              aria-haspopup="menu"
              aria-expanded={createMenu}
              title="Criar página ou database"
              onClick={() => setCreateMenu((open) => !open)}
            >
              <Icon name="plus" size={14} />
            </button>
            {createMenu ? (
              <div
                className="menu create-menu"
                role="menu"
                style={{ top: 28, right: 2, left: "auto", width: 200, zIndex: 60 }}
              >
                <button
                  type="button"
                  className="menu-item"
                  role="menuitem"
                  onClick={() => {
                    setCreateMenu(false);
                    void createPage();
                  }}
                >
                  <Icon name="file-text" size={14} /> Nova página
                </button>
                <button
                  type="button"
                  className="menu-item"
                  role="menuitem"
                  onClick={() => {
                    setCreateMenu(false);
                    setDatabaseModal(true);
                  }}
                >
                  <Icon name="database" size={14} /> Novo database
                </button>
              </div>
            ) : null}
          </div>
          <div className="page-tree">
            {tree.length === 0 ? (
              <p className="small" style={{ padding: "4px 10px" }}>
                Nenhuma página ainda.
              </p>
            ) : null}
            {tree.map(({ page, depth }) => {
              const databaseId = typeof page.layout?.databaseId === "string" ? page.layout.databaseId : null;
              const target = databaseId ? `/app/db/${databaseId}` : `/app/page/${page.id}`;
              return (
                <Link
                  key={page.id}
                  to={target}
                  className={`page-tree-item depth-${Math.min(depth, 4)}${location.pathname === target ? " active" : ""}`}
                  title={page.title || "Sem título"}
                >
                  <PageIcon icon={page.icon} size={15} />
                  <span className="tree-title">{page.title || "Sem título"}</span>
                  {page.isFavorite ? (
                    <span aria-hidden="true" style={{ marginLeft: "auto" }}>
                      <Icon name="star-filled" size={13} />
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </div>

          <div className="sidebar-section" style={{ marginTop: "var(--space-4)" }}>
            <span>Produtividade</span>
          </div>
          <Link to="/app/templates" className={`sidebar-link${isActive("/app/templates") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="puzzle" size={15} />
            </span>{" "}
            {t("nav.templates")}
          </Link>
          <Link to="/app/automations" className={`sidebar-link${isActive("/app/automations") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="zap" size={15} />
            </span>{" "}
            {t("nav.automations")}
          </Link>
          <Link to="/app/trash" className={`sidebar-link${isActive("/app/trash") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="trash" size={15} />
            </span>{" "}
            {t("nav.trash")}
          </Link>

          <div className="sidebar-section" style={{ marginTop: "var(--space-4)" }}>
            <span>Administração</span>
          </div>
          <Link to="/app/settings" className={`sidebar-link${isActive("/app/settings") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="settings" size={15} />
            </span>{" "}
            {t("nav.settings")}
          </Link>
          <Link to="/app/admin" className={`sidebar-link${isActive("/app/admin") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="shield" size={15} />
            </span>{" "}
            {t("nav.admin")}
          </Link>
          <Link to="/app/developers" className={`sidebar-link${isActive("/app/developers") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="code" size={15} />
            </span>{" "}
            {t("nav.developers")}
          </Link>
          <Link to="/app/styleguide" className={`sidebar-link${isActive("/app/styleguide") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="palette" size={15} />
            </span>{" "}
            Lume Styleguide
          </Link>
        </nav>

        <div className="sidebar-footer">
          <Link to="/app/settings" className="sidebar-link sidebar-footer-link">
            <span className="sidebar-icon">
              <Icon name="panel-left" size={14} />
            </span>{" "}
            Personalizar barra lateral
          </Link>
          <div style={{ position: "relative" }} ref={userMenuRef}>
            <button
              type="button"
              className="workspace-switcher"
              aria-haspopup="menu"
              aria-expanded={userMenu}
              onClick={() => setUserMenu((open) => !open)}
            >
              <Avatar name={props.user.name} color={props.user.avatarColor} />
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{props.user.name}</span>
              <Icon name="more-horizontal" size={15} />
            </button>
            {userMenu ? (
              <div className="menu" style={{ bottom: 42, left: 0, right: 0 }} role="menu">
                <div className="small" style={{ padding: "4px 10px" }}>
                  {props.user.email}
                </div>
                <div className="menu-label">{t("locale.label")}</div>
                <div style={{ display: "flex", gap: 4, padding: "2px 8px 6px" }}>
                  {(["pt-BR", "en-US", "es-ES"] as const).map((code) => (
                    <button
                      key={code}
                      type="button"
                      className={`btn btn-sm${locale === code ? " btn-primary" : ""}`}
                      onClick={() => {
                        changeLocale(code);
                        setUserMenu(false);
                        void api
                          .patch("/api/users/me", { locale: code })
                          .then((result) =>
                            props.onUserUpdate({
                              ...props.user,
                              ...(result as { user: CurrentUser }).user,
                            }),
                          )
                          .catch(() => undefined);
                      }}
                    >
                      {code}
                    </button>
                  ))}
                </div>
                <Link to="/app/settings" className="menu-item" role="menuitem" onClick={() => setUserMenu(false)}>
                  <Icon name="settings" size={14} /> {t("nav.settings")}
                </Link>
                <button
                  type="button"
                  className="menu-item menu-item-danger"
                  role="menuitem"
                  onClick={() => void props.onLogout()}
                >
                  <Icon name="log-out" size={14} /> {t("nav.logout")}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-only"
              aria-label="Abrir menu"
              onClick={() => setSidebarOpen(true)}
            >
              <Icon name="menu" size={18} />
            </button>
            <span className="topbar-breadcrumb">
              {currentPage ? (
                <>
                  <PageIcon icon={currentPage.icon} size={15} />
                  <span className="topbar-page-title">{currentPage.title || "Sem título"}</span>
                </>
              ) : (
                <>
                  <span className="sidebar-icon">
                    <Icon name="home" size={15} />
                  </span>
                  <span className="topbar-page-title">{props.workspace.name}</span>
                </>
              )}
              {currentPage ? (
                <span className="visibility-wrap" ref={visibilityMenuRef}>
                  <button
                    type="button"
                    className="topbar-badge topbar-badge-btn"
                    aria-label={`${activeVisibility.label} - ${t("visibility.aria")}`}
                    aria-haspopup="menu"
                    aria-expanded={visibilityMenu}
                    disabled={savingVisibility}
                    onClick={() => setVisibilityMenu((open) => !open)}
                  >
                    <Icon name={activeVisibility.icon} size={12} /> {activeVisibility.label}{" "}
                    <Icon name="chevron-down" size={12} />
                  </button>
                  {visibilityMenu ? (
                    <div className="menu visibility-menu" role="menu" aria-label={t("visibility.aria")}>
                      {visibilityOptions.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          className="menu-item"
                          role="menuitemradio"
                          aria-checked={visibility === option.value}
                          onClick={() => void changeVisibility(option.value)}
                        >
                          <Icon name={option.icon} size={14} />
                          <span style={{ flex: 1, textAlign: "left" }}>
                            <strong style={{ display: "block", fontWeight: 600 }}>{option.label}</strong>
                            <span className="small">{option.hint}</span>
                          </span>
                          {visibility === option.value ? <Icon name="check" size={14} /> : null}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </span>
              ) : null}
            </span>
          </div>
          <div className="topbar-actions">
            <button
              type="button"
              className="search-trigger"
              onClick={() => navigate("/app/search")}
              aria-label={t("nav.search")}
            >
              <Icon name="search" size={16} />
              <span>{t("common.search")}…</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              aria-label={t("nav.newPage")}
              onClick={() => void createPage()}
            >
              <Icon name="plus" size={15} /> <span className="desktop-only">{t("nav.newPage")}</span>
            </button>
          </div>
        </header>
        <main id="main-content" className="content-scroll" tabIndex={-1}>
          {props.children}
        </main>
        <Link to="/app/styleguide" className="help-fab" aria-label="Ajuda e atalhos">
          <Icon name="help" size={17} />
        </Link>
      </div>
      {databaseModal ? (
        <Modal
          title="Novo database"
          onClose={() => setDatabaseModal(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setDatabaseModal(false)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={creatingDatabase || !databaseName.trim()}
                onClick={() => void createDatabase()}
              >
                Criar database
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="new-db-name">
              Nome do database
            </label>
            <input
              id="new-db-name"
              className="input"
              autoFocus
              placeholder="Ex.: Projetos, CRM, Tarefas"
              value={databaseName}
              onChange={(event) => setDatabaseName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void createDatabase();
              }}
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
