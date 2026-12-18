import { type DragEvent as ReactDragEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { useLocale } from "../i18n";
import { Link, navigate, useLocation } from "../navigation";
import type { PageSummary, Workspace } from "../types";
import type { CurrentUser } from "./Auth";
import { Icon, LumeLogo, PageIcon } from "./Icon";
import { Avatar, errorMessage, Modal, useToast } from "./ui";

export function Shell(props: {
  user: CurrentUser;
  workspace: Workspace;
  workspaces: Workspace[];
  pages: PageSummary[];
  onSwitchWorkspace: (workspace: Workspace) => void;
  onRefreshPages: () => void | Promise<void>;
  onUserUpdate: (user: CurrentUser) => void;
  onLogout: () => void;
  theme: "light" | "dark" | "high";
  onCycleTheme: () => void;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const { notify } = useToast();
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
  const [deletingPageId, setDeletingPageId] = useState<string | null>(null);
  const [visibilityMenu, setVisibilityMenu] = useState(false);
  const [visibility, setVisibility] = useState<"private" | "workspace" | "public">("private");
  const [publicSlug, setPublicSlug] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [savingVisibility, setSavingVisibility] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const createMenuRef = useRef<HTMLDivElement>(null);
  const visibilityMenuRef = useRef<HTMLDivElement>(null);
  const pageDragRef = useRef<string | null>(null);
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dropPageId, setDropPageId] = useState<string | null>(null);
  const [rootDropActive, setRootDropActive] = useState(false);

  useEffect(() => {
    setSidebarOpen(false);
    setWorkspaceMenu(false);
    setUserMenu(false);
    setCreateMenu(false);
    setVisibilityMenu(false);
  }, [location.pathname]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const oauth = params.get("oauth");
    if (!oauth) return;
    if (oauth === "connected") {
      const provider = params.get("provider") === "google" ? "Google" : "OAuth";
      notify(`${provider} account connected. You can sync Gmail and Calendar now.`);
    } else {
      notify("The Google connection was cancelled or failed. Please try again.", "error");
    }
    navigate(location.pathname, true);
  }, [location.pathname, location.search, notify]);

  // Serverless-friendly worker heartbeat: processes due reminders, webhooks, jobs and automations.
  useEffect(() => {
    let stopped = false;
    const tick = () => {
      if (!stopped) void api.post("/api/system/tick", {}).catch(() => undefined);
    };
    tick();
    const timer = window.setInterval(tick, 30_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [props.workspace.id]);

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

  function clearPageDrag() {
    pageDragRef.current = null;
    setDraggedPageId(null);
    setDropPageId(null);
    setRootDropActive(false);
  }

  useEffect(() => {
    const handleDragOver = (event: DragEvent) => {
      if (!pageDragRef.current) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    };
    const handleDrop = (event: DragEvent) => {
      if (!pageDragRef.current) return;
      event.preventDefault();
      window.setTimeout(() => {
        if (pageDragRef.current) clearPageDrag();
      }, 0);
    };
    const handleDragEnd = () => {
      if (pageDragRef.current) clearPageDrag();
    };
    document.addEventListener("dragover", handleDragOver, true);
    document.addEventListener("drop", handleDrop, true);
    document.addEventListener("dragend", handleDragEnd, true);
    return () => {
      document.removeEventListener("dragover", handleDragOver, true);
      document.removeEventListener("drop", handleDrop, true);
      document.removeEventListener("dragend", handleDragEnd, true);
    };
  }, []);

  const tree = useMemo(() => {
    const visible = props.pages.filter(
      (page) => !page.inTrash && page.parentType !== "database" && page.parentType !== "data_source",
    );
    const visibleIds = new Set(visible.map((page) => page.id));
    const byParent = new Map<string | null, PageSummary[]>();
    for (const page of visible) {
      const key =
        page.parentType === "page" && page.parentId && page.parentId !== page.id && visibleIds.has(page.parentId)
          ? page.parentId
          : null;
      const list = byParent.get(key) ?? [];
      list.push(page);
      byParent.set(key, list);
    }
    const ordered: Array<{ page: PageSummary; depth: number }> = [];
    const walk = (parentId: string | null, depth: number, ancestors: Set<string>) => {
      for (const page of byParent.get(parentId) ?? []) {
        if (ancestors.has(page.id)) continue;
        ordered.push({ page, depth });
        const nextAncestors = new Set(ancestors);
        nextAncestors.add(page.id);
        walk(page.id, depth + 1, nextAncestors);
      }
    };
    walk(null, 0, new Set());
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
      window.alert(error instanceof Error ? error.message : "Failed to create page");
    }
  }

  async function createSubpage(parent: PageSummary) {
    try {
      const result = await api.post<{ page: PageSummary }>(`/api/workspaces/${props.workspace.id}/pages`, {
        title: "",
        parentType: "page",
        parentId: parent.id,
      });
      await props.onRefreshPages();
      setSidebarOpen(false);
      navigate(`/app/page/${result.page.id}`);
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  }

  function isPageDescendant(sourceId: string, candidateId: string): boolean {
    let cursor = props.pages.find((page) => page.id === candidateId);
    const seen = new Set<string>();
    while (cursor && cursor.parentType === "page" && cursor.parentId && !seen.has(cursor.id)) {
      if (cursor.parentId === sourceId) return true;
      seen.add(cursor.id);
      cursor = props.pages.find((page) => page.id === cursor!.parentId);
    }
    return false;
  }

  async function movePageToParent(pageId: string, parent: PageSummary | null) {
    try {
      await api.post(
        `/api/pages/${pageId}/move`,
        parent ? { parentType: "page", parentId: parent.id } : { parentType: "workspace", parentId: null },
      );
      await props.onRefreshPages();
      notify(parent ? `Page moved inside "${parent.title || "Untitled"}".` : "Page moved to the top level.");
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  }

  function handleRootPageDragOver(event: ReactDragEvent<HTMLElement>) {
    if (!pageDragRef.current) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    setDropPageId(null);
    setRootDropActive(true);
  }

  function handleRootPageDrop(event: ReactDragEvent<HTMLElement>) {
    const source = pageDragRef.current;
    if (!source) return;
    event.preventDefault();
    event.stopPropagation();
    const sourcePage = props.pages.find((page) => page.id === source);
    clearPageDrag();
    if (sourcePage && sourcePage.parentType === "page") void movePageToParent(source, null);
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
      window.alert(error instanceof Error ? error.message : "Failed to create database");
    } finally {
      setCreatingDatabase(false);
    }
  }

  const isActive = (path: string) =>
    location.pathname === path || (path !== "/app" && location.pathname.startsWith(`${path}/`));
  const currentPageId = /^\/app\/(?:page|db)\/([^/]+)/.exec(location.pathname)?.[1] ?? null;

  async function movePageToTrash(page: PageSummary, target: string) {
    if (deletingPageId) return;
    setDeletingPageId(page.id);
    try {
      await api.delete(`/api/pages/${page.id}`);
      notify("Moved to trash.");
      await props.onRefreshPages();
      if (location.pathname === target || currentPageId === page.id) {
        navigate("/app");
      }
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setDeletingPageId(null);
    }
  }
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
    setPublicSlug(currentPage.publicSlug ?? null);
  }, [currentPage]);

  useEffect(() => {
    if (!visibilityMenu) setLinkCopied(false);
  }, [visibilityMenu]);

  async function changeVisibility(next: "private" | "workspace" | "public") {
    if (!currentPage) return;
    if (next === visibility && !(next === "public" && currentPage.publicLevel !== "edit")) {
      if (next === "public") setVisibilityMenu(true);
      return;
    }
    setSavingVisibility(true);
    try {
      const payload = next === "public" ? { generalAccess: "public", publicLevel: "edit" } : { generalAccess: next };
      const result = await api.put<{ generalAccess?: { slug?: string | null } }>(
        `/api/pages/${currentPage.id}/access`,
        payload,
      );
      setVisibility(next);
      if (next === "public") {
        setPublicSlug(result.generalAccess?.slug ?? publicSlug);
        setVisibilityMenu(true);
      } else {
        setVisibilityMenu(false);
      }
      props.onRefreshPages();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Failed to change visibility");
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
        Skip to content
      </a>
      {sidebarOpen ? (
        <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} aria-hidden="true" />
      ) : null}
      <aside className={`sidebar${sidebarOpen ? " open" : ""}`} aria-label="Main navigation">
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
              aria-label="Toggle theme"
              title={`${t("theme.label")}: ${
                props.theme === "light"
                  ? t("theme.light")
                  : props.theme === "dark"
                    ? t("theme.dark")
                    : t("contrast.label")
              }`}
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
                    <span aria-label="Current">
                      <Icon name="check" size={14} />
                    </span>
                  ) : null}
                </button>
              ))}
              <div style={{ borderTop: "1px solid var(--color-border-subtle)", margin: "4px 0" }} />
              <div style={{ padding: 6, display: "flex", gap: 4 }}>
                <input
                  className="input input-sm"
                  placeholder="New workspace"
                  aria-label="New workspace name"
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

        <nav className="sidebar-nav" aria-label="Workspace sections">
          <Link to="/app/search" className={`sidebar-link sidebar-search${isActive("/app/search") ? " active" : ""}`}>
            <span>Search or ask</span>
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

          <div
            className={`sidebar-section${rootDropActive ? " root-drop" : ""}`}
            ref={createMenuRef}
            style={{ position: "relative" }}
            onDragOver={handleRootPageDragOver}
            onDrop={handleRootPageDrop}
          >
            <span>Private</span>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 24, height: 24 }}
              aria-label="Create page or database"
              aria-haspopup="menu"
              aria-expanded={createMenu}
              title="Create page or database"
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
                  <Icon name="file-text" size={14} /> New page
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
                  <Icon name="database" size={14} /> New database
                </button>
              </div>
            ) : null}
          </div>
          <div
            className={`page-tree${rootDropActive ? " root-drop" : ""}`}
            onDragOver={handleRootPageDragOver}
            onDrop={handleRootPageDrop}
          >
            {tree.length === 0 ? (
              <p className="small" style={{ padding: "4px 10px" }}>
                No pages yet.
              </p>
            ) : null}
            {tree.map(({ page, depth }) => {
              const databaseId = typeof page.layout?.databaseId === "string" ? page.layout.databaseId : null;
              const target = databaseId ? `/app/db/${databaseId}` : `/app/page/${page.id}`;
              const label = page.title || "Untitled";
              const invalidDrop =
                draggedPageId === page.id || (draggedPageId ? isPageDescendant(draggedPageId, page.id) : false);
              return (
                <div
                  key={page.id}
                  className={`page-tree-row${draggedPageId === page.id ? " dragging-page" : ""}${
                    dropPageId === page.id && !invalidDrop ? " drop-inside" : ""
                  }`}
                  draggable
                  onDragStart={(event) => {
                    if (deletingPageId === page.id) {
                      event.preventDefault();
                      return;
                    }
                    pageDragRef.current = page.id;
                    setDraggedPageId(page.id);
                    setDropPageId(null);
                    setRootDropActive(false);
                    event.stopPropagation();
                    if (event.dataTransfer) {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("application/x-lume-page", page.id);
                      event.dataTransfer.setData("text/plain", "");
                    }
                  }}
                  onDragEnd={() => clearPageDrag()}
                  onDragOver={(event) => {
                    const source = pageDragRef.current;
                    if (!source) return;
                    event.stopPropagation();
                    if (source === page.id || isPageDescendant(source, page.id)) {
                      setDropPageId(null);
                      return;
                    }
                    event.preventDefault();
                    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
                    setRootDropActive(false);
                    setDropPageId((current) => (current === page.id ? current : page.id));
                  }}
                  onDrop={(event) => {
                    const source = pageDragRef.current;
                    if (!source) return;
                    event.preventDefault();
                    event.stopPropagation();
                    clearPageDrag();
                    if (source !== page.id && !isPageDescendant(source, page.id)) void movePageToParent(source, page);
                  }}
                >
                  <Link
                    to={target}
                    className={`page-tree-item depth-${Math.min(depth, 4)}${location.pathname === target ? " active" : ""}`}
                    style={{ paddingLeft: 8 + Math.min(depth, 12) * 14 }}
                    title={label}
                    draggable={false}
                    onClick={() => setSidebarOpen(false)}
                  >
                    <PageIcon icon={page.icon} size={15} />
                    <span className="tree-title">{label}</span>
                    {page.isFavorite ? (
                      <span aria-hidden="true" style={{ marginLeft: "auto" }}>
                        <Icon name="star-filled" size={13} />
                      </span>
                    ) : null}
                  </Link>
                  <div className="page-tree-actions">
                    <button
                      type="button"
                      className="icon-btn page-tree-add"
                      aria-label={`Add subpage inside ${label}`}
                      title="Add subpage"
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        void createSubpage(page);
                      }}
                    >
                      <Icon name="plus" size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn page-tree-delete"
                      aria-label={`Move ${label} to trash`}
                      title="Move to trash"
                      disabled={deletingPageId === page.id}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        void movePageToTrash(page, target);
                      }}
                    >
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="sidebar-section" style={{ marginTop: "var(--space-4)" }}>
            <span>Productivity</span>
          </div>
          <Link to="/app/templates" className={`sidebar-link${isActive("/app/templates") ? " active" : ""}`}>
            <span className="sidebar-icon">
              <Icon name="layout-template" size={15} />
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
            <span>Administration</span>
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
            Customize sidebar
          </Link>
          <div style={{ position: "relative" }} ref={userMenuRef}>
            <button
              type="button"
              className="workspace-switcher"
              aria-haspopup="menu"
              aria-expanded={userMenu}
              onClick={() => setUserMenu((open) => !open)}
            >
              <Avatar name={props.user.name} color={props.user.avatarColor} icon={props.user.avatarIcon} />
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{props.user.name}</span>
              <Icon name="more-horizontal" size={15} />
            </button>
            {userMenu ? (
              <div className="menu" style={{ bottom: 42, left: 0, right: 0 }} role="menu">
                <div className="small" style={{ padding: "4px 10px" }}>
                  {props.user.email}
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
              aria-label="Open menu"
              onClick={() => setSidebarOpen(true)}
            >
              <Icon name="menu" size={18} />
            </button>
            <span className="topbar-breadcrumb">
              {currentPage ? (
                <>
                  <PageIcon icon={currentPage.icon} size={15} />
                  <span className="topbar-page-title">{currentPage.title || "Untitled"}</span>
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
                      {visibility === "public" && publicSlug ? (
                        <div className="visibility-link">
                          <span className="small">Anyone with this link can edit live</span>
                          <code title={`${window.location.origin}/p/${publicSlug}`}>
                            {window.location.origin}/p/{publicSlug}
                          </code>
                          <div className="row">
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                void navigator.clipboard
                                  ?.writeText(`${window.location.origin}/p/${publicSlug}`)
                                  .catch(() => undefined);
                                setLinkCopied(true);
                              }}
                            >
                              {linkCopied ? "Copied!" : "Copy link"}
                            </button>
                            <a
                              className="btn btn-sm"
                              href={`/p/${publicSlug}`}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Open
                            </a>
                          </div>
                        </div>
                      ) : null}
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
        <Link to="/app/styleguide" className="help-fab" aria-label="Help and shortcuts">
          <Icon name="help" size={17} />
        </Link>
      </div>
      {databaseModal ? (
        <Modal
          title="New database"
          onClose={() => setDatabaseModal(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setDatabaseModal(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={creatingDatabase || !databaseName.trim()}
                onClick={() => void createDatabase()}
              >
                Create database
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="new-db-name">
              Database name
            </label>
            <input
              id="new-db-name"
              className="input"
              autoFocus
              placeholder="e.g. Projects, CRM, Tasks"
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
