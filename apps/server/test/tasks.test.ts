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
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "tasks-test-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Task databases and My tasks", () => {
  it("maps task properties, aggregates assigned tasks, updates status and supports undo", async () => {
    const stamp = Date.now();
    const owner = await register(`tasks-owner-${stamp}@example.com`, "Tasks Owner");
    const outsider = await register(`tasks-outsider-${stamp}@example.com`, "Tasks Outsider");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Tasks Workspace" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;
    const parent = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Task Parent" },
    });
    const parentId = (parent.json() as { page: { id: string } }).page.id;
    const databaseResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: headers(owner),
      payload: {
        name: "Team Tasks",
        parentPageId: parentId,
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
    expect(databaseResponse.statusCode, databaseResponse.body).toBe(201);
    const databaseBody = databaseResponse.json() as {
      database: { database: { id: string }; dataSources: Array<{ id: string }> };
    };
    const databaseId = databaseBody.database.database.id;
    const dataSourceId = databaseBody.database.dataSources[0]!.id;

    const invalidTitle = await built.app.inject({
      method: "PUT",
      url: `/api/databases/${databaseId}/task-config`,
      headers: headers(owner),
      payload: { statusProperty: "Name", assigneeProperty: "Assignee", dueProperty: "Due" },
    });
    expect(invalidTitle.statusCode).toBe(400);
    const invalidTypes = await built.app.inject({
      method: "PUT",
      url: `/api/databases/${databaseId}/task-config`,
      headers: headers(owner),
      payload: { statusProperty: "Status", assigneeProperty: "Due", dueProperty: "Due" },
    });
    expect(invalidTypes.statusCode).toBe(400);
    const outsiderConfig = await built.app.inject({
      method: "PUT",
      url: `/api/databases/${databaseId}/task-config`,
      headers: headers(outsider),
      payload: { statusProperty: "Status", assigneeProperty: "Assignee", dueProperty: "Due" },
    });
    expect([403, 404]).toContain(outsiderConfig.statusCode);

    const configured = await built.app.inject({
      method: "PUT",
      url: `/api/databases/${databaseId}/task-config`,
      headers: headers(owner),
      payload: { statusProperty: "Status", assigneeProperty: "Assignee", dueProperty: "Due" },
    });
    expect(configured.statusCode, configured.body).toBe(200);
    expect((configured.json() as { taskConfig: Record<string, string> }).taskConfig).toEqual({
      statusProperty: "Status",
      assigneeProperty: "Assignee",
      dueProperty: "Due",
    });
    const databaseDetail = await built.app.inject({
      method: "GET",
      url: `/api/databases/${databaseId}`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (databaseDetail.json() as { database: { database: { taskConfig: Record<string, string> } } }).database.database
        .taskConfig,
    ).toEqual({ statusProperty: "Status", assigneeProperty: "Assignee", dueProperty: "Due" });

    const mine = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/records`,
      headers: headers(owner),
      payload: {
        properties: { Name: "Ship task view", Status: "To do", Assignee: [owner.userId], Due: "2026-12-20" },
      },
    });
    expect(mine.statusCode, mine.body).toBe(201);
    const myRecordId = (mine.json() as { record: { id: string } }).record.id;
    const other = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/records`,
      headers: headers(owner),
      payload: {
        properties: { Name: "Someone else's task", Status: "To do", Assignee: ["usr_someone_else"], Due: "2026-12-21" },
      },
    });
    expect(other.statusCode, other.body).toBe(201);

    const myTasks = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/my-tasks`,
      headers: { cookie: owner.cookie },
    });
    expect(myTasks.statusCode, myTasks.body).toBe(200);
    const body = myTasks.json() as {
      tasks: Array<{
        recordId: string;
        title: string;
        status: unknown;
        dueDate: string | null;
        done: boolean;
        databaseId: string;
        databaseName: string;
      }>;
      databases: Array<{
        id: string;
        statusProperty: { name: string; options: unknown } | null;
        dueProperty: string | null;
      }>;
    };
    expect(body.tasks).toHaveLength(1);
    expect(body.tasks[0]).toMatchObject({
      recordId: myRecordId,
      title: "Ship task view",
      status: "To do",
      dueDate: "2026-12-20",
      done: false,
      databaseId,
      databaseName: "Team Tasks",
    });
    expect(body.databases).toHaveLength(1);
    expect(body.databases[0]?.statusProperty?.name).toBe("Status");
    expect(body.databases[0]?.dueProperty).toBe("Due");

    const markDone = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${myRecordId}`,
      headers: headers(owner),
      payload: { properties: { Status: "Done" } },
    });
    expect(markDone.statusCode, markDone.body).toBe(200);
    const afterDone = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/my-tasks`,
      headers: { cookie: owner.cookie },
    });
    expect((afterDone.json() as typeof body).tasks[0]?.done).toBe(true);

    const outsiderTasks = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/my-tasks`,
      headers: { cookie: outsider.cookie },
    });
    expect(outsiderTasks.statusCode).toBe(404);

    const removed = await built.app.inject({
      method: "DELETE",
      url: `/api/databases/${databaseId}/task-config`,
      headers: headers(owner),
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const afterUndo = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/my-tasks`,
      headers: { cookie: owner.cookie },
    });
    const afterUndoBody = afterUndo.json() as typeof body;
    expect(afterUndoBody.tasks).toHaveLength(0);
    expect(afterUndoBody.databases).toHaveLength(0);
  });
});
