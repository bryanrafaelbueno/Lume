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
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function createWorkspace(session: { cookie: string; csrf: string }, name: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers: headers(session),
    payload: { name },
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { workspace: { id: string } }).workspace;
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "merge-csv-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Database Merge with CSV", () => {
  it("appends rows, maps existing properties, converts values and creates new properties", async () => {
    const stamp = Date.now();
    const owner = await register(`merge-owner-${stamp}@example.com`, "Merge Owner");
    const workspace = await createWorkspace(owner, "Merge Workspace");
    const databaseResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/databases`,
      headers: headers(owner),
      payload: {
        name: "Merge Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Score", type: "number" },
          { name: "Due", type: "date" },
          { name: "Done", type: "checkbox" },
          { name: "Notes", type: "rich_text" },
          { name: "Email", type: "email" },
          { name: "Website", type: "url" },
          { name: "Tags", type: "multi_select", config: { options: [] } },
          {
            name: "Status",
            type: "select",
            config: {
              options: [
                { value: "In progress", color: "blue" },
                { value: "Done", color: "green" },
              ],
            },
          },
          { name: "Formula", type: "formula", config: { expression: 'prop("Score") * 2' } },
        ],
      },
    });
    expect(databaseResponse.statusCode, databaseResponse.body).toBe(201);
    const databaseBody = databaseResponse.json() as {
      database: {
        database: { id: string };
        pageId: string;
        dataSources: Array<{ id: string; properties: Array<{ name: string; type: string }> }>;
        views: Array<{ id: string; config: Record<string, unknown> }>;
      };
    };
    const databaseId = databaseBody.database.database.id;
    const pageId = databaseBody.database.pageId;
    const dataSourceId = databaseBody.database.dataSources[0]!.id;
    const viewId = databaseBody.database.views[0]!.id;

    const existing = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/records`,
      headers: headers(owner),
      payload: { properties: { Name: "Existing row", Score: 1 } },
    });
    expect(existing.statusCode, existing.body).toBe(201);

    const csv = [
      "Name,Score,Due,Done,Notes,Email,Website,Tags,Status,Priority,Estimate,Skipped",
      "Alpha,7.5,12/25/2026,true,First merged,alpha@example.com,https://example.com/alpha,one;two,In progress,High,5,drop",
      "Beta,9,2026-12-26,false,Second merged,beta@example.com,https://example.com/beta,three,Done,Low,,drop",
    ].join("\n");
    const merge = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/merge-csv`,
      headers: headers(owner),
      payload: {
        csv,
        columns: [
          { column: "Name", action: "existing", propertyName: "Name" },
          { column: "Score", action: "existing", propertyName: "Score" },
          { column: "Due", action: "existing", propertyName: "Due" },
          { column: "Done", action: "existing", propertyName: "Done" },
          { column: "Notes", action: "existing", propertyName: "Notes" },
          { column: "Email", action: "existing", propertyName: "Email" },
          { column: "Website", action: "existing", propertyName: "Website" },
          { column: "Tags", action: "existing", propertyName: "Tags" },
          { column: "Status", action: "existing", propertyName: "Status" },
          { column: "Priority", action: "create", propertyName: "Priority", type: "rich_text" },
          { column: "Estimate", action: "create", propertyName: "Estimate", type: "number" },
          { column: "Skipped", action: "skip" },
        ],
      },
    });
    expect(merge.statusCode, merge.body).toBe(200);
    expect(merge.json()).toMatchObject({
      merged: 2,
      createdProperties: ["Priority", "Estimate"],
      skippedColumns: ["Skipped"],
    });

    const bundleResponse = await built.app.inject({
      method: "GET",
      url: `/api/databases/${databaseId}`,
      headers: headers(owner),
    });
    expect(bundleResponse.statusCode, bundleResponse.body).toBe(200);
    const bundle = bundleResponse.json() as {
      database: {
        dataSources: Array<{ properties: Array<{ name: string; type: string }> }>;
        views: Array<{ id: string; config: { visibleProperties?: string[] } }>;
      };
    };
    const properties = bundle.database.dataSources[0]!.properties;
    expect(properties.find((property) => property.name === "Priority")?.type).toBe("rich_text");
    expect(properties.find((property) => property.name === "Estimate")?.type).toBe("number");
    expect(properties.some((property) => property.name === "Skipped")).toBe(false);
    const tableView = bundle.database.views.find((view) => view.id === viewId);
    expect(tableView?.config.visibleProperties).toEqual(expect.arrayContaining(["Priority", "Estimate"]));

    const recordsResponse = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${dataSourceId}/records?limit=100`,
      headers: headers(owner),
    });
    expect(recordsResponse.statusCode, recordsResponse.body).toBe(200);
    const records = (
      recordsResponse.json() as {
        records: Array<{ id: string; rawProperties: Record<string, unknown> }>;
      }
    ).records;
    expect(records).toHaveLength(3);
    const existingRecord = records.find((record) => record.rawProperties.Name === "Existing row");
    expect(existingRecord?.rawProperties.Score).toBe(1);
    const alpha = records.find((record) => record.rawProperties.Name === "Alpha");
    expect(alpha?.rawProperties).toMatchObject({
      Score: 7.5,
      Due: "2026-12-25",
      Done: true,
      Notes: "First merged",
      Email: "alpha@example.com",
      Website: "https://example.com/alpha",
      Tags: ["one", "two"],
      Status: "In progress",
      Priority: "High",
      Estimate: 5,
    });
    const beta = records.find((record) => record.rawProperties.Name === "Beta");
    expect(beta?.rawProperties).toMatchObject({
      Score: 9,
      Due: "2026-12-26",
      Done: false,
      Notes: "Second merged",
      Tags: ["three"],
      Status: "Done",
      Priority: "Low",
    });
    expect(pageId).toBeTruthy();
  });

  it("validates mappings and rows before creating any records", async () => {
    const stamp = Date.now();
    const owner = await register(`merge-invalid-${stamp}@example.com`, "Merge Invalid");
    const workspace = await createWorkspace(owner, "Merge Validation Workspace");
    const databaseResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/databases`,
      headers: headers(owner),
      payload: {
        name: "Validation Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Score", type: "number" },
          { name: "Formula", type: "formula", config: { expression: 'prop("Score") + 1' } },
        ],
      },
    });
    expect(databaseResponse.statusCode, databaseResponse.body).toBe(201);
    const databaseBody = databaseResponse.json() as {
      database: { dataSources: Array<{ id: string }>; views: Array<{ id: string }> };
    };
    const dataSourceId = databaseBody.database.dataSources[0]!.id;
    const viewId = databaseBody.database.views[0]!.id;

    const cases: Array<{ payload: Record<string, unknown>; status: number; message: string }> = [
      {
        payload: {
          csv: "Name,Score\nAlpha,1",
          columns: [
            { column: "Name", action: "skip" },
            { column: "Score", action: "existing", propertyName: "Score" },
          ],
        },
        status: 400,
        message: 'Map a CSV column to the title property "Name"',
      },
      {
        payload: {
          csv: "Name\nAlpha",
          columns: [
            { column: "Name", action: "existing", propertyName: "Name" },
            { column: "Missing", action: "skip" },
          ],
        },
        status: 400,
        message: "Unknown CSV column: Missing",
      },
      {
        payload: {
          csv: "Name,Score\nAlpha,1",
          columns: [
            { column: "Name", action: "existing", propertyName: "Name" },
            { column: "Score", action: "existing", propertyName: "Name" },
          ],
        },
        status: 400,
        message: 'Property "Name" is mapped more than once',
      },
      {
        payload: {
          csv: "Name,Formula\nAlpha,2",
          columns: [
            { column: "Name", action: "existing", propertyName: "Name" },
            { column: "Formula", action: "existing", propertyName: "Formula" },
          ],
        },
        status: 400,
        message: 'Property "Formula" (formula) cannot receive CSV values',
      },
      {
        payload: {
          csv: "Name,Score\nAlpha,not-a-number",
          columns: [
            { column: "Name", action: "existing", propertyName: "Name" },
            { column: "Score", action: "existing", propertyName: "Score" },
          ],
        },
        status: 400,
        message: 'Row 2, column "Score"',
      },
      {
        payload: {
          csv: "Name\nAlpha",
          columns: [{ column: "Name", action: "create", propertyName: "Name", type: "rich_text" }],
        },
        status: 409,
        message: 'A property named "Name" already exists',
      },
      {
        payload: {
          csv: 'Name,Score\n"Alpha,1',
          columns: [
            { column: "Name", action: "existing", propertyName: "Name" },
            { column: "Score", action: "existing", propertyName: "Score" },
          ],
        },
        status: 400,
        message: "Invalid CSV",
      },
      {
        payload: {
          csv: "Name,Score\n",
          columns: [
            { column: "Name", action: "existing", propertyName: "Name" },
            { column: "Score", action: "existing", propertyName: "Score" },
          ],
        },
        status: 400,
        message: "CSV has no data rows",
      },
    ];
    for (const testCase of cases) {
      const response = await built.app.inject({
        method: "POST",
        url: `/api/data-sources/${dataSourceId}/merge-csv`,
        headers: headers(owner),
        payload: testCase.payload,
      });
      expect(response.statusCode, `${testCase.message}: ${response.body}`).toBe(testCase.status);
      const detail = (response.json() as { detail?: string }).detail ?? response.body;
      expect(detail).toContain(testCase.message);
    }
    const viewQuery = await built.app.inject({
      method: "GET",
      url: `/api/views/${viewId}/query?limit=100`,
      headers: headers(owner),
    });
    expect(viewQuery.statusCode, viewQuery.body).toBe(200);
    expect((viewQuery.json() as { records: unknown[] }).records).toHaveLength(0);
  });

  it("requires edit access for merges and full access to create properties, and respects database locks", async () => {
    const stamp = Date.now();
    const owner = await register(`merge-perm-owner-${stamp}@example.com`, "Merge Perm Owner");
    const editor = await register(`merge-perm-editor-${stamp}@example.com`, "Merge Perm Editor");
    const viewer = await register(`merge-perm-viewer-${stamp}@example.com`, "Merge Perm Viewer");
    const workspace = await createWorkspace(owner, "Merge Permissions Workspace");
    for (const user of [editor, viewer]) {
      const invite = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/invitations`,
        headers: headers(owner),
        payload: { email: user.email, role: "member" },
      });
      expect(invite.statusCode, invite.body).toBe(201);
      const accept = await built.app.inject({
        method: "POST",
        url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
        headers: headers(user),
        payload: {},
      });
      expect(accept.statusCode, accept.body).toBe(200);
    }
    const databaseResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/databases`,
      headers: headers(owner),
      payload: {
        name: "Permissions Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Score", type: "number" },
        ],
      },
    });
    expect(databaseResponse.statusCode, databaseResponse.body).toBe(201);
    const databaseBody = databaseResponse.json() as {
      database: { pageId: string; dataSources: Array<{ id: string }> };
    };
    const pageId = databaseBody.database.pageId;
    const dataSourceId = databaseBody.database.dataSources[0]!.id;
    const access = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: {
        entries: [
          { principalKind: "user", principalId: editor.userId, level: "edit" },
          { principalKind: "user", principalId: viewer.userId, level: "view" },
        ],
      },
    });
    expect(access.statusCode, access.body).toBe(200);

    const existingOnly = {
      csv: "Name,Score\nAlpha,4",
      columns: [
        { column: "Name", action: "existing", propertyName: "Name" },
        { column: "Score", action: "existing", propertyName: "Score" },
      ],
    };
    const viewerMerge = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/merge-csv`,
      headers: headers(viewer),
      payload: existingOnly,
    });
    expect(viewerMerge.statusCode).toBe(403);

    const editorCreate = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/merge-csv`,
      headers: headers(editor),
      payload: {
        csv: "Name,NewColumn\nAlpha,Extra",
        columns: [
          { column: "Name", action: "existing", propertyName: "Name" },
          { column: "NewColumn", action: "create", propertyName: "NewColumn", type: "rich_text" },
        ],
      },
    });
    expect(editorCreate.statusCode).toBe(403);

    const editorMerge = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/merge-csv`,
      headers: headers(editor),
      payload: existingOnly,
    });
    expect(editorMerge.statusCode, editorMerge.body).toBe(200);
    expect(editorMerge.json()).toMatchObject({ merged: 1 });

    const lock = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/lock`,
      headers: headers(owner),
      payload: {},
    });
    expect(lock.statusCode, lock.body).toBe(200);
    const lockedMerge = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/merge-csv`,
      headers: headers(owner),
      payload: { ...existingOnly, csv: "Name,Score\nBeta,5" },
    });
    expect(lockedMerge.statusCode).toBe(403);
    const unlock = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/unlock`,
      headers: headers(owner),
      payload: {},
    });
    expect(unlock.statusCode, unlock.body).toBe(200);
  });
});
