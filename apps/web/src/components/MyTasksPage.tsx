import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import { Icon, PageIcon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { StatusPillSelect } from "./StatusPillSelect";
import { EmptyState, ErrorBanner, errorMessage, LoadingBlock, useToast } from "./ui";

interface Task {
  id: string;
  recordId: string;
  databaseId: string;
  databaseName: string;
  dataSourceId: string;
  pageId: string | null;
  pageIcon: string | null;
  title: string;
  status: unknown;
  due: unknown;
  dueDate: string | null;
  done: boolean;
  updatedAt: string;
  createdAt: string;
}

interface TaskDatabaseInfo {
  id: string;
  name: string;
  statusProperty: { name: string; options: unknown } | null;
  dueProperty: string | null;
}

type TaskFilter = "all" | "open" | "done";
type TaskSort = "due" | "updated" | "title";

function statusText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.value === "string") return record.value;
    if (typeof record.name === "string") return record.name;
  }
  return String(value);
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function dueLabel(dueDate: string): string {
  const parsed = new Date(`${dueDate}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return dueDate;
  return formatDate(parsed, "en-US", { dateStyle: "medium" });
}

export function MyTasksPage(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [databases, setDatabases] = useState<TaskDatabaseInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TaskFilter>("all");
  const [search, setSearch] = useState("");
  const [databaseFilter, setDatabaseFilter] = useState("");
  const [sort, setSort] = useState<TaskSort>("due");
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await api.get<{ tasks: Task[]; databases: TaskDatabaseInfo[] }>(
        `/api/workspaces/${props.workspaceId}/my-tasks`,
      );
      setTasks(response.tasks);
      setDatabases(response.databases);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const databaseById = useMemo(() => new Map(databases.map((database) => [database.id, database])), [databases]);
  const today = todayIso();
  const openCount = tasks.filter((task) => !task.done).length;
  const doneCount = tasks.filter((task) => task.done).length;
  const overdueCount = tasks.filter((task) => !task.done && task.dueDate && task.dueDate < today).length;
  const dueTodayCount = tasks.filter((task) => !task.done && task.dueDate === today).length;

  const visibleTasks = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = tasks.filter((task) => {
      if (tab === "open" && task.done) return false;
      if (tab === "done" && !task.done) return false;
      if (databaseFilter && task.databaseId !== databaseFilter) return false;
      if (term && !`${task.title} ${task.databaseName}`.toLowerCase().includes(term)) return false;
      return true;
    });
    return [...filtered].sort((left, right) => {
      if (sort === "title") return left.title.localeCompare(right.title, "en-US", { sensitivity: "base" });
      if (sort === "updated") return (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
      if (left.dueDate && right.dueDate && left.dueDate !== right.dueDate)
        return left.dueDate.localeCompare(right.dueDate);
      if (left.dueDate && !right.dueDate) return -1;
      if (!left.dueDate && right.dueDate) return 1;
      return (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
    });
  }, [databaseFilter, search, sort, tab, tasks]);

  const hasFilters = Boolean(search.trim() || databaseFilter || tab !== "all" || sort !== "due");

  async function updateStatus(task: Task, propertyName: string, nextValue: string | null) {
    if (updatingId) return;
    setUpdatingId(task.id);
    try {
      await api.patch(`/api/records/${task.recordId}`, { properties: { [propertyName]: nextValue } });
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="page-container my-tasks-page">
      <div className="page-header">
        <div>
          <h1>My tasks</h1>
          <p className="page-subtitle">Tasks assigned to you across task databases in this workspace.</p>
        </div>
        <Link className="btn btn-sm" to="/app/library">
          <Icon name="library" size={14} /> Library
        </Link>
      </div>
      <div className="task-summary-grid" aria-label="Task summary">
        <div className="panel task-summary-card">
          <span className="small">Open tasks</span>
          <strong>{openCount}</strong>
        </div>
        <div className="panel task-summary-card">
          <span className="small">Completed</span>
          <strong>{doneCount}</strong>
        </div>
        <div className="panel task-summary-card">
          <span className="small">Overdue</span>
          <strong>{overdueCount}</strong>
        </div>
        <div className="panel task-summary-card">
          <span className="small">Due today</span>
          <strong>{dueTodayCount}</strong>
        </div>
      </div>
      <div className="panel my-tasks-toolbar">
        <div className="tabs" role="tablist" aria-label="Task filters">
          {(
            [
              ["all", `All (${tasks.length})`, "list"],
              ["open", `Open (${openCount})`, "circle-dot"],
              ["done", `Completed (${doneCount})`, "check-circle"],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`tab${tab === id ? " active" : ""}`}
              onClick={() => setTab(id)}
            >
              <Icon name={icon} size={14} /> {label}
            </button>
          ))}
        </div>
        <div className="row my-tasks-filters" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            className="input task-search-input"
            placeholder="Search tasks"
            aria-label="Search my tasks"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <div style={{ width: 190 }}>
            <SelectMenu
              value={databaseFilter}
              ariaLabel="Filter tasks by database"
              options={[
                { value: "", label: "All databases", icon: "database" },
                ...databases.map((database) => ({
                  value: database.id,
                  label: database.name,
                  icon: "database" as const,
                })),
              ]}
              onChange={setDatabaseFilter}
            />
          </div>
          <div style={{ width: 170 }}>
            <SelectMenu
              value={sort}
              ariaLabel="Sort tasks"
              options={[
                { value: "due", label: "Due date", icon: "calendar" },
                { value: "updated", label: "Last edited", icon: "history" },
                { value: "title", label: "Title A-Z", icon: "type" },
              ]}
              onChange={(value) => setSort(value as TaskSort)}
            />
          </div>
          {hasFilters ? (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setSearch("");
                setDatabaseFilter("");
                setTab("all");
                setSort("due");
              }}
            >
              Clear filters
            </button>
          ) : null}
        </div>
      </div>
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && tasks.length === 0 ? <LoadingBlock /> : null}
      {!loading && !error && tasks.length === 0 ? (
        <EmptyState
          title="No tasks assigned to you"
          hint="Open a database, choose Task database, map Status, Assignee and Due properties, then add yourself in the Assignee property. Tasks assigned to you appear here."
          action={
            <Link className="btn btn-primary" to="/app/library">
              <Icon name="library" size={14} /> Open Library
            </Link>
          }
        />
      ) : null}
      {!loading && tasks.length > 0 && visibleTasks.length === 0 ? (
        <EmptyState
          title="No tasks match these filters"
          hint="Try another filter, database or search term."
          action={
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setSearch("");
                setDatabaseFilter("");
                setTab("all");
                setSort("due");
              }}
            >
              Clear filters
            </button>
          }
        />
      ) : null}
      {visibleTasks.length > 0 ? (
        <div className="stack task-list" role="list" aria-label="My tasks">
          {visibleTasks.map((task) => {
            const database = databaseById.get(task.databaseId);
            const overdue = Boolean(!task.done && task.dueDate && task.dueDate < today);
            const dueToday = Boolean(!task.done && task.dueDate === today);
            const statusValue = statusText(task.status);
            return (
              <article key={task.id} className={`card task-row${task.done ? " task-done" : ""}`} role="listitem">
                <div className="task-status-control">
                  {database?.statusProperty ? (
                    <StatusPillSelect
                      value={statusValue}
                      options={database.statusProperty.options}
                      onChange={(next) => void updateStatus(task, database.statusProperty!.name, next)}
                      ariaLabel={`Status for ${task.title}`}
                      disabled={updatingId === task.id}
                    />
                  ) : (
                    <span className="badge badge-muted">No status</span>
                  )}
                </div>
                <div className="task-row-main">
                  <div className="row" style={{ gap: 8 }}>
                    <PageIcon icon={task.pageIcon ?? "todo-list"} size={16} />
                    <Link
                      className="task-title"
                      to={`/app/db/${task.databaseId}?record=${encodeURIComponent(task.recordId)}`}
                    >
                      {task.title}
                    </Link>
                  </div>
                  <div className="small task-meta">
                    {task.databaseName} · Edited {formatDate(task.updatedAt)}
                  </div>
                </div>
                <div className="task-due">
                  {task.dueDate ? (
                    <span className={`badge ${overdue ? "badge-danger" : dueToday ? "badge-warning" : "badge-muted"}`}>
                      <Icon name="calendar" size={12} /> {overdue ? "Overdue · " : dueToday ? "Due today · " : "Due "}
                      {dueLabel(task.dueDate)}
                    </span>
                  ) : (
                    <span className="small muted">No due date</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
