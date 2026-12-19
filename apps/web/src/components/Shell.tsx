import {
  DEFAULT_SIDEBAR_PREFERENCES,
  normalizeSidebarPreferences,
  type SidebarAppId,
  type SidebarBuiltinLinkId,
  type SidebarPreferences,
} from "@lume/core";
import {
  Fragment,
  type DragEvent as ReactDragEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "../api";
import { useLocale } from "../i18n";
import { Link, navigate, useLocation } from "../navigation";
import type { PageSummary, Workspace } from "../types";
import type { CurrentUser } from "./Auth";
import { Icon, type IconName, LumeLogo, PageIcon } from "./Icon";
import { Avatar, EmptyState, errorMessage, Modal, useConfirm, usePrompt, useToast } from "./ui";

const SIDEBAR_APP_DEFS: ReadonlyArray<{
  id: SidebarAppId;
  to: string;
  labelKey: string;
  icon: IconName;
}> = [
  { id: "inbox", to: "/app/inbox", labelKey: "nav.inbox", icon: "inbox" },
  { id: "calendar", to: "/app/calendar", labelKey: "nav.calendar", icon: "calendar" },
  { id: "ai", to: "/app/ai", labelKey: "nav.ai", icon: "sparkles" },
  { id: "mail", to: "/app/mail", labelKey: "nav.mail", icon: "mail" },
];

const SIDEBAR_LINK_DEFS: Record<SidebarBuiltinLinkId, { to: string; labelKey: string; icon: IconName }> = {
  library: { to: "/app/library", labelKey: "nav.library", icon: "library" },
  templates: { to: "/app/templates", labelKey: "nav.templates", icon: "layout-template" },
  automations: { to: "/app/automations", labelKey: "nav.automations", icon: "zap" },
  trash: { to: "/app/trash", labelKey: "nav.trash", icon: "trash" },
  settings: { to: "/app/settings", labelKey: "nav.settings", icon: "settings" },
  admin: { to: "/app/admin", labelKey: "nav.admin", icon: "shield" },
  developers: { to: "/app/developers", labelKey: "nav.developers", icon: "code" },
};

const SIDEBAR_SECTION_DEFS: Record<
  "productivity" | "administration",
  { label: string; linkIds: SidebarBuiltinLinkId[] }
> = {
  productivity: { label: "Productivity", linkIds: ["library", "templates", "automations", "trash"] },
  administration: { label: "Administration", linkIds: ["settings", "admin", "developers"] },
};

function moveListItem<T>(items: readonly T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (target < 0 || target >= items.length) return [...items];
  const next = [...items];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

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
  const [helpMenuOpen, setHelpMenuOpen] = useState(false);
  const [visibility, setVisibility] = useState<"private" | "workspace" | "public">("private");
  const [publicSlug, setPublicSlug] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [savingVisibility, setSavingVisibility] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const createMenuRef = useRef<HTMLDivElement>(null);
  const visibilityMenuRef = useRef<HTMLDivElement>(null);
  const helpMenuRef = useRef<HTMLDivElement>(null);
  const pageDragRef = useRef<string | null>(null);
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dropPageId, setDropPageId] = useState<string | null>(null);
  const [rootDropActive, setRootDropActive] = useState(false);
  const prompt = usePrompt();
  const confirm = useConfirm();
  const [sidebarCustomizing, setSidebarCustomizing] = useState(false);
  const [sidebarPrefs, setSidebarPrefs] = useState<SidebarPreferences>(DEFAULT_SIDEBAR_PREFERENCES);
  const sidebarPrefsRef = useRef<SidebarPreferences>(DEFAULT_SIDEBAR_PREFERENCES);
  sidebarPrefsRef.current = sidebarPrefs;
  const sidebarSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const [sidebarPagePicker, setSidebarPagePicker] = useState<
    { mode: "shortcut" } | { mode: "section"; sectionId: string } | null
  >(null);
  const [sidebarPageQuery, setSidebarPageQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    setSidebarCustomizing(false);
    setSidebarPagePicker(null);
    api
      .get<{ preferences: unknown }>(`/api/workspaces/${encodeURIComponent(props.workspace.id)}/sidebar`)
      .then((response) => {
        if (!cancelled) setSidebarPrefs(normalizeSidebarPreferences(response.preferences));
      })
      .catch(() => {
        if (!cancelled) setSidebarPrefs(DEFAULT_SIDEBAR_PREFERENCES);
      });
    return () => {
      cancelled = true;
    };
  }, [props.workspace.id, props.user.id]);

  useEffect(() => {
    setSidebarOpen(false);
    setWorkspaceMenu(false);
    setUserMenu(false);
    setCreateMenu(false);
    setVisibilityMenu(false);
    setHelpMenuOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const oauth = params.get("oauth");
    if (!oauth) return;
    if (!location.pathname.startsWith("/app/settings")) {
      if (oauth === "connected") {
        const provider = params.get("provider") === "google" ? "Google" : "OAuth";
        notify(`${provider} account connected. You can sync Gmail and Calendar now.`);
      } else {
        notify("The Google connection was cancelled or failed. Please try again.", "error");
      }
    }
    params.delete("oauth");
    params.delete("provider");
    const query = params.toString();
    navigate(`${location.pathname}${query ? `?${query}` : ""}`, true);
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
        setHelpMenuOpen(false);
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
      if (helpMenuRef.current && !helpMenuRef.current.contains(target)) setHelpMenuOpen(false);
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

  const sidebarTreePages = useMemo(() => tree.map((item) => item.page), [tree]);
  const sidebarPageById = useMemo(() => new Map(sidebarTreePages.map((page) => [page.id, page])), [sidebarTreePages]);
  const sidebarPickerSection =
    sidebarPagePicker?.mode === "section"
      ? (sidebarPrefs.customSections.find((section) => section.id === sidebarPagePicker.sectionId) ?? null)
      : null;
  const sidebarPickerExcluded = new Set(
    sidebarPagePicker?.mode === "shortcut"
      ? sidebarPrefs.shortcuts.map((shortcut) => shortcut.pageId)
      : (sidebarPickerSection?.pageIds ?? []),
  );
  const sidebarPickerCandidates = sidebarTreePages
    .filter((page) => !sidebarPickerExcluded.has(page.id))
    .filter((page) => {
      const query = sidebarPageQuery.trim().toLowerCase();
      return !query || (page.title || "Untitled").toLowerCase().includes(query);
    })
    .sort((left, right) => (left.title || "Untitled").localeCompare(right.title || "Untitled", "en-US"));

  function queueSidebarSave(preferences: SidebarPreferences) {
    const workspaceId = props.workspace.id;
    sidebarSaveChainRef.current = sidebarSaveChainRef.current
      .catch(() => undefined)
      .then(async () => {
        try {
          await api.put(`/api/workspaces/${encodeURIComponent(workspaceId)}/sidebar`, preferences);
        } catch (caught) {
          notify(errorMessage(caught), "error");
        }
      });
  }

  function commitSidebarPreferences(next: SidebarPreferences) {
    const knownPages = new Set(sidebarTreePages.map((page) => page.id));
    const cleaned = normalizeSidebarPreferences({
      ...next,
      shortcuts: next.shortcuts.filter((shortcut) => knownPages.has(shortcut.pageId)),
      customSections: next.customSections.map((section) => ({
        ...section,
        pageIds: section.pageIds.filter((pageId) => knownPages.has(pageId)),
      })),
    });
    sidebarPrefsRef.current = cleaned;
    setSidebarPrefs(cleaned);
    queueSidebarSave(cleaned);
  }

  function updateSidebarPreferences(updater: (current: SidebarPreferences) => SidebarPreferences) {
    commitSidebarPreferences(updater(sidebarPrefsRef.current));
  }

  function toggleHiddenApp(id: SidebarAppId) {
    updateSidebarPreferences((current) => ({
      ...current,
      hiddenApps: current.hiddenApps.includes(id)
        ? current.hiddenApps.filter((item) => item !== id)
        : [...current.hiddenApps, id],
    }));
  }

  function moveSidebarApp(id: SidebarAppId, direction: -1 | 1) {
    updateSidebarPreferences((current) => {
      const index = current.appOrder.indexOf(id);
      if (index < 0) return current;
      return { ...current, appOrder: moveListItem(current.appOrder, index, direction) };
    });
  }

  function toggleHiddenSection(id: string) {
    updateSidebarPreferences((current) => ({
      ...current,
      hiddenSections: current.hiddenSections.includes(id)
        ? current.hiddenSections.filter((item) => item !== id)
        : [...current.hiddenSections, id],
    }));
  }

  function moveSidebarSection(id: string, direction: -1 | 1) {
    updateSidebarPreferences((current) => {
      const index = current.sectionOrder.indexOf(id);
      if (index < 0) return current;
      return { ...current, sectionOrder: moveListItem(current.sectionOrder, index, direction) };
    });
  }

  function toggleHiddenLink(id: SidebarBuiltinLinkId) {
    updateSidebarPreferences((current) => ({
      ...current,
      hiddenLinks: current.hiddenLinks.includes(id)
        ? current.hiddenLinks.filter((item) => item !== id)
        : [...current.hiddenLinks, id],
    }));
  }

  function removeSidebarShortcut(pageId: string) {
    updateSidebarPreferences((current) => ({
      ...current,
      shortcuts: current.shortcuts.filter((shortcut) => shortcut.pageId !== pageId),
    }));
  }

  function addSidebarShortcut(pageId: string) {
    updateSidebarPreferences((current) =>
      current.shortcuts.some((shortcut) => shortcut.pageId === pageId)
        ? current
        : { ...current, shortcuts: [...current.shortcuts, { pageId }] },
    );
    setSidebarPagePicker(null);
    setSidebarPageQuery("");
    notify("Shortcut added to sidebar.");
  }

  function addPageToCustomSection(sectionId: string, pageId: string) {
    updateSidebarPreferences((current) => ({
      ...current,
      customSections: current.customSections.map((section) =>
        section.id === sectionId && !section.pageIds.includes(pageId)
          ? { ...section, pageIds: [...section.pageIds, pageId] }
          : section,
      ),
    }));
    setSidebarPagePicker(null);
    setSidebarPageQuery("");
    notify("Page added to section.");
  }

  function removePageFromCustomSection(sectionId: string, pageId: string) {
    updateSidebarPreferences((current) => ({
      ...current,
      customSections: current.customSections.map((section) =>
        section.id === sectionId ? { ...section, pageIds: section.pageIds.filter((item) => item !== pageId) } : section,
      ),
    }));
  }

  async function addCustomSection() {
    const name = await prompt({
      title: "Add sidebar section",
      label: "Section name",
      placeholder: "e.g. Study, Projects",
      defaultValue: "",
      confirmLabel: "Add section",
      message: "Create a section, then add pages from your workspace to it.",
    });
    if (!name?.trim()) return;
    const id = `sec_${Date.now().toString(36)}`;
    updateSidebarPreferences((current) => ({
      ...current,
      customSections: [...current.customSections, { id, name: name.trim(), pageIds: [] }],
      sectionOrder: [...current.sectionOrder, id],
    }));
    notify("Sidebar section added.");
  }

  async function renameCustomSection(sectionId: string, currentName: string) {
    const name = await prompt({
      title: "Rename sidebar section",
      label: "Section name",
      defaultValue: currentName,
      confirmLabel: "Save",
    });
    if (!name?.trim() || name.trim() === currentName) return;
    updateSidebarPreferences((current) => ({
      ...current,
      customSections: current.customSections.map((section) =>
        section.id === sectionId ? { ...section, name: name.trim() } : section,
      ),
    }));
  }

  async function deleteCustomSection(sectionId: string, name: string) {
    if (
      !(await confirm({
        title: "Delete sidebar section",
        message: `Delete section "${name}"? Pages stay in your workspace.`,
        confirmLabel: "Delete",
        danger: true,
      }))
    )
      return;
    updateSidebarPreferences((current) => ({
      ...current,
      customSections: current.customSections.filter((section) => section.id !== sectionId),
      sectionOrder: current.sectionOrder.filter((id) => id !== sectionId),
      hiddenSections: current.hiddenSections.filter((id) => id !== sectionId),
    }));
    setSidebarPagePicker((current) =>
      current?.mode === "section" && current.sectionId === sectionId ? null : current,
    );
    notify("Sidebar section deleted.");
  }

  async function resetSidebarPreferences() {
    if (
      !(await confirm({
        title: "Reset sidebar",
        message: "Reset your sidebar to the default layout? Custom sections and shortcuts will be removed.",
        confirmLabel: "Reset",
        danger: true,
      }))
    )
      return;
    commitSidebarPreferences(DEFAULT_SIDEBAR_PREFERENCES);
    notify("Sidebar reset to defaults.");
  }

  function finishSidebarCustomizing() {
    setSidebarCustomizing(false);
    setSidebarPagePicker(null);
    notify("Sidebar updated.");
  }

  async function createPage() {
    try {
      const result = await api.post<{ page: PageSummary }>(`/api/workspaces/${props.workspace.id}/pages`, {
        title: "",
      });
      props.onRefreshPages();
      navigate(`/app/page/${result.page.id}`);
    } catch (error) {
      notify(errorMessage(error), "error");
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
      notify(errorMessage(error), "error");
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
      notify(errorMessage(error), "error");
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

  const sidebarPrivateSection = (
    <>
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
    </>
  );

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
                  aria-label="Create workspace"
                  disabled={creatingWorkspace || !newWorkspaceName.trim()}
                  onClick={() => void createWorkspace()}
                >
                  <Icon name="plus" size={13} />
                </button>
              </div>
              <div style={{ borderTop: "1px solid var(--color-border-subtle)", margin: "4px 0" }} />
              <Link
                to="/app/settings?tab=workspace"
                className="menu-item"
                role="menuitem"
                onClick={() => setWorkspaceMenu(false)}
              >
                <Icon name="sliders" size={14} /> Workspace settings
              </Link>
              <Link
                to="/app/settings?tab=members"
                className="menu-item"
                role="menuitem"
                onClick={() => setWorkspaceMenu(false)}
              >
                <Icon name="user-plus" size={14} /> Invite members
              </Link>
            </div>
          ) : null}
        </div>

        <nav
          className={`sidebar-nav${sidebarCustomizing ? " sidebar-customizing" : ""}`}
          aria-label="Workspace sections"
        >
          {!sidebarCustomizing ? (
            <Link to="/app/search" className={`sidebar-link sidebar-search${isActive("/app/search") ? " active" : ""}`}>
              <span>Search or ask</span>
              <kbd>Ctrl+K</kbd>
            </Link>
          ) : null}
          {sidebarCustomizing ? (
            <div className="sidebar-customizer">
              <div className="sidebar-customizer-header">
                <div>
                  <strong>Customize sidebar</strong>
                  <div className="small">
                    Reorder, show or hide items, and add shortcuts or sections. Changes save automatically.
                  </div>
                </div>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => void resetSidebarPreferences()}>
                  Reset
                </button>
              </div>

              <div className="sidebar-customizer-group" role="group" aria-label="Sidebar apps">
                <div className="sidebar-customizer-title">Apps</div>
                {sidebarPrefs.appOrder.map((id, index) => {
                  const def = SIDEBAR_APP_DEFS.find((item) => item.id === id);
                  if (!def) return null;
                  const label = t(def.labelKey);
                  const hidden = sidebarPrefs.hiddenApps.includes(id);
                  return (
                    <div key={id} className="sidebar-customize-row">
                      <span className="sidebar-customize-drag" aria-hidden="true">
                        <Icon name="more-vertical" size={13} />
                      </span>
                      <span className="sidebar-icon">
                        <Icon name={def.icon} size={15} />
                      </span>
                      <span className="sidebar-customize-label">{label}</span>
                      <div className="sidebar-customize-actions">
                        <button
                          type="button"
                          className="icon-btn sidebar-customize-action"
                          aria-label={`Move ${label} up`}
                          title="Move up"
                          disabled={index === 0}
                          onClick={() => moveSidebarApp(id, -1)}
                        >
                          <Icon name="arrow-up" size={12} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn sidebar-customize-action"
                          aria-label={`Move ${label} down`}
                          title="Move down"
                          disabled={index === sidebarPrefs.appOrder.length - 1}
                          onClick={() => moveSidebarApp(id, 1)}
                        >
                          <Icon name="arrow-down" size={12} />
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={!hidden}
                          aria-label={`Show ${label} in sidebar`}
                          title={hidden ? "Show in sidebar" : "Hide from sidebar"}
                          className={`sidebar-customize-switch${hidden ? "" : " on"}`}
                          onClick={() => toggleHiddenApp(id)}
                        >
                          <span />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="sidebar-customizer-group" role="group" aria-label="Sidebar shortcuts">
                <div className="sidebar-customizer-title">Shortcuts</div>
                {sidebarPrefs.shortcuts.length === 0 ? (
                  <p className="small sidebar-customizer-empty">Pin pages for quick access.</p>
                ) : (
                  sidebarPrefs.shortcuts.map((shortcut) => {
                    const page = sidebarPageById.get(shortcut.pageId);
                    const label = shortcut.label?.trim() || page?.title || "Removed page";
                    return (
                      <div key={shortcut.pageId} className="sidebar-customize-row">
                        <span className="sidebar-customize-drag" aria-hidden="true">
                          <Icon name="more-vertical" size={13} />
                        </span>
                        {page ? <PageIcon icon={page.icon} size={15} /> : <Icon name="file-text" size={15} />}
                        <span className="sidebar-customize-label">{label}</span>
                        <button
                          type="button"
                          className="icon-btn sidebar-customize-action"
                          aria-label={`Remove shortcut ${label}`}
                          title="Remove shortcut"
                          onClick={() => removeSidebarShortcut(shortcut.pageId)}
                        >
                          <Icon name="x" size={13} />
                        </button>
                      </div>
                    );
                  })
                )}
                <button
                  type="button"
                  className="btn btn-sm sidebar-customize-add"
                  onClick={() => {
                    setSidebarPageQuery("");
                    setSidebarPagePicker({ mode: "shortcut" });
                  }}
                >
                  <Icon name="plus" size={14} /> Add shortcut
                </button>
              </div>

              <div className="sidebar-customizer-group" role="group" aria-label="Sidebar sections">
                <div className="sidebar-customizer-title">Sections</div>
                {sidebarPrefs.sectionOrder.map((sectionId, index) => {
                  const customSection = sidebarPrefs.customSections.find((section) => section.id === sectionId);
                  const builtinSection =
                    sectionId === "productivity" || sectionId === "administration"
                      ? SIDEBAR_SECTION_DEFS[sectionId]
                      : null;
                  if (sectionId !== "private" && !builtinSection && !customSection) return null;
                  const label =
                    sectionId === "private" ? "Private" : (builtinSection?.label ?? customSection?.name ?? "");
                  const hidden = sidebarPrefs.hiddenSections.includes(sectionId);
                  const sectionPages = customSection
                    ? customSection.pageIds
                        .map((pageId) => sidebarPageById.get(pageId))
                        .filter((page): page is NonNullable<typeof page> => Boolean(page))
                    : [];
                  return (
                    <div key={sectionId} className="sidebar-customize-section">
                      <div className="sidebar-customize-row">
                        <span className="sidebar-customize-drag" aria-hidden="true">
                          <Icon name="more-vertical" size={13} />
                        </span>
                        <span className="sidebar-customize-label">{label}</span>
                        <div className="sidebar-customize-actions">
                          <button
                            type="button"
                            className="icon-btn sidebar-customize-action"
                            aria-label={`Move section ${label} up`}
                            title="Move up"
                            disabled={index === 0}
                            onClick={() => moveSidebarSection(sectionId, -1)}
                          >
                            <Icon name="arrow-up" size={12} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn sidebar-customize-action"
                            aria-label={`Move section ${label} down`}
                            title="Move down"
                            disabled={index === sidebarPrefs.sectionOrder.length - 1}
                            onClick={() => moveSidebarSection(sectionId, 1)}
                          >
                            <Icon name="arrow-down" size={12} />
                          </button>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={!hidden}
                            aria-label={`Show section ${label} in sidebar`}
                            title={hidden ? "Show section" : "Hide section"}
                            className={`sidebar-customize-switch${hidden ? "" : " on"}`}
                            onClick={() => toggleHiddenSection(sectionId)}
                          >
                            <span />
                          </button>
                          {customSection ? (
                            <>
                              <button
                                type="button"
                                className="icon-btn sidebar-customize-action"
                                aria-label={`Rename section ${label}`}
                                title="Rename section"
                                onClick={() => void renameCustomSection(sectionId, customSection.name)}
                              >
                                <Icon name="pencil" size={12} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn sidebar-customize-action danger"
                                aria-label={`Delete section ${label}`}
                                title="Delete section"
                                onClick={() => void deleteCustomSection(sectionId, customSection.name)}
                              >
                                <Icon name="trash" size={12} />
                              </button>
                            </>
                          ) : null}
                        </div>
                      </div>
                      {sectionId === "private" ? (
                        <p className="small sidebar-customize-note">Your page tree and new page controls.</p>
                      ) : null}
                      {builtinSection
                        ? builtinSection.linkIds.map((linkId) => {
                            const linkDef = SIDEBAR_LINK_DEFS[linkId];
                            const linkLabel = t(linkDef.labelKey);
                            const linkHidden = sidebarPrefs.hiddenLinks.includes(linkId);
                            return (
                              <div key={linkId} className="sidebar-customize-row sidebar-customize-subrow">
                                <span className="sidebar-icon">
                                  <Icon name={linkDef.icon} size={14} />
                                </span>
                                <span className="sidebar-customize-label">{linkLabel}</span>
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={!linkHidden}
                                  aria-label={`Show ${linkLabel} in sidebar`}
                                  title={linkHidden ? "Show link" : "Hide link"}
                                  className={`sidebar-customize-switch${linkHidden ? "" : " on"}`}
                                  onClick={() => toggleHiddenLink(linkId)}
                                >
                                  <span />
                                </button>
                              </div>
                            );
                          })
                        : null}
                      {customSection ? (
                        <>
                          {sectionPages.length === 0 ? (
                            <p className="small sidebar-customizer-empty sidebar-customize-note">
                              No pages in this section yet.
                            </p>
                          ) : (
                            sectionPages.map((page) => {
                              const pageLabel = page.title || "Untitled";
                              return (
                                <div key={page.id} className="sidebar-customize-row sidebar-customize-subrow">
                                  <PageIcon icon={page.icon} size={14} />
                                  <span className="sidebar-customize-label">{pageLabel}</span>
                                  <button
                                    type="button"
                                    className="icon-btn sidebar-customize-action"
                                    aria-label={`Remove ${pageLabel} from ${customSection.name}`}
                                    title="Remove page"
                                    onClick={() => removePageFromCustomSection(customSection.id, page.id)}
                                  >
                                    <Icon name="x" size={12} />
                                  </button>
                                </div>
                              );
                            })
                          )}
                          <button
                            type="button"
                            className="btn btn-sm sidebar-customize-add sidebar-customize-add-sub"
                            onClick={() => {
                              setSidebarPageQuery("");
                              setSidebarPagePicker({ mode: "section", sectionId: customSection.id });
                            }}
                          >
                            <Icon name="plus" size={13} /> Add pages
                          </button>
                        </>
                      ) : null}
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="btn btn-sm sidebar-customize-add"
                  onClick={() => void addCustomSection()}
                >
                  <Icon name="plus" size={14} /> Add section
                </button>
              </div>

              <button type="button" className="btn btn-primary sidebar-done-btn" onClick={finishSidebarCustomizing}>
                <Icon name="check" size={15} /> Done
              </button>
            </div>
          ) : (
            <>
              <Link to="/app/home" className={`sidebar-link${isActive("/app/home") ? " active" : ""}`}>
                <span className="sidebar-icon">
                  <Icon name="home" size={15} />
                </span>{" "}
                {t("nav.home")}
              </Link>
              <Link to="/app/meetings" className={`sidebar-link${isActive("/app/meetings") ? " active" : ""}`}>
                <span className="sidebar-icon">
                  <Icon name="video" size={15} />
                </span>{" "}
                {t("nav.meetings")}
              </Link>
              <Link to="/app/people" className={`sidebar-link${isActive("/app/people") ? " active" : ""}`}>
                <span className="sidebar-icon">
                  <Icon name="users" size={15} />
                </span>{" "}
                {t("nav.people")}
              </Link>
              {sidebarPrefs.appOrder.map((id) => {
                if (sidebarPrefs.hiddenApps.includes(id)) return null;
                const def = SIDEBAR_APP_DEFS.find((item) => item.id === id);
                if (!def) return null;
                return (
                  <Link key={id} to={def.to} className={`sidebar-link${isActive(def.to) ? " active" : ""}`}>
                    <span className="sidebar-icon">
                      <Icon name={def.icon} size={15} />
                    </span>{" "}
                    {t(def.labelKey)}
                    {id === "inbox" && (props.workspace.unreadNotifications ?? 0) > 0 ? (
                      <span className="badge" style={{ marginLeft: "auto" }}>
                        {props.workspace.unreadNotifications}
                      </span>
                    ) : null}
                  </Link>
                );
              })}
              {sidebarPrefs.shortcuts.map((shortcut) => {
                const page = sidebarPageById.get(shortcut.pageId);
                if (!page) return null;
                const databaseId = typeof page.layout?.databaseId === "string" ? page.layout.databaseId : null;
                const target = databaseId ? `/app/db/${databaseId}` : `/app/page/${page.id}`;
                const label = shortcut.label?.trim() || page.title || "Untitled";
                return (
                  <Link
                    key={`shortcut-${shortcut.pageId}`}
                    to={target}
                    className={`sidebar-link sidebar-shortcut${isActive(target) ? " active" : ""}`}
                    title={label}
                    onClick={() => setSidebarOpen(false)}
                  >
                    <PageIcon icon={page.icon} size={15} />
                    <span className="tree-title">{label}</span>
                  </Link>
                );
              })}
              {sidebarPrefs.sectionOrder.map((sectionId) => {
                if (sidebarPrefs.hiddenSections.includes(sectionId)) return null;
                if (sectionId === "private") {
                  return <Fragment key={sectionId}>{sidebarPrivateSection}</Fragment>;
                }
                if (sectionId === "productivity" || sectionId === "administration") {
                  const section = SIDEBAR_SECTION_DEFS[sectionId];
                  const links = section.linkIds.filter((linkId) => !sidebarPrefs.hiddenLinks.includes(linkId));
                  if (links.length === 0) return null;
                  return (
                    <Fragment key={sectionId}>
                      <div className="sidebar-section" style={{ marginTop: "var(--space-4)" }}>
                        <span>{section.label}</span>
                      </div>
                      {links.map((linkId) => {
                        const linkDef = SIDEBAR_LINK_DEFS[linkId];
                        return (
                          <Link
                            key={linkId}
                            to={linkDef.to}
                            className={`sidebar-link${isActive(linkDef.to) ? " active" : ""}`}
                          >
                            <span className="sidebar-icon">
                              <Icon name={linkDef.icon} size={15} />
                            </span>{" "}
                            {t(linkDef.labelKey)}
                          </Link>
                        );
                      })}
                    </Fragment>
                  );
                }
                const customSection = sidebarPrefs.customSections.find((section) => section.id === sectionId);
                if (!customSection) return null;
                const pages = customSection.pageIds
                  .map((pageId) => sidebarPageById.get(pageId))
                  .filter((page): page is NonNullable<typeof page> => Boolean(page));
                return (
                  <Fragment key={sectionId}>
                    <div className="sidebar-section" style={{ marginTop: "var(--space-4)" }}>
                      <span>{customSection.name}</span>
                    </div>
                    {pages.map((page) => {
                      const databaseId = typeof page.layout?.databaseId === "string" ? page.layout.databaseId : null;
                      const target = databaseId ? `/app/db/${databaseId}` : `/app/page/${page.id}`;
                      return (
                        <Link
                          key={page.id}
                          to={target}
                          className={`sidebar-link${isActive(target) ? " active" : ""}`}
                          title={page.title || "Untitled"}
                          onClick={() => setSidebarOpen(false)}
                        >
                          <PageIcon icon={page.icon} size={15} />
                          <span className="tree-title">{page.title || "Untitled"}</span>
                        </Link>
                      );
                    })}
                  </Fragment>
                );
              })}
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-help-menu" ref={helpMenuRef}>
            <button
              type="button"
              className="sidebar-link sidebar-footer-link"
              aria-haspopup="menu"
              aria-expanded={helpMenuOpen}
              onClick={() => {
                setHelpMenuOpen((open) => !open);
                setWorkspaceMenu(false);
                setUserMenu(false);
                setCreateMenu(false);
                setVisibilityMenu(false);
              }}
            >
              <span className="sidebar-icon">
                <Icon name="help" size={14} />
              </span>{" "}
              Help and resources
            </button>
            {helpMenuOpen ? (
              <div
                className="menu help-menu"
                role="menu"
                aria-label="Help and resources"
                style={{ bottom: "calc(100% + 6px)", left: 0, right: 0 }}
              >
                <Link to="/app/help" className="menu-item" role="menuitem" onClick={() => setHelpMenuOpen(false)}>
                  <Icon name="help" size={14} /> Help center
                </Link>
                <Link
                  to="/app/help?section=shortcuts"
                  className="menu-item"
                  role="menuitem"
                  onClick={() => setHelpMenuOpen(false)}
                >
                  <Icon name="command" size={14} /> Keyboard shortcuts
                </Link>
                <Link
                  to="/app/help?section=whats-new"
                  className="menu-item"
                  role="menuitem"
                  onClick={() => setHelpMenuOpen(false)}
                >
                  <Icon name="sparkles" size={14} /> What&apos;s new
                </Link>
                <a
                  href="https://github.com/bryanrafaelbueno/Lume/tree/main/docs"
                  className="menu-item"
                  role="menuitem"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setHelpMenuOpen(false)}
                >
                  <Icon name="file-text" size={14} /> Documentation
                </a>
                <a
                  href="https://github.com/bryanrafaelbueno/Lume/issues"
                  className="menu-item"
                  role="menuitem"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setHelpMenuOpen(false)}
                >
                  <Icon name="message-circle" size={14} /> Report an issue
                </a>
              </div>
            ) : null}
          </div>
          {!sidebarCustomizing ? (
            <button
              type="button"
              className="sidebar-link sidebar-footer-link sidebar-customize-trigger"
              onClick={() => {
                setSidebarCustomizing(true);
                setSidebarPagePicker(null);
                setSidebarPageQuery("");
                setWorkspaceMenu(false);
                setUserMenu(false);
                setCreateMenu(false);
                setHelpMenuOpen(false);
              }}
            >
              <span className="sidebar-icon">
                <Icon name="panel-left" size={14} />
              </span>{" "}
              Customize sidebar
            </button>
          ) : null}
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
                <Link
                  to="/app/settings?tab=profile"
                  className="menu-item"
                  role="menuitem"
                  onClick={() => setUserMenu(false)}
                >
                  <Icon name="sliders" size={14} /> Preferences
                </Link>
                <Link
                  to="/app/settings?tab=notifications"
                  className="menu-item"
                  role="menuitem"
                  onClick={() => setUserMenu(false)}
                >
                  <Icon name="bell" size={14} /> Notifications
                </Link>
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
      </div>
      {sidebarPagePicker && (sidebarPagePicker.mode === "shortcut" || sidebarPickerSection) ? (
        <Modal
          title={
            sidebarPagePicker.mode === "shortcut"
              ? "Add sidebar shortcut"
              : `Add pages to ${sidebarPickerSection?.name ?? "section"}`
          }
          onClose={() => {
            setSidebarPagePicker(null);
            setSidebarPageQuery("");
          }}
          wide
        >
          <div className="field">
            <label className="label" htmlFor="sidebar-page-search">
              Search pages
            </label>
            <input
              id="sidebar-page-search"
              className="input"
              placeholder="Search pages…"
              aria-label="Search pages"
              autoFocus
              value={sidebarPageQuery}
              onChange={(event) => setSidebarPageQuery(event.target.value)}
            />
          </div>
          {sidebarPickerCandidates.length === 0 ? (
            <EmptyState
              title="No pages available"
              hint={
                sidebarPickerExcluded.size > 0
                  ? "Every matching page is already in this list. Create another page or try a different search."
                  : "Create a page in the workspace first, then return here to add it."
              }
            />
          ) : (
            <div className="sidebar-page-picker-list">
              {sidebarPickerCandidates.map((page) => (
                <button
                  key={page.id}
                  type="button"
                  className="menu-item sidebar-page-picker-item"
                  onClick={() => {
                    if (sidebarPagePicker.mode === "shortcut") addSidebarShortcut(page.id);
                    else addPageToCustomSection(sidebarPagePicker.sectionId, page.id);
                  }}
                >
                  <PageIcon icon={page.icon} size={16} />
                  <span className="tree-title">{page.title || "Untitled"}</span>
                  <Icon name="plus" size={14} />
                </button>
              ))}
            </div>
          )}
        </Modal>
      ) : null}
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
