import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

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
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "sprints-test-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Task database sprints", () => {
  it("enables sprints, assigns tasks, completes sprints with rollover and disables cleanly", async () => {
    const stamp = Date.now();
    const owner = await register(`sprints-owner-${stamp}@example.com`, "Sprints Owner");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Sprints Workspace" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;

    const plainDb = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: headers(owner),
      payload: { name: "Plain Database", properties: [{ name: "Name", type: "title" }] },
    });
    const plainId = (plainDb.json() as { database: { database: { id: string } } }).database.database.id;
    const plainSprint = await built.app.inject({
      method: "POST",
      url: `/api/databases/${plainId}/sprints/enable`,
      headers: headers(owner),
      payload: {},
    });
    expect(plainSprint.statusCode).toBe(400);

    const dbResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: headers(owner),
      payload: {
        name: "Sprint Tasks",
        properties: [
          { name: "Name", type: "title" },
          {
            name: "Status",
            type: "status",
            config: {
              options: [
                { value: "To do", color: "gray", group: "todo" },
                { value: "Done", color: "green", group: "complete" },
              ],
            },
          },
          { name: "Assignee", type: "people" },
          { name: "Due", type: "date" },
        ],
      },
    });
    expect(dbResponse.statusCode, dbResponse.body).toBe(201);
    const databaseId = (dbResponse.json() as { database: { database: { id: string } } }).database.database.id;
    const sourceId = (dbResponse.json() as { database: { dataSources: Array<{ id: string }> } }).database
      .dataSources[0]!.id;
    const configured = await built.app.inject({
      method: "PUT",
      url: `/api/databases/${databaseId}/task-config`,
      headers: headers(owner),
      payload: { statusProperty: "Status", assigneeProperty: "Assignee", dueProperty: "Due" },
    });
    expect(configured.statusCode, configured.body).toBe(200);

    const createTask = async (name: string, status: string) => {
      const response = await built.app.inject({
        method: "POST",
        url: `/api/data-sources/${sourceId}/records`,
        headers: headers(owner),
        payload: { properties: { Name: name, Status: status, Assignee: [owner.userId], Due: "2030-01-15" } },
      });
      expect(response.statusCode, response.body).toBe(201);
      return (response.json() as { record: { id: string } }).record.id;
    };
    const taskA = await createTask("Task A", "To do");
    const taskB = await createTask("Task B", "Done");
    const taskC = await createTask("Task C", "To do");

    const enabled = await built.app.inject({
      method: "POST",
      url: `/api/databases/${databaseId}/sprints/enable`,
      headers: headers(owner),
      payload: { durationWeeks: 1, startWeekday: 1, incompleteAction: "next_sprint" },
    });
    expect(enabled.statusCode, enabled.body).toBe(201);
    const enabledBody = enabled.json() as {
      sprintConfig: {
        durationWeeks: number;
        startWeekday: number;
        incompleteAction: string;
        relationProperty: string;
        sprintDatabaseId: string;
        sprintDataSourceId: string;
      };
      currentSprint: { recordId: string; name: string; startDate: string; endDate: string };
      nextSprint: { recordId: string; name: string };
    };
    expect(enabledBody.sprintConfig.relationProperty).toBe("Sprint");
    expect(enabledBody.sprintConfig.durationWeeks).toBe(1);
    expect(enabledBody.currentSprint.name).toBe("Sprint 1");
    expect(enabledBody.nextSprint.name).toBe("Sprint 2");
    const duplicateEnable = await built.app.inject({
      method: "POST",
      url: `/api/databases/${databaseId}/sprints/enable`,
      headers: headers(owner),
      payload: {},
    });
    expect(duplicateEnable.statusCode).toBe(409);

    const board = await built.app.inject({
      method: "GET",
      url: `/api/databases/${databaseId}/sprints`,
      headers: { cookie: owner.cookie },
    });
    expect(board.statusCode, board.body).toBe(200);
    const boardBody = board.json() as {
      enabled: boolean;
      relationProperty: string;
      sprints: Array<{ recordId: string; name: string; status: string }>;
      currentSprint: { recordId: string } | null;
      nextSprint: { recordId: string } | null;
      tasks: Array<{ recordId: string; sprintIds: string[] }>;
    };
    expect(boardBody.enabled).toBe(true);
    expect(boardBody.sprints).toHaveLength(2);
    expect(boardBody.tasks).toHaveLength(3);
    const currentId = enabledBody.currentSprint.recordId;
    const nextId = enabledBody.nextSprint.recordId;

    for (const recordId of [taskA, taskB]) {
      const assigned = await built.app.inject({
        method: "PATCH",
        url: `/api/records/${recordId}`,
        headers: headers(owner),
        payload: { properties: { Sprint: [currentId] } },
      });
      expect(assigned.statusCode, assigned.body).toBe(200);
    }
    const afterAssign = await built.app.inject({
      method: "GET",
      url: `/api/databases/${databaseId}/sprints`,
      headers: { cookie: owner.cookie },
    });
    const afterAssignBody = afterAssign.json() as typeof boardBody;
    expect(afterAssignBody.tasks.find((task) => task.recordId === taskA)?.sprintIds).toEqual([currentId]);
    expect(afterAssignBody.tasks.find((task) => task.recordId === taskC)?.sprintIds).toEqual([]);
    const workspaceBoards = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/sprints`,
      headers: { cookie: owner.cookie },
    });
    expect(workspaceBoards.statusCode, workspaceBoards.body).toBe(200);
    const boards = (workspaceBoards.json() as { boards: Array<{ databaseId: string; counts: Record<string, number> }> })
      .boards;
    expect(boards.find((item) => item.databaseId === databaseId)?.counts).toMatchObject({
      total: 3,
      current: 2,
      backlog: 1,
    });

    const completed = await built.app.inject({
      method: "POST",
      url: `/api/databases/${databaseId}/sprints/complete`,
      headers: headers(owner),
    });
    expect(completed.statusCode, completed.body).toBe(200);
    const completedBody = completed.json() as {
      completedSprintId: string;
      currentSprintId: string;
      nextSprintId: string;
      movedToNext: number;
      movedToBacklog: number;
      keptInSprint: number;
    };
    expect(completedBody).toMatchObject({
      completedSprintId: currentId,
      currentSprintId: nextId,
      movedToNext: 1,
      movedToBacklog: 0,
      keptInSprint: 0,
    });
    expect(completedBody.nextSprintId).not.toBe(nextId);
    const afterComplete = await built.app.inject({
      method: "GET",
      url: `/api/databases/${databaseId}/sprints`,
      headers: { cookie: owner.cookie },
    });
    const afterCompleteBody = afterComplete.json() as typeof boardBody & {
      sprints: Array<{ recordId: string; status: string }>;
    };
    expect(afterCompleteBody.sprints).toHaveLength(3);
    expect(afterCompleteBody.sprints.find((sprint) => sprint.recordId === currentId)?.status).toBe("Completed");
    expect(afterCompleteBody.sprints.find((sprint) => sprint.recordId === nextId)?.status).toBe("Current");
    expect(afterCompleteBody.tasks.find((task) => task.recordId === taskA)?.sprintIds).toEqual([nextId]);
    expect(afterCompleteBody.tasks.find((task) => task.recordId === taskB)?.sprintIds).toEqual([currentId]);
    expect(afterCompleteBody.tasks.find((task) => task.recordId === taskC)?.sprintIds).toEqual([]);

    const updatedSettings = await built.app.inject({
      method: "PATCH",
      url: `/api/databases/${databaseId}/sprints/settings`,
      headers: headers(owner),
      payload: { incompleteAction: "backlog", durationWeeks: 2 },
    });
    expect(updatedSettings.statusCode, updatedSettings.body).toBe(200);
    expect((updatedSettings.json() as { sprintConfig: Record<string, unknown> }).sprintConfig).toMatchObject({
      incompleteAction: "backlog",
      durationWeeks: 2,
    });
    const backlogComplete = await built.app.inject({
      method: "POST",
      url: `/api/databases/${databaseId}/sprints/complete`,
      headers: headers(owner),
    });
    expect(backlogComplete.statusCode, backlogComplete.body).toBe(200);
    const backlogBody = backlogComplete.json() as typeof completedBody;
    expect(backlogBody.movedToBacklog).toBe(1);
    expect(backlogBody.movedToNext).toBe(0);
    const afterBacklog = await built.app.inject({
      method: "GET",
      url: `/api/databases/${databaseId}/sprints`,
      headers: { cookie: owner.cookie },
    });
    expect((afterBacklog.json() as typeof boardBody).tasks.find((task) => task.recordId === taskA)?.sprintIds).toEqual(
      [],
    );

    const disabled = await built.app.inject({
      method: "DELETE",
      url: `/api/databases/${databaseId}/sprints`,
      headers: headers(owner),
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    const afterDisable = await built.app.inject({
      method: "GET",
      url: `/api/databases/${databaseId}/sprints`,
      headers: { cookie: owner.cookie },
    });
    expect((afterDisable.json() as { enabled: boolean }).enabled).toBe(false);
    const databaseAfterDisable = await built.app.inject({
      method: "GET",
      url: `/api/databases/${databaseId}`,
      headers: { cookie: owner.cookie },
    });
    const dbBundle = databaseAfterDisable.json() as {
      database: {
        database: { sprintConfig: unknown };
        dataSources: Array<{ properties: Array<{ name: string; type: string }> }>;
      };
    };
    expect(dbBundle.database.database.sprintConfig).toBeNull();
    expect(dbBundle.database.dataSources[0]?.properties.some((property) => property.name === "Sprint")).toBe(false);
    const sprintDatabaseGone = await built.app.inject({
      method: "GET",
      url: `/api/databases/${enabledBody.sprintConfig.sprintDatabaseId}`,
      headers: { cookie: owner.cookie },
    });
    expect(sprintDatabaseGone.statusCode).toBe(404);
  });
});
