import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import { runJobTick } from "../src/services/jobs";

let built: BuiltApp;

async function register(email: string, name: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "routines-test-secret", aiProvider: "stub" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

describe("Agent routines - scheduled runs, API validation and history", () => {
  it("creates, validates, updates, runs manually, runs due schedules and keeps run history", async () => {
    const stamp = Date.now();
    const owner = await register(`routine-owner-${stamp}@example.com`, "Routine Owner");
    const outsider = await register(`routine-outsider-${stamp}@example.com`, "Routine Outsider");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Routine Workspace" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;
    const agentResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/agents`,
      headers: headers(owner),
      payload: { name: "Ops Agent", instructions: "Keep operations concise." },
    });
    expect(agentResponse.statusCode, agentResponse.body).toBe(201);
    const agentId = (agentResponse.json() as { agent: { id: string } }).agent.id;

    const missingName = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/routines`,
      headers: headers(owner),
      payload: { name: "", instructions: "x", schedule: { frequency: "daily", time: "09:00" } },
    });
    expect(missingName.statusCode).toBe(400);
    const badSchedule = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/routines`,
      headers: headers(owner),
      payload: {
        name: "Bad schedule",
        instructions: "x",
        schedule: { frequency: "weekly", time: "09:00", weekday: 9 },
      },
    });
    expect(badSchedule.statusCode).toBe(400);
    const badAgent = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/routines`,
      headers: headers(owner),
      payload: {
        name: "Bad agent",
        instructions: "x",
        agentId: "agt_missing",
        schedule: { frequency: "daily", time: "09:00" },
      },
    });
    expect(badAgent.statusCode).toBe(400);

    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/routines`,
      headers: headers(owner),
      payload: {
        name: "Monday briefing",
        instructions: "Summarize the top priorities for the week.",
        agentId,
        schedule: { frequency: "weekly", time: "10:30", weekday: 1 },
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const routine = (
      created.json() as {
        routine: {
          id: string;
          agentId: string;
          agentName: string;
          schedule: Record<string, unknown>;
          nextRunAt: string;
          enabled: boolean;
        };
      }
    ).routine;
    expect(routine.agentId).toBe(agentId);
    expect(routine.agentName).toBe("Ops Agent");
    expect(routine.schedule).toEqual({ frequency: "weekly", time: "10:30", weekday: 1 });
    expect(new Date(routine.nextRunAt).getTime()).toBeGreaterThan(Date.now());

    const list = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/routines`,
      headers: { cookie: owner.cookie },
    });
    expect(list.statusCode, list.body).toBe(200);
    expect((list.json() as { routines: Array<{ id: string }> }).routines.map((item) => item.id)).toContain(routine.id);
    const outsiderList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/routines`,
      headers: { cookie: outsider.cookie },
    });
    expect(outsiderList.statusCode).toBe(404);
    const outsiderRun = await built.app.inject({
      method: "POST",
      url: `/api/routines/${routine.id}/run`,
      headers: headers(outsider),
    });
    expect(outsiderRun.statusCode).toBe(404);

    const manualRun = await built.app.inject({
      method: "POST",
      url: `/api/routines/${routine.id}/run`,
      headers: headers(owner),
    });
    expect(manualRun.statusCode, manualRun.body).toBe(201);
    const run = (
      manualRun.json() as {
        run: { status: string; triggerKind: string; output: string | null; error: string | null };
      }
    ).run;
    expect(run.status).toBe("success");
    expect(run.triggerKind).toBe("manual");
    expect(run.output).toContain("Agent result");

    const updated = await built.app.inject({
      method: "PATCH",
      url: `/api/routines/${routine.id}`,
      headers: headers(owner),
      payload: {
        name: "Weekday priorities",
        instructions: "List the top priorities for today.",
        agentId: null,
        schedule: { frequency: "weekdays", time: "08:15" },
      },
    });
    expect(updated.statusCode, updated.body).toBe(200);
    const updatedRoutine = (
      updated.json() as { routine: { name: string; agentId: string | null; schedule: Record<string, unknown> } }
    ).routine;
    expect(updatedRoutine.name).toBe("Weekday priorities");
    expect(updatedRoutine.agentId).toBeNull();
    expect(updatedRoutine.schedule).toEqual({ frequency: "weekdays", time: "08:15" });

    // Make the routine due and verify the worker tick executes it and advances nextRunAt.
    const past = new Date(Date.now() - 60_000).toISOString();
    await built.ctx.db.query("UPDATE agent_routines SET next_run_at = $2::timestamptz WHERE id = $1", [
      routine.id,
      past,
    ]);
    const tick = await runJobTick(built.ctx, { now: new Date() });
    expect(tick.routineRuns).toBeGreaterThanOrEqual(1);
    const afterTick = await built.ctx.db.query<{ next_run_at: string }>(
      "SELECT next_run_at FROM agent_routines WHERE id = $1",
      [routine.id],
    );
    expect(new Date(afterTick.rows[0]!.next_run_at).getTime()).toBeGreaterThan(Date.now());

    const runs = await built.app.inject({
      method: "GET",
      url: `/api/routines/${routine.id}/runs`,
      headers: { cookie: owner.cookie },
    });
    expect(runs.statusCode, runs.body).toBe(200);
    const history = (runs.json() as { runs: Array<{ triggerKind: string; status: string }> }).runs;
    expect(history.some((item) => item.triggerKind === "manual" && item.status === "success")).toBe(true);
    expect(history.some((item) => item.triggerKind === "schedule" && item.status === "success")).toBe(true);

    // Paused agent produces a failed run that is stored and visible in history.
    const pausedAgent = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/agents/${agentId}`,
      headers: headers(owner),
      payload: { enabled: false },
    });
    expect(pausedAgent.statusCode, pausedAgent.body).toBe(200);
    const pausedRoutine = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/routines`,
      headers: headers(owner),
      payload: {
        name: "Paused agent check",
        instructions: "Should fail while the agent is paused.",
        agentId,
        schedule: { frequency: "daily", time: "07:00" },
      },
    });
    expect(pausedRoutine.statusCode, pausedRoutine.body).toBe(201);
    const pausedId = (pausedRoutine.json() as { routine: { id: string } }).routine.id;
    const failedRunResponse = await built.app.inject({
      method: "POST",
      url: `/api/routines/${pausedId}/run`,
      headers: headers(owner),
    });
    expect(failedRunResponse.statusCode, failedRunResponse.body).toBe(201);
    const failedRun = (failedRunResponse.json() as { run: { status: string; error: string | null } }).run;
    expect(failedRun.status).toBe("failed");
    expect(failedRun.error).toContain("paused");

    const removed = await built.app.inject({
      method: "DELETE",
      url: `/api/routines/${routine.id}`,
      headers: headers(owner),
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const remaining = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/routines`,
      headers: { cookie: owner.cookie },
    });
    expect((remaining.json() as { routines: Array<{ id: string }> }).routines.map((item) => item.id)).not.toContain(
      routine.id,
    );
  });
});
