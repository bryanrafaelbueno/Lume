import { type RoutineSchedule, routineScheduleLabel } from "@lume/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import type { PageSummary } from "../types";
import { Icon, type IconName, PageIcon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { SkillsManager } from "./SkillsManager";
import { EmptyState, ErrorBanner, errorMessage, LoadingBlock, useConfirm, useToast } from "./ui";

type LibraryTab =
  | "all"
  | "recents"
  | "favorites"
  | "teamspaces"
  | "shared"
  | "private"
  | "archived"
  | "meetings"
  | "skills"
  | "routines";
type LibrarySort = "updated" | "created" | "title" | "viewed";

interface LibraryMeetingNote {
  id: string;
  title: string;
  pageId: string | null;
  status: string;
  summary: string;
  createdAt: string;
}

interface LibraryRoutine {
  id: string;
  name: string;
  instructions: string;
  agentId: string | null;
  agentName: string | null;
  schedule: RoutineSchedule;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  createdAt: string;
}

const LIBRARY_TABS: ReadonlyArray<{ id: LibraryTab; label: string; icon: IconName }> = [
  { id: "all", label: "All", icon: "library" },
  { id: "recents", label: "Recents", icon: "history" },
  { id: "favorites", label: "Favorites", icon: "star" },
  { id: "teamspaces", label: "Teamspaces", icon: "building" },
  { id: "shared", label: "Shared", icon: "users" },
  { id: "private", label: "Private", icon: "lock" },
  { id: "archived", label: "Archived", icon: "archive" },
  { id: "meetings", label: "Meeting notes", icon: "video" },
  { id: "skills", label: "Skills", icon: "lightbulb" },
  { id: "routines", label: "Routines", icon: "clock" },
];

function pageHref(page: PageSummary): string {
  const databaseId =
    page.layout && typeof page.layout.databaseId === "string" && page.layout.databaseId ? page.layout.databaseId : null;
  if (databaseId) {
    const recordId =
      page.layout && typeof page.layout.recordId === "string" && page.layout.recordId ? page.layout.recordId : null;
    return `/app/db/${databaseId}${recordId ? `?record=${encodeURIComponent(recordId)}` : ""}`;
  }
  return `/app/page/${page.id}`;
}

function pageIsDatabase(page: PageSummary): boolean {
  return Boolean(page.layout && typeof page.layout.databaseId === "string" && page.layout.databaseId);
}

function accessBadge(page: PageSummary): string {
  if (page.generalAccess === "public") return "Public";
  if (page.generalAccess === "workspace") return "Workspace";
  return "Private";
}

export function LibraryPage(props: { workspaceId: string; onChanged: () => void }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [recentAt, setRecentAt] = useState<Map<string, string>>(() => new Map());
  const [meetingNotes, setMeetingNotes] = useState<LibraryMeetingNote[]>([]);
  const [routines, setRoutines] = useState<LibraryRoutine[]>([]);
  const [skillCount, setSkillCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<LibraryTab>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<LibrarySort>("updated");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [pagesResponse, recentResponse, notesResponse, skillsResponse, routinesResponse] = await Promise.all([
        api.get<{ pages: PageSummary[] }>(`/api/workspaces/${props.workspaceId}/pages?archived=all`),
        api.get<{ recent: Array<{ id: string; accessedAt?: string }> }>(`/api/workspaces/${props.workspaceId}/recent`),
        api.get<{ meetingNotes: LibraryMeetingNote[] }>(`/api/workspaces/${props.workspaceId}/ai/meeting-notes`),
        api.get<{ skills: Array<{ id: string }> }>(`/api/workspaces/${props.workspaceId}/ai/skills`),
        api.get<{ routines: LibraryRoutine[] }>(`/api/workspaces/${props.workspaceId}/routines`),
      ]);
      setPages(pagesResponse.pages.filter((page) => !page.inTrash));
      setMeetingNotes(notesResponse.meetingNotes);
      setSkillCount(skillsResponse.skills.length);
      setRoutines(routinesResponse.routines);
      setRecentAt(
        new Map(
          recentResponse.recent
            .filter((item) => typeof item.accessedAt === "string")
            .map((item) => [item.id, item.accessedAt!]),
        ),
      );
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setSelected((current) => {
      const available = new Set(pages.map((page) => page.id));
      const next = new Set([...current].filter((id) => available.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [pages]);

  const activePages = useMemo(() => pages.filter((page) => !page.isArchived), [pages]);
  const archivedPages = useMemo(() => pages.filter((page) => page.isArchived), [pages]);
  const tabPages = useMemo(() => {
    if (tab === "meetings" || tab === "skills" || tab === "routines") return [];
    if (tab === "archived") return archivedPages;
    if (tab === "recents") return activePages.filter((page) => recentAt.has(page.id));
    if (tab === "favorites") return activePages.filter((page) => page.isFavorite);
    if (tab === "teamspaces") return activePages.filter((page) => Boolean(page.teamspaceId));
    if (tab === "shared")
      return activePages.filter((page) => page.generalAccess === "workspace" || page.generalAccess === "public");
    if (tab === "private") return activePages.filter((page) => !page.generalAccess || page.generalAccess === "private");
    return activePages;
  }, [activePages, archivedPages, recentAt, tab]);

  const visiblePages = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = term
      ? tabPages.filter((page) => (page.title || "Untitled").toLowerCase().includes(term))
      : tabPages;
    const effectiveSort: LibrarySort = tab === "recents" && sort === "updated" ? "viewed" : sort;
    return [...filtered].sort((left, right) => {
      if (effectiveSort === "viewed") {
        return (recentAt.get(right.id) ?? "").localeCompare(recentAt.get(left.id) ?? "");
      }
      if (effectiveSort === "created") {
        return (right.createdAt ?? "").localeCompare(left.createdAt ?? "");
      }
      if (effectiveSort === "title") {
        return (left.title || "Untitled").localeCompare(right.title || "Untitled", "en-US", { sensitivity: "base" });
      }
      return (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
    });
  }, [recentAt, search, sort, tab, tabPages]);

  const visibleMeetingNotes = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = term
      ? meetingNotes.filter((note) => `${note.title} ${note.summary}`.toLowerCase().includes(term))
      : meetingNotes;
    return [...filtered].sort((left, right) => (right.createdAt ?? "").localeCompare(left.createdAt ?? ""));
  }, [meetingNotes, search]);

  const visibleRoutines = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return routines;
    return routines.filter((routine) =>
      `${routine.name} ${routine.instructions} ${routine.agentName ?? "Personal AI"}`.toLowerCase().includes(term),
    );
  }, [routines, search]);

  const selectedIds = useMemo(() => [...selected], [selected]);
  const selectedOnTab = useMemo(() => visiblePages.filter((page) => selected.has(page.id)), [selected, visiblePages]);
  const allVisibleSelected = visiblePages.length > 0 && selectedOnTab.length === visiblePages.length;

  function switchTab(next: LibraryTab) {
    setTab(next);
    setSelected(new Set());
  }

  function toggleSelected(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAllVisible() {
    setSelected((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        for (const page of visiblePages) next.delete(page.id);
      } else {
        for (const page of visiblePages) next.add(page.id);
      }
      return next;
    });
  }

  async function toggleFavorite(page: PageSummary) {
    try {
      if (page.isFavorite) await api.delete(`/api/pages/${page.id}/favorite`);
      else await api.post(`/api/pages/${page.id}/favorite`, {});
      await load();
      props.onChanged();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function bulkFavorite(remove: boolean) {
    if (selectedIds.length === 0 || busy) return;
    setBusy(true);
    try {
      const outcomes = await Promise.allSettled(
        selectedIds.map((id) =>
          remove ? api.delete(`/api/pages/${id}/favorite`) : api.post(`/api/pages/${id}/favorite`, {}),
        ),
      );
      const succeeded = outcomes.filter((outcome) => outcome.status === "fulfilled").length;
      const failed = outcomes.length - succeeded;
      setSelected(new Set());
      await load();
      props.onChanged();
      const verb = remove ? "removed from favorites" : "added to favorites";
      if (failed > 0) notify(`${succeeded} page(s) ${verb}. ${failed} could not be updated.`, "error");
      else notify(`${succeeded} page(s) ${verb}.`);
    } finally {
      setBusy(false);
    }
  }

  async function bulkTrash() {
    if (selectedIds.length === 0 || busy) return;
    const approved = await confirm({
      title: "Move pages to trash",
      message: `Move ${selectedIds.length} selected page(s) to trash? You can restore them from Trash.`,
      confirmLabel: "Move to trash",
      danger: true,
    });
    if (!approved) return;
    setBusy(true);
    try {
      let moved = 0;
      let failed = 0;
      for (const id of selectedIds) {
        try {
          await api.delete(`/api/pages/${id}`);
          moved += 1;
        } catch {
          failed += 1;
        }
      }
      setSelected(new Set());
      await load();
      props.onChanged();
      if (failed > 0) notify(`Moved ${moved} page(s) to trash. ${failed} could not be moved.`, "error");
      else notify(`Moved ${moved} page(s) to trash.`);
      if (moved > 0) window.setTimeout(() => notify(`${moved} page(s) can be restored from Trash.`), 2200);
    } finally {
      setBusy(false);
    }
  }

  async function unarchivePage(page: PageSummary) {
    try {
      await api.post(`/api/pages/${page.id}/unarchive`, {});
      await load();
      props.onChanged();
      notify("Page unarchived.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  const currentTabLabel = LIBRARY_TABS.find((item) => item.id === tab)?.label ?? "All";
  const sortValue: LibrarySort = tab === "recents" && sort === "updated" ? "viewed" : sort;
  const tabCounts: Record<LibraryTab, number> = {
    all: activePages.length,
    recents: activePages.filter((page) => recentAt.has(page.id)).length,
    favorites: activePages.filter((page) => page.isFavorite).length,
    teamspaces: activePages.filter((page) => Boolean(page.teamspaceId)).length,
    shared: activePages.filter((page) => page.generalAccess === "workspace" || page.generalAccess === "public").length,
    private: activePages.filter((page) => !page.generalAccess || page.generalAccess === "private").length,
    archived: archivedPages.length,
    meetings: meetingNotes.length,
    skills: skillCount,
    routines: routines.length,
  };

  return (
    <div className="page-container library-page">
      <div className="page-header">
        <div>
          <h1>Library</h1>
          <p className="page-subtitle">Find, organize and manage pages across your workspace.</p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Link className="btn btn-sm" to="/app/tasks">
            <Icon name="todo-list" size={14} /> My tasks
          </Link>
          <Link className="btn btn-sm" to="/app/sprints">
            <Icon name="refresh" size={14} /> Sprints
          </Link>
          <Link className="btn btn-sm" to="/app/routines">
            <Icon name="clock" size={14} /> Agent routines
          </Link>
          <Link className="btn btn-sm" to="/app/skills">
            <Icon name="sparkles" size={14} /> Skills
          </Link>
          <span className="badge badge-muted">{activePages.length} page(s)</span>
        </div>
      </div>
      <div className="tabs" role="tablist" aria-label="Library sections">
        {LIBRARY_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`tab${tab === item.id ? " active" : ""}`}
            onClick={() => switchTab(item.id)}
          >
            <Icon name={item.icon} size={14} /> {item.label}{" "}
            <span className="library-tab-count">{tabCounts[item.id]}</span>
          </button>
        ))}
      </div>
      {tab === "skills" ? (
        <SkillsManager workspaceId={props.workspaceId} onCountChange={setSkillCount} />
      ) : tab === "meetings" ? (
        <>
          <div className="row-between library-toolbar">
            <div className="row" style={{ gap: 8, flexWrap: "wrap", flex: 1 }}>
              <input
                className="input library-search"
                placeholder="Search meeting notes"
                aria-label="Search meeting notes"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <Link className="btn btn-primary btn-sm" to="/app/ai?tab=meetings">
              <Icon name="plus" size={14} /> New meeting note
            </Link>
          </div>
          {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
          {loading && meetingNotes.length === 0 ? <LoadingBlock /> : null}
          {!loading && !error && visibleMeetingNotes.length === 0 ? (
            <EmptyState
              title={search.trim() ? "No meeting notes match your search" : "No meeting notes yet"}
              hint={
                search.trim()
                  ? "Try another title or clear the search."
                  : "Notes you create in Meeting Notes will appear here. Paste a transcript or upload audio to get started."
              }
              action={
                <Link className="btn btn-primary" to="/app/ai?tab=meetings">
                  <Icon name="plus" size={14} /> New meeting note
                </Link>
              }
            />
          ) : null}
          {visibleMeetingNotes.length > 0 ? (
            <div className="panel library-list library-meetings-list" role="list" aria-label="Meeting notes">
              {visibleMeetingNotes.map((note) => (
                <div key={note.id} className="item-row library-meeting-row" role="listitem">
                  <span className="library-meeting-icon" aria-hidden="true">
                    <Icon name="video" size={16} />
                  </span>
                  <div className="library-row-main">
                    <strong>{note.title}</strong>
                    <div className="small library-row-meta">
                      <span>{formatDate(note.createdAt)}</span>
                      <span
                        className={`badge ${note.status === "done" || note.status === "ready" ? "badge-success" : "badge-muted"}`}
                      >
                        {note.status}
                      </span>
                    </div>
                    <p className="small muted library-meeting-summary">{note.summary.slice(0, 240)}</p>
                  </div>
                  {note.pageId ? (
                    <Link className="btn btn-sm" to={`/app/page/${note.pageId}`}>
                      Open note
                    </Link>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : tab === "routines" ? (
        <>
          <div className="row-between library-toolbar">
            <div className="row" style={{ gap: 8, flexWrap: "wrap", flex: 1 }}>
              <input
                className="input library-search"
                placeholder="Search routines"
                aria-label="Search routines"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <Link className="btn btn-sm" to="/app/routines">
              <Icon name="clock" size={14} /> Open Agent routines
            </Link>
          </div>
          {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
          {loading && routines.length === 0 ? <LoadingBlock /> : null}
          {!loading && !error && visibleRoutines.length === 0 ? (
            <EmptyState
              title={search.trim() ? "No routines match your search" : "No routines yet"}
              hint={
                search.trim()
                  ? "Try another name or clear the search."
                  : "Create a scheduled routine to run reusable instructions with your Personal AI or an agent."
              }
              action={
                <Link className="btn btn-primary" to="/app/routines">
                  <Icon name="clock" size={14} /> Open Agent routines
                </Link>
              }
            />
          ) : null}
          {visibleRoutines.length > 0 ? (
            <div className="panel library-list library-routines-list" role="list" aria-label="Routines">
              {visibleRoutines.map((routine) => (
                <div key={routine.id} className="item-row library-routine-row" role="listitem">
                  <span className="library-meeting-icon" aria-hidden="true">
                    <Icon name="clock" size={16} />
                  </span>
                  <div className="library-row-main">
                    <Link className="library-row-link" to="/app/routines">
                      {routine.name}
                    </Link>
                    <div className="small library-row-meta">
                      <span>{routine.agentName ? `Agent: ${routine.agentName}` : "Personal AI"}</span>
                      <span>· {routineScheduleLabel(routine.schedule)}</span>
                      {routine.enabled && routine.nextRunAt ? (
                        <span>· Next run {formatDate(routine.nextRunAt)}</span>
                      ) : null}
                    </div>
                    <p className="small muted library-routine-instructions">{routine.instructions}</p>
                  </div>
                  <span className={`badge ${routine.enabled ? "badge-success" : "badge-muted"}`}>
                    {routine.enabled ? "Active" : "Paused"}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="row-between library-toolbar">
            <div className="row" style={{ gap: 8, flexWrap: "wrap", flex: 1 }}>
              <input
                className="input library-search"
                placeholder="Search pages"
                aria-label="Search library"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <div style={{ width: 190 }}>
                <SelectMenu
                  value={sortValue}
                  ariaLabel="Sort library"
                  options={[
                    ...(tab === "recents"
                      ? [{ value: "viewed", label: "Recently viewed", icon: "clock" as const }]
                      : []),
                    { value: "updated", label: "Last edited", icon: "history" },
                    { value: "created", label: "Recently created", icon: "plus" },
                    { value: "title", label: "Title A-Z", icon: "type" },
                  ]}
                  onChange={(value) => setSort(value as LibrarySort)}
                />
              </div>
            </div>
            <label className="checkbox-row library-select-all">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                disabled={visiblePages.length === 0}
                onChange={toggleSelectAllVisible}
              />
              Select all visible pages
            </label>
          </div>

          {selectedIds.length > 0 ? (
            <div className="library-bulk-bar" role="region" aria-label="Bulk actions">
              <strong>{selectedIds.length} selected</strong>
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void bulkFavorite(false)}>
                  <Icon name="star" size={13} /> Add to favorites
                </button>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void bulkFavorite(true)}>
                  <Icon name="star-filled" size={13} /> Remove from favorites
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={busy}
                  onClick={() => void bulkTrash()}
                >
                  <Icon name="trash" size={13} /> Move to trash
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={busy}
                  onClick={() => setSelected(new Set())}
                >
                  Clear selection
                </button>
              </div>
            </div>
          ) : null}

          {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
          {loading && pages.length === 0 ? <LoadingBlock /> : null}
          {!loading && !error && visiblePages.length === 0 ? (
            <EmptyState
              title={search.trim() ? "No pages match your search" : `No pages in ${currentTabLabel}`}
              hint={
                search.trim()
                  ? "Try another title or clear the search."
                  : tab === "recents"
                    ? "Pages you open will appear here for quick access."
                    : tab === "favorites"
                      ? "Star pages to keep them close in Favorites."
                      : tab === "teamspaces"
                        ? "Pages inside teamspaces will appear here."
                        : tab === "shared"
                          ? "Pages shared with the workspace or public will appear here."
                          : tab === "archived"
                            ? "Archived pages will appear here. You can unarchive them at any time."
                            : "Create a page from the sidebar to see it here."
              }
            />
          ) : null}
          {pages.length > 0 ? (
            <div className="panel library-list" role="list" aria-label="Library pages">
              {visiblePages.map((page) => {
                const title = page.title || "Untitled";
                const isSelected = selected.has(page.id);
                const accessedAt = recentAt.get(page.id);
                const isDatabase = pageIsDatabase(page);
                return (
                  <div key={page.id} className={`item-row library-row${isSelected ? " selected" : ""}`} role="listitem">
                    <input
                      type="checkbox"
                      className="library-row-check"
                      aria-label={`Select ${title}`}
                      checked={isSelected}
                      onChange={() => toggleSelected(page.id)}
                    />
                    <PageIcon icon={page.icon ?? (isDatabase ? "database" : "file-text")} size={18} />
                    <div className="library-row-main">
                      <Link className="library-row-link" to={pageHref(page)}>
                        {title}
                      </Link>
                      <div className="small library-row-meta">
                        <span>{isDatabase ? "Database" : "Page"}</span>
                        <span>· Edited {formatDate(page.updatedAt)}</span>
                        {accessedAt ? <span>· Viewed {formatDate(accessedAt)}</span> : null}
                      </div>
                    </div>
                    <div className="row library-row-badges" style={{ gap: 6, flexWrap: "wrap" }}>
                      {page.isArchived ? (
                        <span className="badge badge-warning">
                          <Icon name="archive" size={12} /> Archived
                        </span>
                      ) : null}
                      {page.teamspaceId ? <span className="badge badge-muted">Teamspace</span> : null}
                      <span className="badge badge-muted">{accessBadge(page)}</span>
                    </div>
                    {page.isArchived ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Unarchive ${title}`}
                        onClick={() => void unarchivePage(page)}
                      >
                        Unarchive
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="icon-btn library-favorite-btn"
                      aria-pressed={Boolean(page.isFavorite)}
                      aria-label={page.isFavorite ? `Remove ${title} from favorites` : `Add ${title} to favorites`}
                      title={page.isFavorite ? "Remove from favorites" : "Add to favorites"}
                      onClick={() => void toggleFavorite(page)}
                    >
                      <Icon name={page.isFavorite ? "star-filled" : "star"} size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
          {selectedOnTab.length > 0 ? (
            <p className="small muted library-selection-note">
              {selectedOnTab.length} of {visiblePages.length} visible page(s) selected. Bulk actions apply to all
              selected pages.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
