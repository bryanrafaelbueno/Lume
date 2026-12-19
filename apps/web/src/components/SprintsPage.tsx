import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link, useLocation } from "../navigation";
import { Icon, PageIcon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { optionColor, StatusPill } from "./StatusPillSelect";
import { EmptyState, ErrorBanner, errorMessage, LoadingBlock, useConfirm, useToast } from "./ui";

interface SprintSummary {
  recordId: string;
  name: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
}

interface SprintTask {
  id: string;
  recordId: string;
  title: string;
  status: unknown;
  dueDate: string | null;
  due: unknown;
  done: boolean;
  sprintIds: string[];
  pageId: string | null;
  pageIcon: string | null;
  updatedAt: string;
  createdAt: string;
}

interface SprintBoard {
  enabled: boolean;
  database: { id: string; name: string };
  config: {
    durationWeeks: number;
    startWeekday: number;
    incompleteAction: string;
    relationProperty: string;
  } | null;
  relationProperty: string | null;
  statusOptions: unknown;
  sprints: SprintSummary[];
  currentSprint: SprintSummary | null;
  nextSprint: SprintSummary | null;
  tasks: SprintTask[];
}

interface SprintBoardSummary {
  databaseId: string;
  name: string;
  durationWeeks: number;
  startWeekday: number;
  incompleteAction: string;
  currentSprint: SprintSummary | null;
  nextSprint: SprintSummary | null;
  counts: { total: number; current: number; next: number; backlog: number; completed: number };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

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

function formatSprintDate(value: string | null): string {
  if (!value) return "No date";
  const parsed = new Date(`${value.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return formatDate(parsed, "en-US", { dateStyle: "medium" });
}

function sprintRangeLabel(sprint: SprintSummary | null): string {
  if (!sprint) return "No sprint";
  if (sprint.startDate && sprint.endDate)
    return `${formatSprintDate(sprint.startDate)} - ${formatSprintDate(sprint.endDate)}`;
  if (sprint.startDate) return `Starts ${formatSprintDate(sprint.startDate)}`;
  return sprint.status || "Scheduled";
}

function incompleteActionLabel(value: string): string {
  if (value === "backlog") return "Move to backlog";
  if (value === "keep") return "Keep in sprint";
  return "Move to next sprint";
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function SprintsPage(props: { workspaceId: string }) {
  const location = useLocation();
  const databaseId = new URLSearchParams(location.search).get("databaseId") ?? "";
  const { notify } = useToast();
  const confirm = useConfirm();
  const [boards, setBoards] = useState<SprintBoardSummary[]>([]);
  const [board, setBoard] = useState<SprintBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      if (databaseId) {
        setBoard(await api.get<SprintBoard>(`/api/databases/${databaseId}/sprints`));
        setBoards([]);
      } else {
        const response = await api.get<{ boards: SprintBoardSummary[] }>(
          `/api/workspaces/${props.workspaceId}/sprints`,
        );
        setBoards(response.boards);
        setBoard(null);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [databaseId, props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const today = todayIso();
  const columns = useMemo(() => {
    if (!board) return [];
    const currentId = board.currentSprint?.recordId ?? null;
    const nextId = board.nextSprint?.recordId ?? null;
    const sortTasks = (tasks: SprintTask[]) =>
      [...tasks].sort((left, right) => {
        if (left.done !== right.done) return left.done ? 1 : -1;
        if (left.dueDate && right.dueDate && left.dueDate !== right.dueDate)
          return left.dueDate.localeCompare(right.dueDate);
        if (left.dueDate && !right.dueDate) return -1;
        if (!left.dueDate && right.dueDate) return 1;
        return right.updatedAt.localeCompare(left.updatedAt);
      });
    return [
      {
        id: "current",
        title: board.currentSprint ? `${board.currentSprint.name} · Current` : "Current sprint",
        subtitle: sprintRangeLabel(board.currentSprint),
        tasks: sortTasks(board.tasks.filter((task) => currentId && task.sprintIds.includes(currentId))),
      },
      {
        id: "next",
        title: board.nextSprint ? `${board.nextSprint.name} · Next` : "Next sprint",
        subtitle: sprintRangeLabel(board.nextSprint),
        tasks: sortTasks(board.tasks.filter((task) => nextId && task.sprintIds.includes(nextId))),
      },
      {
        id: "backlog",
        title: "Backlog",
        subtitle: "Tasks not assigned to a sprint",
        tasks: sortTasks(board.tasks.filter((task) => task.sprintIds.length === 0)),
      },
    ];
  }, [board]);

  async function assignSprint(task: SprintTask, value: string) {
    if (!board?.relationProperty) return;
    try {
      await api.patch(`/api/records/${task.recordId}`, {
        properties: { [board.relationProperty]: value ? [value] : [] },
      });
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function completeSprint() {
    if (!board?.currentSprint || completing) return;
    const action = incompleteActionLabel(board.config?.incompleteAction ?? "next_sprint");
    const approved = await confirm({
      title: "Complete current sprint",
      message: `Complete "${board.currentSprint.name}"? Incomplete tasks: ${action.toLowerCase()}. The next sprint becomes current and a new next sprint is created.`,
      confirmLabel: "Complete sprint",
    });
    if (!approved) return;
    setCompleting(true);
    try {
      const result = await api.post<{
        movedToNext: number;
        movedToBacklog: number;
        keptInSprint: number;
      }>(`/api/databases/${board.database.id}/sprints/complete`, {});
      const parts: string[] = [];
      if (result.movedToNext > 0) parts.push(`${result.movedToNext} moved to next sprint`);
      if (result.movedToBacklog > 0) parts.push(`${result.movedToBacklog} moved to backlog`);
      if (result.keptInSprint > 0) parts.push(`${result.keptInSprint} kept in the completed sprint`);
      notify(`Sprint completed. ${parts.length > 0 ? `${parts.join(", ")}.` : "No incomplete tasks needed moving."}`);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setCompleting(false);
    }
  }

  if (loading && !board && boards.length === 0) return <LoadingBlock />;

  if (!databaseId) {
    return (
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1>Sprint boards</h1>
            <p className="page-subtitle">
              Plan current, next and backlog work for task databases with sprints enabled.
            </p>
          </div>
          <Link className="btn btn-sm" to="/app/library">
            <Icon name="library" size={14} /> Library
          </Link>
        </div>
        {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
        {!loading && boards.length === 0 ? (
          <EmptyState
            title="No sprint boards yet"
            hint="Open a task database, choose Sprints and enable them to create the current sprint, next sprint and Sprint relation."
            action={
              <Link className="btn btn-primary" to="/app/library">
                <Icon name="library" size={14} /> Open Library
              </Link>
            }
          />
        ) : null}
        <div className="stack">
          {boards.map((item) => (
            <article key={item.databaseId} className="card stack sprint-board-card">
              <div className="row-between" style={{ gap: 10, flexWrap: "wrap" }}>
                <div>
                  <strong>{item.name}</strong>
                  <div className="small">
                    {item.durationWeeks} week{item.durationWeeks === 1 ? "" : "s"} · starts{" "}
                    {WEEKDAYS[item.startWeekday]} · incomplete tasks:{" "}
                    {incompleteActionLabel(item.incompleteAction).toLowerCase()}
                  </div>
                </div>
                <Link
                  className="btn btn-sm btn-primary"
                  to={`/app/sprints?databaseId=${encodeURIComponent(item.databaseId)}`}
                >
                  Open sprint board
                </Link>
              </div>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <span className="badge badge-muted">Current: {item.currentSprint?.name ?? "None"}</span>
                <span className="badge badge-muted">Next: {item.nextSprint?.name ?? "None"}</span>
                <span className="badge badge-muted">{item.counts.current} in current</span>
                <span className="badge badge-muted">{item.counts.next} in next</span>
                <span className="badge badge-muted">{item.counts.backlog} in backlog</span>
                <span className="badge badge-muted">{item.counts.completed} completed</span>
              </div>
              <div className="small muted">
                Current: {sprintRangeLabel(item.currentSprint)} · Next: {sprintRangeLabel(item.nextSprint)}
              </div>
            </article>
          ))}
        </div>
      </div>
    );
  }

  if (!board) {
    return (
      <div className="page-container">
        <ErrorBanner message={error ?? "Sprint board unavailable."} onRetry={() => void load()} />
      </div>
    );
  }

  if (!board.enabled || !board.config) {
    return (
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1>Sprint board</h1>
            <p className="page-subtitle">{board.database.name}</p>
          </div>
          <Link className="btn btn-sm" to={`/app/db/${board.database.id}`}>
            <Icon name="database" size={14} /> Open database
          </Link>
        </div>
        <EmptyState
          title="Sprints are not enabled"
          hint="Open the database, choose Sprints and enable them to create the current and next sprints."
          action={
            <Link className="btn btn-primary" to={`/app/db/${board.database.id}`}>
              Open database
            </Link>
          }
        />
      </div>
    );
  }

  const config = board.config;
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Sprint board</h1>
          <p className="page-subtitle">{board.database.name}</p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Link className="btn btn-sm" to="/app/sprints">
            All sprint boards
          </Link>
          <Link className="btn btn-sm" to={`/app/db/${board.database.id}`}>
            <Icon name="database" size={14} /> Open database
          </Link>
          {board.currentSprint ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={completing}
              onClick={() => void completeSprint()}
            >
              <Icon name="check-circle" size={14} /> Complete current sprint
            </button>
          ) : null}
        </div>
      </div>
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      <div className="sprint-summary panel">
        <span className="badge badge-muted">
          {config.durationWeeks} week{config.durationWeeks === 1 ? "" : "s"}
        </span>
        <span className="badge badge-muted">Starts {WEEKDAYS[config.startWeekday]}</span>
        <span className="badge badge-muted">Incomplete tasks: {incompleteActionLabel(config.incompleteAction)}</span>
        <span className="small muted">Today: {formatSprintDate(today)}</span>
      </div>
      <div className="sprint-board-grid">
        {columns.map((column) => (
          <section key={column.id} className="panel sprint-column" aria-label={column.title}>
            <div className="sprint-column-header">
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                <strong>{column.title}</strong>
                <span className="badge badge-muted">{column.tasks.length}</span>
              </div>
              <div className="small muted">{column.subtitle}</div>
            </div>
            {column.tasks.length === 0 ? (
              <p className="small muted sprint-column-empty">No tasks here yet.</p>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                {column.tasks.map((task) => {
                  const value = statusText(task.status);
                  const overdue = Boolean(!task.done && task.dueDate && task.dueDate < today);
                  const selectedSprintId = task.sprintIds[0] ?? "";
                  return (
                    <article key={task.id} className={`sprint-task${task.done ? " task-done" : ""}`}>
                      <div className="row" style={{ gap: 6 }}>
                        <PageIcon icon={task.pageIcon ?? "todo-list"} size={14} />
                        <Link
                          className="task-title"
                          to={`/app/db/${board.database.id}?record=${encodeURIComponent(task.recordId)}`}
                        >
                          {task.title}
                        </Link>
                      </div>
                      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                        {value ? <StatusPill value={value} color={optionColor(board.statusOptions, value)} /> : null}
                        {task.dueDate ? (
                          <span className={`badge ${overdue ? "badge-danger" : "badge-muted"}`}>
                            <Icon name="calendar" size={12} /> {overdue ? "Overdue · " : "Due "}
                            {formatSprintDate(task.dueDate)}
                          </span>
                        ) : null}
                      </div>
                      <SelectMenu
                        value={selectedSprintId}
                        ariaLabel={`Sprint for ${task.title}`}
                        options={[
                          { value: "", label: "Backlog", icon: "inbox" },
                          ...board.sprints.map((sprint) => ({
                            value: sprint.recordId,
                            label: `${sprint.name}${sprint.status ? ` (${sprint.status})` : ""}`,
                            icon: "refresh" as const,
                          })),
                        ]}
                        onChange={(next) => void assignSprint(task, next)}
                      />
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
