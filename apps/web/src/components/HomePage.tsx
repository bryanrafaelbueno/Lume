import { type RoutineSchedule, routineScheduleLabel } from "@lume/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link, navigate } from "../navigation";
import type { PageSummary } from "../types";
import { Icon, PageIcon } from "./Icon";
import { EmptyState, ErrorBanner, errorMessage, LoadingBlock, useToast } from "./ui";

interface HomeTask {
  id: string;
  recordId: string;
  databaseId: string;
  databaseName: string;
  title: string;
  done: boolean;
  dueDate: string | null;
  status: unknown;
}

interface CalendarEntry {
  id: string;
  kind: "event" | "db";
  title: string;
  startAt: string;
  endAt: string;
  pageId?: string | null;
  databaseId?: string;
  recordId?: string;
  location?: string | null;
}

interface HomeNote {
  id: string;
  title: string;
  pageId: string | null;
  status: string;
  summary: string;
  createdAt: string;
}

interface HomeRoutine {
  id: string;
  name: string;
  schedule: RoutineSchedule;
  enabled: boolean;
  nextRunAt: string | null;
}

interface HomePageSummary extends PageSummary {
  accessedAt?: string;
}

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

function timeLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function HomePage(props: { workspaceId: string; userId: string; userName: string }) {
  const { notify } = useToast();
  const [tasks, setTasks] = useState<HomeTask[]>([]);
  const [events, setEvents] = useState<CalendarEntry[]>([]);
  const [recent, setRecent] = useState<HomePageSummary[]>([]);
  const [notes, setNotes] = useState<HomeNote[]>([]);
  const [routines, setRoutines] = useState<HomeRoutine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creatingPage, setCreatingPage] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const from = new Date().toISOString();
      const to = new Date(Date.now() + 14 * 86_400_000).toISOString();
      const [tasksResponse, calendarResponse, recentResponse, notesResponse, routinesResponse] = await Promise.all([
        api.get<{ tasks: HomeTask[] }>(`/api/workspaces/${props.workspaceId}/my-tasks`),
        api.get<{ events: CalendarEntry[]; items: CalendarEntry[] }>(
          `/api/workspaces/${props.workspaceId}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        ),
        api.get<{ recent: HomePageSummary[] }>(`/api/workspaces/${props.workspaceId}/recent`),
        api.get<{ meetingNotes: HomeNote[] }>(`/api/workspaces/${props.workspaceId}/ai/meeting-notes`),
        api.get<{ routines: HomeRoutine[] }>(`/api/workspaces/${props.workspaceId}/routines`),
      ]);
      setTasks(tasksResponse.tasks.filter((task) => !task.done));
      const calendarEntries: CalendarEntry[] = [
        ...calendarResponse.events.map((event) => ({
          id: `event:${event.id}`,
          kind: "event" as const,
          title: event.title,
          startAt: event.startAt,
          endAt: event.endAt,
          pageId: event.pageId ?? null,
          location: event.location ?? null,
        })),
        ...calendarResponse.items.map((item) => ({
          id: `db:${item.id}`,
          kind: "db" as const,
          title: item.title,
          startAt: item.startAt,
          endAt: item.endAt,
          pageId: item.pageId ?? null,
          databaseId: item.databaseId,
          recordId: item.recordId,
        })),
      ]
        .filter((entry) => Date.parse(entry.startAt) >= Date.now() - 60_000)
        .sort((left, right) => left.startAt.localeCompare(right.startAt));
      setEvents(calendarEntries.slice(0, 6));
      setRecent(recentResponse.recent.slice(0, 6));
      setNotes(notesResponse.meetingNotes.slice(0, 4));
      setRoutines(routinesResponse.routines.slice(0, 4));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
  }, []);
  const firstName = props.userName.trim().split(/\s+/)[0] || props.userName;

  async function createPage() {
    if (creatingPage) return;
    setCreatingPage(true);
    try {
      const created = await api.post<{ page: PageSummary }>(`/api/workspaces/${props.workspaceId}/pages`, {
        title: "",
      });
      navigate(`/app/page/${created.page.id}`);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setCreatingPage(false);
    }
  }

  if (loading) return <LoadingBlock />;

  return (
    <div className="page-container home-page">
      <div className="page-header">
        <div>
          <h1>
            {greeting}, {firstName}
          </h1>
          <p className="page-subtitle">Here is what needs your attention today.</p>
        </div>
        <div className="row home-quick-actions" style={{ gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary" disabled={creatingPage} onClick={() => void createPage()}>
            <Icon name="plus" size={14} /> New page
          </button>
          <Link className="btn" to="/app/search">
            <Icon name="search" size={14} /> Search <kbd>Ctrl+K</kbd>
          </Link>
          <Link className="btn" to="/app/ai">
            <Icon name="sparkles" size={14} /> Ask Lume AI
          </Link>
        </div>
      </div>
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      <nav className="home-shortcuts" aria-label="Quick links">
        <Link to="/app/tasks" className="home-shortcut">
          <Icon name="todo-list" size={15} /> My tasks
        </Link>
        <Link to="/app/meetings" className="home-shortcut">
          <Icon name="video" size={15} /> Meetings
        </Link>
        <Link to="/app/calendar" className="home-shortcut">
          <Icon name="calendar" size={15} /> Calendar
        </Link>
        <Link to="/app/routines" className="home-shortcut">
          <Icon name="clock" size={15} /> Agent routines
        </Link>
        <Link to="/app/library" className="home-shortcut">
          <Icon name="library" size={15} /> Library
        </Link>
        <Link to="/app/sprints" className="home-shortcut">
          <Icon name="refresh" size={15} /> Sprints
        </Link>
      </nav>
      <div className="home-grid">
        <section className="card home-widget" aria-label="My tasks">
          <div className="home-widget-header">
            <h2>
              <Icon name="todo-list" size={17} /> My tasks
            </h2>
            <Link to="/app/tasks" className="small">
              Open My tasks
            </Link>
          </div>
          {tasks.length === 0 ? (
            <p className="small muted">No open tasks assigned to you.</p>
          ) : (
            <div className="home-widget-list">
              {tasks.slice(0, 5).map((task) => (
                <Link
                  key={task.id}
                  className="home-widget-row"
                  to={`/app/db/${task.databaseId}?record=${encodeURIComponent(task.recordId)}`}
                >
                  <span className="home-widget-row-main">
                    <strong>{task.title}</strong>
                    <span className="small">{task.databaseName}</span>
                  </span>
                  {task.dueDate ? <span className="badge badge-muted">Due {task.dueDate}</span> : null}
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="card home-widget" aria-label="Upcoming events">
          <div className="home-widget-header">
            <h2>
              <Icon name="calendar" size={17} /> Upcoming events
            </h2>
            <Link to="/app/calendar" className="small">
              Open Calendar
            </Link>
          </div>
          {events.length === 0 ? (
            <p className="small muted">No upcoming events in the next 14 days.</p>
          ) : (
            <div className="home-widget-list">
              {events.map((entry) => {
                const target =
                  entry.kind === "db" && entry.databaseId
                    ? `/app/db/${entry.databaseId}?record=${encodeURIComponent(entry.recordId ?? "")}`
                    : entry.pageId
                      ? `/app/page/${entry.pageId}`
                      : "/app/calendar";
                return (
                  <Link key={entry.id} className="home-widget-row" to={target}>
                    <span className="home-widget-row-main">
                      <strong>{entry.title}</strong>
                      <span className="small">
                        {formatDate(entry.startAt)} · {timeLabel(entry.startAt)}
                        {entry.location ? ` · ${entry.location}` : ""}
                      </span>
                    </span>
                    <span className={`badge ${entry.kind === "db" ? "badge-success" : "badge-muted"}`}>
                      {entry.kind === "db" ? "Database" : "Event"}
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        <section className="card home-widget" aria-label="Recent pages">
          <div className="home-widget-header">
            <h2>
              <Icon name="history" size={17} /> Recent pages
            </h2>
            <Link to="/app/library" className="small">
              Open Library
            </Link>
          </div>
          {recent.length === 0 ? (
            <p className="small muted">Pages you open will appear here.</p>
          ) : (
            <div className="home-widget-list">
              {recent.map((page) => (
                <Link key={page.id} className="home-widget-row" to={pageHref(page)}>
                  <span className="home-widget-row-main">
                    <strong>
                      <PageIcon icon={page.icon ?? "file-text"} size={15} /> {page.title || "Untitled"}
                    </strong>
                    <span className="small">Viewed {formatDate(page.accessedAt)}</span>
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="card home-widget" aria-label="Meeting notes">
          <div className="home-widget-header">
            <h2>
              <Icon name="video" size={17} /> Meeting notes
            </h2>
            <Link to="/app/meetings" className="small">
              Open Meetings
            </Link>
          </div>
          {notes.length === 0 ? (
            <p className="small muted">
              No meeting notes yet.{" "}
              <Link to="/app/ai?tab=meetings" className="small">
                New meeting note
              </Link>
            </p>
          ) : (
            <div className="home-widget-list">
              {notes.map((note) => (
                <Link
                  key={note.id}
                  className="home-widget-row"
                  to={note.pageId ? `/app/page/${note.pageId}` : "/app/ai?tab=meetings"}
                >
                  <span className="home-widget-row-main">
                    <strong>{note.title}</strong>
                    <span className="small">{formatDate(note.createdAt)}</span>
                  </span>
                  <span
                    className={`badge ${note.status === "done" || note.status === "ready" ? "badge-success" : "badge-muted"}`}
                  >
                    {note.status}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="card home-widget" aria-label="Agent routines">
          <div className="home-widget-header">
            <h2>
              <Icon name="clock" size={17} /> Agent routines
            </h2>
            <Link to="/app/routines" className="small">
              Open routines
            </Link>
          </div>
          {routines.length === 0 ? (
            <p className="small muted">
              No routines yet.{" "}
              <Link to="/app/routines" className="small">
                Create a routine
              </Link>
            </p>
          ) : (
            <div className="home-widget-list">
              {routines.map((routine) => (
                <Link key={routine.id} className="home-widget-row" to="/app/routines">
                  <span className="home-widget-row-main">
                    <strong>{routine.name}</strong>
                    <span className="small">{routineScheduleLabel(routine.schedule)}</span>
                  </span>
                  <span className={`badge ${routine.enabled ? "badge-success" : "badge-muted"}`}>
                    {routine.enabled ? "Active" : "Paused"}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
      {tasks.length === 0 &&
      events.length === 0 &&
      recent.length === 0 &&
      notes.length === 0 &&
      routines.length === 0 ? (
        <EmptyState
          title="Your Home is ready"
          hint="Create a page, connect a calendar, or enable tasks and routines to see activity here."
          action={
            <button type="button" className="btn btn-primary" onClick={() => void createPage()}>
              <Icon name="plus" size={14} /> New page
            </button>
          }
        />
      ) : null}
    </div>
  );
}
