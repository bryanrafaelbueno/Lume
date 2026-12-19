import { type RoutineSchedule, routineScheduleLabel, validateRoutineSchedule } from "@lume/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import { DateTimeField } from "./DateTimeField";
import { Icon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { EmptyState, ErrorBanner, errorMessage, LoadingBlock, Modal, Spinner, useConfirm, useToast } from "./ui";

interface Routine {
  id: string;
  workspaceId: string;
  agentId: string | null;
  agentName: string | null;
  name: string;
  instructions: string;
  schedule: RoutineSchedule;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdAt: string;
}

interface RoutineRun {
  id: string;
  routineId: string;
  status: "success" | "failed";
  triggerKind: "manual" | "schedule";
  startedAt: string;
  finishedAt: string | null;
  durationMs: number;
  output: string | null;
  error: string | null;
}

interface AgentSummary {
  id: string;
  name: string;
  enabled: boolean;
}

const WEEKDAY_OPTIONS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map(
  (label, value) => ({ value: String(value), label, icon: "calendar" as const }),
);

const MONTH_DAY_OPTIONS = Array.from({ length: 28 }, (_, index) => ({
  value: String(index + 1),
  label: `Day ${index + 1}`,
  icon: "calendar" as const,
}));

const FREQUENCY_OPTIONS = [
  { value: "daily", label: "Daily", icon: "clock" as const },
  { value: "weekdays", label: "Weekdays", icon: "calendar" as const },
  { value: "weekly", label: "Weekly", icon: "refresh" as const },
  { value: "monthly", label: "Monthly", icon: "history" as const },
];

export function RoutinesPage(props: { workspaceId: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runsByRoutine, setRunsByRoutine] = useState<Record<string, RoutineRun[]>>({});
  const [openHistory, setOpenHistory] = useState<Record<string, boolean>>({});
  const [loadingRuns, setLoadingRuns] = useState<string | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Routine | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftInstructions, setDraftInstructions] = useState("");
  const [draftAgentId, setDraftAgentId] = useState("");
  const [draftFrequency, setDraftFrequency] = useState<RoutineSchedule["frequency"]>("daily");
  const [draftTime, setDraftTime] = useState("09:00");
  const [draftWeekday, setDraftWeekday] = useState("1");
  const [draftDayOfMonth, setDraftDayOfMonth] = useState("1");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [routinesResponse, agentsResponse] = await Promise.all([
        api.get<{ routines: Routine[] }>(`/api/workspaces/${props.workspaceId}/routines`),
        api.get<{ agents: AgentSummary[] }>(`/api/workspaces/${props.workspaceId}/ai/agents`),
      ]);
      setRoutines(routinesResponse.routines);
      setAgents(agentsResponse.agents);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const agentOptions = useMemo(
    () => [
      {
        value: "",
        label: "Personal AI (your permissions)",
        icon: "user" as const,
        description: "Uses your page access",
      },
      ...agents.map((agent) => ({
        value: agent.id,
        label: agent.name,
        icon: "sparkles" as const,
        description: agent.enabled ? "Custom agent" : "Paused agent",
      })),
    ],
    [agents],
  );

  function openCreate() {
    setEditing(null);
    setDraftName("");
    setDraftInstructions("");
    setDraftAgentId("");
    setDraftFrequency("daily");
    setDraftTime("09:00");
    setDraftWeekday("1");
    setDraftDayOfMonth("1");
    setModalOpen(true);
  }

  function openEdit(routine: Routine) {
    setEditing(routine);
    setDraftName(routine.name);
    setDraftInstructions(routine.instructions);
    setDraftAgentId(routine.agentId ?? "");
    setDraftFrequency(routine.schedule.frequency);
    setDraftTime(routine.schedule.time || "09:00");
    setDraftWeekday(String(routine.schedule.weekday ?? 1));
    setDraftDayOfMonth(String(routine.schedule.dayOfMonth ?? 1));
    setModalOpen(true);
  }

  function draftSchedule(): RoutineSchedule {
    if (draftFrequency === "weekly") {
      return { frequency: "weekly", time: draftTime, weekday: Number(draftWeekday) };
    }
    if (draftFrequency === "monthly") {
      return { frequency: "monthly", time: draftTime, dayOfMonth: Number(draftDayOfMonth) };
    }
    return { frequency: draftFrequency, time: draftTime };
  }

  async function saveRoutine() {
    if (!draftName.trim() || !draftInstructions.trim() || saving) return;
    const validation = validateRoutineSchedule(draftSchedule());
    if (!validation.ok || !validation.schedule) {
      notify(validation.errors.join(" "), "error");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: draftName.trim(),
        instructions: draftInstructions.trim(),
        agentId: draftAgentId || null,
        schedule: validation.schedule,
      };
      if (editing) {
        await api.patch(`/api/routines/${editing.id}`, payload);
        notify("Routine updated.");
      } else {
        await api.post(`/api/workspaces/${props.workspaceId}/routines`, payload);
        notify("Routine created.");
      }
      setModalOpen(false);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function loadRuns(routineId: string) {
    setLoadingRuns(routineId);
    try {
      const response = await api.get<{ runs: RoutineRun[] }>(`/api/routines/${routineId}/runs`);
      setRunsByRoutine((current) => ({ ...current, [routineId]: response.runs }));
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setLoadingRuns(null);
    }
  }

  async function toggleHistory(routine: Routine) {
    const nextOpen = !openHistory[routine.id];
    setOpenHistory((current) => ({ ...current, [routine.id]: nextOpen }));
    if (nextOpen) await loadRuns(routine.id);
  }

  async function runNow(routine: Routine) {
    if (runningId) return;
    setRunningId(routine.id);
    try {
      const response = await api.post<{ run: RoutineRun }>(`/api/routines/${routine.id}/run`, {});
      if (response.run.status === "success") notify("Routine run completed.");
      else notify(`Routine run failed: ${response.run.error ?? "Unknown error"}`, "error");
      await load();
      if (openHistory[routine.id]) await loadRuns(routine.id);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setRunningId(null);
    }
  }

  async function toggleEnabled(routine: Routine) {
    if (busyId) return;
    setBusyId(routine.id);
    try {
      await api.patch(`/api/routines/${routine.id}`, { enabled: !routine.enabled });
      notify(routine.enabled ? "Routine paused." : "Routine enabled.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function removeRoutine(routine: Routine) {
    const approved = await confirm({
      title: "Delete routine",
      message: `Delete routine "${routine.name}" and its run history? This cannot be undone.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/routines/${routine.id}`);
      notify("Routine deleted.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Agent routines</h1>
          <p className="page-subtitle">
            Run instructions on a schedule with your agent and review every result in the run history.
          </p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Link className="btn btn-sm" to="/app/library">
            <Icon name="library" size={14} /> Library
          </Link>
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Icon name="plus" size={14} /> New routine
          </button>
        </div>
      </div>
      <div className="banner" style={{ marginBottom: 14 }}>
        <Icon name="clock" size={15} /> Routines run in UTC using the workspace AI provider. Each run is recorded in
        history with its status, duration and output or error, so you can retry or adjust the schedule safely.
      </div>
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && routines.length === 0 ? <LoadingBlock /> : null}
      {!loading && !error && routines.length === 0 ? (
        <EmptyState
          title="No routines yet"
          hint="Create a routine like a Monday morning summary or a daily priorities check."
          action={
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Icon name="plus" size={14} /> New routine
            </button>
          }
        />
      ) : null}
      <div className="stack">
        {routines.map((routine) => {
          const historyOpen = Boolean(openHistory[routine.id]);
          const runs = runsByRoutine[routine.id] ?? [];
          return (
            <article key={routine.id} className="card stack routine-card">
              <div className="row-between routine-header">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <strong>{routine.name}</strong>
                    <span className={`badge ${routine.enabled ? "badge-success" : "badge-muted"}`}>
                      {routine.enabled ? "Active" : "Paused"}
                    </span>
                    <span className="badge badge-muted">
                      {routine.agentName ? `Agent: ${routine.agentName}` : "Personal AI"}
                    </span>
                  </div>
                  <div className="small routine-schedule">{routineScheduleLabel(routine.schedule)}</div>
                </div>
                <div className="row routine-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={runningId === routine.id}
                    onClick={() => void runNow(routine)}
                  >
                    {runningId === routine.id ? <Spinner /> : <Icon name="play" size={13} />} Run now
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-expanded={historyOpen}
                    onClick={() => void toggleHistory(routine)}
                  >
                    <Icon name="history" size={13} /> History
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => openEdit(routine)}>
                    <Icon name="pencil" size={13} /> Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busyId === routine.id}
                    onClick={() => void toggleEnabled(routine)}
                  >
                    {routine.enabled ? "Pause" : "Enable"}
                  </button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => void removeRoutine(routine)}>
                    <Icon name="trash" size={13} /> Delete
                  </button>
                </div>
              </div>
              <p className="small routine-instructions">{routine.instructions}</p>
              <div className="small muted routine-dates">
                Next run: {routine.nextRunAt ? formatDate(routine.nextRunAt) : "Not scheduled"}
                {routine.lastRunAt ? ` · Last run: ${formatDate(routine.lastRunAt)}` : ""}
              </div>
              {historyOpen ? (
                <section className="routine-history" aria-label={`Run history for ${routine.name}`}>
                  <strong>Run history</strong>
                  {loadingRuns === routine.id && runs.length === 0 ? <LoadingBlock /> : null}
                  {loadingRuns !== routine.id && runs.length === 0 ? (
                    <p className="small" style={{ margin: "6px 0 0" }}>
                      No runs yet. Use Run now to test this routine.
                    </p>
                  ) : null}
                  <div className="stack" style={{ marginTop: 8 }}>
                    {runs.map((run) => (
                      <div key={run.id} className="routine-run panel">
                        <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                            <span className={`badge ${run.status === "success" ? "badge-success" : "badge-danger"}`}>
                              {run.status === "success" ? "Success" : "Failed"}
                            </span>
                            <span className="badge badge-muted">
                              {run.triggerKind === "manual" ? "Manual" : "Scheduled"}
                            </span>
                            <span className="small">{formatDate(run.startedAt)}</span>
                          </div>
                          <span className="small">{Math.max(0, run.durationMs)} ms</span>
                        </div>
                        {run.error ? (
                          <p className="small routine-run-error" role="alert">
                            {run.error}
                          </p>
                        ) : null}
                        {run.output ? <pre className="code-block routine-output">{run.output}</pre> : null}
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </article>
          );
        })}
      </div>
      {modalOpen ? (
        <Modal
          title={editing ? "Edit routine" : "New routine"}
          onClose={() => {
            if (!saving) setModalOpen(false);
          }}
          wide
          footer={
            <>
              <button type="button" className="btn" disabled={saving} onClick={() => setModalOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving || !draftName.trim() || !draftInstructions.trim()}
                onClick={() => void saveRoutine()}
              >
                {saving ? <Spinner /> : editing ? "Save changes" : "Create routine"}
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Routines run automatically in UTC while the workspace is active. Choose an agent or Personal AI; agents only
            read pages granted to them.
          </p>
          <div className="field">
            <label className="label" htmlFor="routine-name">
              Name
            </label>
            <input
              id="routine-name"
              className="input"
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
              placeholder="e.g. Monday priorities"
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="routine-agent">
              Agent
            </label>
            <SelectMenu
              id="routine-agent"
              value={draftAgentId}
              options={agentOptions}
              onChange={setDraftAgentId}
              ariaLabel="Agent"
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="routine-instructions">
              Instructions
            </label>
            <textarea
              id="routine-instructions"
              className="textarea"
              rows={5}
              value={draftInstructions}
              onChange={(event) => setDraftInstructions(event.target.value)}
              placeholder="What should the routine do each time it runs?"
            />
          </div>
          <div className="row routine-schedule-row">
            <div className="field" style={{ flex: 1, minWidth: 150 }}>
              <label className="label" htmlFor="routine-frequency">
                Frequency
              </label>
              <SelectMenu
                id="routine-frequency"
                value={draftFrequency}
                options={FREQUENCY_OPTIONS}
                onChange={(value) => setDraftFrequency(value as RoutineSchedule["frequency"])}
                ariaLabel="Frequency"
              />
            </div>
            {draftFrequency === "weekly" ? (
              <div className="field" style={{ flex: 1, minWidth: 150 }}>
                <label className="label" htmlFor="routine-weekday">
                  Weekday
                </label>
                <SelectMenu
                  id="routine-weekday"
                  value={draftWeekday}
                  options={WEEKDAY_OPTIONS}
                  onChange={setDraftWeekday}
                  ariaLabel="Weekday"
                />
              </div>
            ) : null}
            {draftFrequency === "monthly" ? (
              <div className="field" style={{ flex: 1, minWidth: 150 }}>
                <label className="label" htmlFor="routine-monthday">
                  Day of month
                </label>
                <SelectMenu
                  id="routine-monthday"
                  value={draftDayOfMonth}
                  options={MONTH_DAY_OPTIONS}
                  onChange={setDraftDayOfMonth}
                  ariaLabel="Day of month"
                />
              </div>
            ) : null}
            <div className="field" style={{ flex: 1, minWidth: 150 }}>
              <span className="label">Time (UTC)</span>
              <DateTimeField
                id="routine-time"
                mode="time"
                value={draftTime}
                onChange={setDraftTime}
                ariaLabel="Routine time (UTC)"
              />
            </div>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>
            {routineScheduleLabel(draftSchedule())}
          </p>
        </Modal>
      ) : null}
    </div>
  );
}
