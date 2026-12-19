import { nextRoutineRun, type RoutineSchedule, validateRoutineSchedule } from "@lume/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { type AgentRoutineRow, executeAgentRoutine } from "../services/routineRunner";

const scheduleSchema = z.object({
  frequency: z.enum(["daily", "weekdays", "weekly", "monthly"]),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  weekday: z.number().int().min(0).max(6).optional(),
  dayOfMonth: z.number().int().min(1).max(28).optional(),
});

function storedSchedule(raw: unknown): RoutineSchedule {
  const parsed = validateRoutineSchedule(raw);
  return parsed.ok && parsed.schedule ? parsed.schedule : { frequency: "daily", time: "09:00" };
}

function runJson(row: {
  id: string;
  routine_id: string;
  status: string;
  trigger_kind: string;
  started_at: string;
  finished_at: string | null;
  duration_ms: number;
  output: string | null;
  error: string | null;
}) {
  return {
    id: row.id,
    routineId: row.routine_id,
    status: row.status,
    triggerKind: row.trigger_kind,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
    output: row.output,
    error: row.error,
  };
}

function routineJson(row: AgentRoutineRow, agentName: string | null) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    agentId: row.agent_id,
    agentName,
    name: row.name,
    instructions: row.instructions,
    schedule: storedSchedule(row.schedule),
    enabled: row.enabled,
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function requireRoutineEditor(
  ctx: AppContext,
  request: FastifyRequest,
  routineId: string,
): Promise<{ routine: AgentRoutineRow; userId: string }> {
  const auth = requireAuth(request);
  const result = await ctx.db.query<AgentRoutineRow>("SELECT * FROM agent_routines WHERE id = $1", [routineId]);
  const routine = result.rows[0];
  if (!routine) throw errors.notFound("Routine not found");
  const { membership } = await requireWorkspaceMember(ctx.db, routine.workspace_id, auth.userId);
  if (!["owner", "admin"].includes(membership.role) && routine.created_by !== auth.userId) {
    throw errors.forbidden("Only the routine owner or a workspace admin can change this routine.");
  }
  return { routine, userId: auth.userId };
}

export function registerRoutineRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get("/api/workspaces/:wid/routines", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<AgentRoutineRow & { agent_name: string | null }>(
      `SELECT r.*, a.name AS agent_name FROM agent_routines r
       LEFT JOIN ai_agents a ON a.id = r.agent_id
       WHERE r.workspace_id = $1 ORDER BY r.created_at DESC`,
      [wid],
    );
    return { routines: rows.rows.map((row) => routineJson(row, row.agent_name)) };
  });

  app.post("/api/workspaces/:wid/routines", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(120),
        instructions: z.string().trim().min(1).max(10_000),
        agentId: z.string().nullable().optional(),
        schedule: scheduleSchema,
        enabled: z.boolean().default(true),
      })
      .parse(request.body);
    const validation = validateRoutineSchedule(input.schedule);
    if (!validation.ok || !validation.schedule) {
      throw errors.validation("Invalid routine schedule", validation.errors);
    }
    if (input.agentId) {
      const agent = await db.query("SELECT 1 FROM ai_agents WHERE id = $1 AND workspace_id = $2", [input.agentId, wid]);
      if (!agent.rows[0]) throw errors.validation("Agent not found in this workspace");
    }
    const now = new Date();
    const id = newId("rtn");
    const nextRunAt = nextRoutineRun(validation.schedule, now).toISOString();
    await db.query(
      `INSERT INTO agent_routines
         (id, workspace_id, agent_id, name, instructions, schedule, timezone, enabled, next_run_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'UTC', $7, $8::timestamptz, $9)`,
      [
        id,
        wid,
        input.agentId ?? null,
        input.name,
        input.instructions,
        JSON.stringify(validation.schedule),
        input.enabled,
        nextRunAt,
        auth.userId,
      ],
    );
    const created = (await db.query<AgentRoutineRow>("SELECT * FROM agent_routines WHERE id = $1", [id])).rows[0]!;
    const agentName = input.agentId
      ? ((await db.query<{ name: string }>("SELECT name FROM ai_agents WHERE id = $1", [input.agentId])).rows[0]
          ?.name ?? null)
      : null;
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "routine.created",
      resourceType: "routine",
      resourceId: id,
      metadata: { name: input.name, schedule: validation.schedule },
    });
    reply.code(201);
    return { routine: routineJson(created, agentName) };
  });

  app.patch("/api/routines/:routineId", async (request) => {
    const { routineId } = z.object({ routineId: z.string() }).parse(request.params);
    const { routine, userId } = await requireRoutineEditor(ctx, request, routineId);
    const input = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        instructions: z.string().trim().min(1).max(10_000).optional(),
        agentId: z.string().nullable().optional(),
        schedule: scheduleSchema.optional(),
        enabled: z.boolean().optional(),
      })
      .parse(request.body);
    let schedule = storedSchedule(routine.schedule);
    if (input.schedule) {
      const validation = validateRoutineSchedule(input.schedule);
      if (!validation.ok || !validation.schedule) {
        throw errors.validation("Invalid routine schedule", validation.errors);
      }
      schedule = validation.schedule;
    }
    const agentId = input.agentId !== undefined ? input.agentId : routine.agent_id;
    if (agentId) {
      const agent = await db.query("SELECT 1 FROM ai_agents WHERE id = $1 AND workspace_id = $2", [
        agentId,
        routine.workspace_id,
      ]);
      if (!agent.rows[0]) throw errors.validation("Agent not found in this workspace");
    }
    const enabled = input.enabled ?? routine.enabled;
    const now = new Date();
    const scheduleChanged = Boolean(input.schedule);
    const nextRunAt = !enabled
      ? routine.next_run_at
      : scheduleChanged || (!routine.enabled && enabled) || !routine.next_run_at
        ? nextRoutineRun(schedule, now).toISOString()
        : routine.next_run_at;
    await db.query(
      `UPDATE agent_routines SET name = $2, instructions = $3, agent_id = $4, schedule = $5::jsonb,
         enabled = $6, next_run_at = $7::timestamptz, updated_at = now() WHERE id = $1`,
      [
        routineId,
        input.name ?? routine.name,
        input.instructions ?? routine.instructions,
        agentId,
        JSON.stringify(schedule),
        enabled,
        nextRunAt,
      ],
    );
    const updated = (await db.query<AgentRoutineRow>("SELECT * FROM agent_routines WHERE id = $1", [routineId]))
      .rows[0]!;
    const agentName = updated.agent_id
      ? ((await db.query<{ name: string }>("SELECT name FROM ai_agents WHERE id = $1", [updated.agent_id])).rows[0]
          ?.name ?? null)
      : null;
    await recordAudit(db, {
      workspaceId: routine.workspace_id,
      actorId: userId,
      action: "routine.updated",
      resourceType: "routine",
      resourceId: routineId,
      metadata: { fields: Object.keys(input) },
    });
    return { routine: routineJson(updated, agentName) };
  });

  app.delete("/api/routines/:routineId", async (request) => {
    const { routineId } = z.object({ routineId: z.string() }).parse(request.params);
    const { routine, userId } = await requireRoutineEditor(ctx, request, routineId);
    await db.query("DELETE FROM agent_routines WHERE id = $1", [routineId]);
    await recordAudit(db, {
      workspaceId: routine.workspace_id,
      actorId: userId,
      action: "routine.deleted",
      resourceType: "routine",
      resourceId: routineId,
      metadata: { name: routine.name },
    });
    return { ok: true };
  });

  app.post("/api/routines/:routineId/run", async (request, reply) => {
    const { routineId } = z.object({ routineId: z.string() }).parse(request.params);
    const { routine, userId } = await requireRoutineEditor(ctx, request, routineId);
    const run = await executeAgentRoutine(ctx, routine, { manual: true });
    await recordAudit(db, {
      workspaceId: routine.workspace_id,
      actorId: userId,
      action: "routine.run",
      resourceType: "routine",
      resourceId: routineId,
      metadata: { runId: run.id, status: run.status },
    });
    reply.code(201);
    return { run };
  });

  app.get("/api/routines/:routineId/runs", async (request) => {
    const { routineId } = z.object({ routineId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const routineRow = await db.query<{ workspace_id: string }>(
      "SELECT workspace_id FROM agent_routines WHERE id = $1",
      [routineId],
    );
    const routine = routineRow.rows[0];
    if (!routine) throw errors.notFound("Routine not found");
    await requireWorkspaceMember(db, routine.workspace_id, auth.userId);
    const rows = await db.query<{
      id: string;
      routine_id: string;
      status: string;
      trigger_kind: string;
      started_at: string;
      finished_at: string | null;
      duration_ms: number;
      output: string | null;
      error: string | null;
    }>(
      `SELECT id, routine_id, status, trigger_kind, started_at, finished_at, duration_ms, output, error
       FROM agent_routine_runs WHERE routine_id = $1 ORDER BY started_at DESC LIMIT 50`,
      [routineId],
    );
    return { runs: rows.rows.map(runJson) };
  });
}
