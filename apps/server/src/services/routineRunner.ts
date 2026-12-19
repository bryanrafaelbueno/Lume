import { nextRoutineRun, type RoutineSchedule, validateRoutineSchedule } from "@lume/core";
import type { AppContext } from "../context";
import { getMembership } from "../lib/access";
import { newId } from "../lib/ids";
import { AGENT_SYSTEM_PROMPT, generateAiCompletion, retrieveAccessibleContext } from "./aiService";

export interface AgentRoutineRow {
  id: string;
  workspace_id: string;
  agent_id: string | null;
  name: string;
  instructions: string;
  schedule: unknown;
  timezone: string;
  enabled: boolean;
  last_run_at: string | null;
  next_run_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface RoutineRunJson {
  id: string;
  routineId: string;
  status: "success" | "failed";
  triggerKind: "schedule" | "manual";
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  output: string | null;
  error: string | null;
}

const ROUTINE_SYSTEM_PROMPT = [
  "You are running a scheduled Lume agent routine on behalf of a workspace member.",
  "Follow the routine instructions carefully, stay within the supplied workspace context, and never invent sources or permissions.",
  "Return a concise, actionable result in Markdown. If information is missing, say what is missing.",
].join("\n");

function routineSchedule(row: AgentRoutineRow): RoutineSchedule {
  const parsed = validateRoutineSchedule(row.schedule);
  return parsed.ok && parsed.schedule ? parsed.schedule : { frequency: "daily", time: "09:00" };
}

export async function executeAgentRoutine(
  ctx: AppContext,
  routine: AgentRoutineRow,
  options: { now?: Date; manual?: boolean } = {},
): Promise<RoutineRunJson> {
  const { db, config } = ctx;
  const now = options.now ?? new Date();
  const startedAt = new Date();
  const startedMs = Date.now();
  const schedule = routineSchedule(routine);
  let status: "success" | "failed" = "success";
  let output: string | null = null;
  let error: string | null = null;
  try {
    const ownerId = routine.created_by;
    if (!ownerId) throw new Error("Routine owner is missing.");
    const membership = await getMembership(db, routine.workspace_id, ownerId);
    if (!membership) throw new Error("Routine owner is no longer an active workspace member.");
    const auth = { kind: "session" as const, userId: ownerId, sessionId: "routine", csrfToken: "" };
    let agentId: string | null = routine.agent_id ?? null;
    const systemParts: string[] = [ROUTINE_SYSTEM_PROMPT];
    if (agentId) {
      const agentRow = await db.query<{ id: string; name: string; instructions: string; enabled: boolean }>(
        "SELECT id, name, instructions, enabled FROM ai_agents WHERE id = $1 AND workspace_id = $2",
        [agentId, routine.workspace_id],
      );
      const agent = agentRow.rows[0];
      if (!agent) {
        agentId = null;
      } else {
        if (!agent.enabled)
          throw new Error("The selected agent is paused. Enable the agent before running this routine.");
        systemParts.push(
          `${AGENT_SYSTEM_PROMPT}\n\nAgent name: ${agent.name}\nAgent instructions:\n${agent.instructions || "(none)"}`,
        );
      }
    }
    let context = await retrieveAccessibleContext(db, {
      workspaceId: routine.workspace_id,
      auth,
      query: `${routine.name}\n${routine.instructions}`,
      limit: 8,
    });
    if (agentId) {
      const grants = await db.query<{ resource_id: string }>(
        "SELECT resource_id FROM acl WHERE workspace_id = $1 AND principal_kind = 'agent' AND principal_id = $2 AND denied = false",
        [routine.workspace_id, agentId],
      );
      const granted = new Set(grants.rows.map((row) => row.resource_id));
      context = context.filter((item) => granted.has(item.id));
    }
    const completion = await generateAiCompletion(db, config, {
      workspaceId: routine.workspace_id,
      userId: ownerId,
      agentId,
      action: agentId ? "agent" : "chat",
      prompt: `Routine: ${routine.name}\n\nInstructions:\n${routine.instructions}\n\nRun this routine now and return the result.`,
      system: systemParts.join("\n\n"),
      context: context.map((item) => ({ id: item.id, title: item.title, content: item.content })),
    });
    output = completion.text;
  } catch (caught) {
    status = "failed";
    error = caught instanceof Error ? caught.message : "Routine run failed";
  }
  const finishedAt = new Date();
  const durationMs = Math.max(0, Date.now() - startedMs);
  const runId = newId("rtr");
  await db.query(
    `INSERT INTO agent_routine_runs
       (id, workspace_id, routine_id, status, trigger_kind, started_at, finished_at, duration_ms, output, error, created_by)
     VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, $8, $9, $10, $11)`,
    [
      runId,
      routine.workspace_id,
      routine.id,
      status,
      options.manual ? "manual" : "schedule",
      startedAt.toISOString(),
      finishedAt.toISOString(),
      durationMs,
      output,
      error,
      routine.created_by ?? null,
    ],
  );
  if (options.manual) {
    await db.query("UPDATE agent_routines SET last_run_at = $2::timestamptz, updated_at = now() WHERE id = $1", [
      routine.id,
      startedAt.toISOString(),
    ]);
  } else {
    const nextRun = nextRoutineRun(schedule, now);
    await db.query(
      "UPDATE agent_routines SET last_run_at = $2::timestamptz, next_run_at = $3::timestamptz, updated_at = now() WHERE id = $1",
      [routine.id, startedAt.toISOString(), nextRun.toISOString()],
    );
  }
  return {
    id: runId,
    routineId: routine.id,
    status,
    triggerKind: options.manual ? "manual" : "schedule",
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs,
    output,
    error,
  };
}
