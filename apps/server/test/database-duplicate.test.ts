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
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "database-duplicate-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Database duplication", () => {
  it("duplicates structure, views, templates and records with content and remaps internal references", async () => {
    const stamp = Date.now();
    const owner = await register(`dup-owner-${stamp}@example.com`, "Duplicate Owner");
    const workspace = await createWorkspace(owner, "Duplicate Workspace");
    const parentResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Parent page", text: "Parent content" },
    });
    expect(parentResponse.statusCode, parentResponse.body).toBe(201);
    const parentPageId = (parentResponse.json() as { page: { id: string } }).page.id;

    const databaseResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/databases`,
      headers: headers(owner),
      payload: {
        name: "Source Database",
        parentPageId,
        properties: [
          { name: "Name", type: "title" },
          { name: "Score", type: "number" },
          {
            name: "Status",
            type: "select",
            config: {
              options: [
                { value: "Open", color: "blue" },
                { value: "Done", color: "green" },
              ],
            },
          },
          { name: "Tags", type: "multi_select", config: { options: [] } },
          { name: "Notes", type: "rich_text" },
          { name: "Formula", type: "formula", config: { expression: 'prop("Score") * 2' } },
        ],
      },
    });
    expect(databaseResponse.statusCode, databaseResponse.body).toBe(201);
    const databaseBody = databaseResponse.json() as {
      database: {
        database: { id: string };
        pageId: string;
        dataSources: Array<{ id: string }>;
        views: Array<{ id: string }>;
      };
    };
    const sourceDatabaseId = databaseBody.database.database.id;
    const sourcePageId = databaseBody.database.pageId;
    const sourceDataSourceId = databaseBody.database.dataSources[0]!.id;
    const sourceViewId = databaseBody.database.views[0]!.id;

    const description = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${sourcePageId}`,
      headers: headers(owner),
      payload: { layout: { description: "Original description" } },
    });
    expect(description.statusCode, description.body).toBe(200);
    const relationProperty = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${sourceDataSourceId}/properties`,
      headers: headers(owner),
      payload: { name: "Related", type: "relation", config: { dataSourceId: sourceDataSourceId } },
    });
    expect(relationProperty.statusCode, relationProperty.body).toBe(201);
    const boardView = await built.app.inject({
      method: "POST",
      url: `/api/databases/${sourceDatabaseId}/views`,
      headers: headers(owner),
      payload: {
        name: "Status board",
        type: "board",
        dataSourceId: sourceDataSourceId,
        config: { boardGroupProperty: "Status" },
      },
    });
    expect(boardView.statusCode, boardView.body).toBe(201);

    const template = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${sourceDataSourceId}/templates`,
      headers: headers(owner),
      payload: {
        name: "Template one",
        isDefault: true,
        properties: { Status: "Open", Tags: ["template"] },
        blocks: [{ type: "paragraph", richText: [{ text: "Template guidance body" }] }],
      },
    });
    expect(template.statusCode, template.body).toBe(201);

    const secondRecord = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${sourceDataSourceId}/records`,
      headers: headers(owner),
      payload: { properties: { Name: "Second", Score: 7, Status: "Done", Tags: ["b"] } },
    });
    expect(secondRecord.statusCode, secondRecord.body).toBe(201);
    const secondRecordId = (secondRecord.json() as { record: { id: string } }).record.id;
    const firstRecord = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${sourceDataSourceId}/records`,
      headers: headers(owner),
      payload: {
        properties: {
          Name: "First",
          Score: 5,
          Status: "Open",
          Tags: ["a", "b"],
          Notes: "First notes",
          Related: [secondRecordId],
        },
      },
    });
    expect(firstRecord.statusCode, firstRecord.body).toBe(201);
    const firstRecordBody = firstRecord.json() as { record: { id: string; pageId: string } };
    const firstRecordId = firstRecordBody.record.id;
    const firstPageId = firstRecordBody.record.pageId;
    const block = await built.app.inject({
      method: "POST",
      url: `/api/pages/${firstPageId}/blocks`,
      headers: headers(owner),
      payload: { type: "paragraph", richText: [{ text: "Record page content" }] },
    });
    expect(block.statusCode, block.body).toBe(201);
    const dependency = await built.app.inject({
      method: "POST",
      url: `/api/records/${firstRecordId}/dependencies`,
      headers: headers(owner),
      payload: { dependsOnRecordId: secondRecordId },
    });
    expect(dependency.statusCode, dependency.body).toBe(201);

    const duplicate = await built.app.inject({
      method: "POST",
      url: `/api/databases/${sourceDatabaseId}/duplicate`,
      headers: headers(owner),
      payload: { name: "Copied Database", withContent: true },
    });
    expect(duplicate.statusCode, duplicate.body).toBe(201);
    const duplicateBody = duplicate.json() as {
      database: {
        database: { id: string; name: string; pageId: string };
        pageId: string;
        dataSources: Array<{
          id: string;
          properties: Array<{ id: string; name: string; type: string; config: Record<string, unknown> }>;
        }>;
        views: Array<{ id: string; dataSourceId: string | null; name: string; type: string }>;
      };
    };
    const newDatabaseId = duplicateBody.database.database.id;
    const newPageId = duplicateBody.database.pageId;
    const newDataSource = duplicateBody.database.dataSources[0]!;
    expect(newDatabaseId).not.toBe(sourceDatabaseId);
    expect(newPageId).not.toBe(sourcePageId);
    expect(newDataSource.id).not.toBe(sourceDataSourceId);
    expect(duplicateBody.database.database.name).toBe("Copied Database");
    expect(newDataSource.properties.map((property) => property.name)).toEqual([
      "Name",
      "Score",
      "Status",
      "Tags",
      "Notes",
      "Formula",
      "Related",
    ]);
    expect(newDataSource.properties.find((property) => property.name === "Formula")?.config.expression).toBe(
      'prop("Score") * 2',
    );
    expect(newDataSource.properties.find((property) => property.name === "Related")?.config.dataSourceId).toBe(
      newDataSource.id,
    );
    expect(duplicateBody.database.views.map((view) => view.name)).toEqual(["Table", "Status board"]);
    expect(duplicateBody.database.views.every((view) => view.dataSourceId === newDataSource.id)).toBe(true);
    expect(duplicateBody.database.views.some((view) => view.id === sourceViewId)).toBe(false);

    const newPage = await built.app.inject({
      method: "GET",
      url: `/api/pages/${newPageId}`,
      headers: headers(owner),
    });
    expect(newPage.statusCode, newPage.body).toBe(200);
    const newPageBody = newPage.json() as {
      page: { parentId: string | null; layout: Record<string, unknown> };
    };
    expect(newPageBody.page.parentId).toBe(parentPageId);
    expect(newPageBody.page.layout).toMatchObject({
      type: "database",
      databaseId: newDatabaseId,
      description: "Original description",
    });

    const newRecordsResponse = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${newDataSource.id}/records?limit=100`,
      headers: headers(owner),
    });
    expect(newRecordsResponse.statusCode, newRecordsResponse.body).toBe(200);
    const newRecords = (
      newRecordsResponse.json() as {
        records: Array<{ id: string; pageId: string; rawProperties: Record<string, unknown> }>;
      }
    ).records;
    expect(newRecords).toHaveLength(2);
    const newFirst = newRecords.find((record) => record.rawProperties.Name === "First");
    const newSecond = newRecords.find((record) => record.rawProperties.Name === "Second");
    expect(newFirst?.rawProperties).toMatchObject({
      Score: 5,
      Status: "Open",
      Tags: ["a", "b"],
      Notes: "First notes",
    });
    expect(newFirst?.id).not.toBe(firstRecordId);
    expect(newSecond?.id).not.toBe(secondRecordId);
    expect(newFirst?.rawProperties.Related).toEqual([newSecond?.id]);

    const newFirstPage = await built.app.inject({
      method: "GET",
      url: `/api/pages/${newFirst!.pageId}`,
      headers: headers(owner),
    });
    expect(newFirstPage.statusCode, newFirstPage.body).toBe(200);
    const newFirstBlocks = (newFirstPage.json() as { blocks: Array<{ type: string; rich_text?: unknown }> }).blocks;
    expect(JSON.stringify(newFirstBlocks)).toContain("Record page content");

    const newDependencies = await built.app.inject({
      method: "GET",
      url: `/api/records/${newFirst!.id}/dependencies`,
      headers: headers(owner),
    });
    expect(newDependencies.statusCode, newDependencies.body).toBe(200);
    const dependenciesBody = newDependencies.json() as {
      blockedBy: Array<{ id: string }>;
      blocking: Array<{ id: string }>;
    };
    expect(dependenciesBody.blockedBy.map((item) => item.id)).toEqual([newSecond?.id]);

    const templatesResponse = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${newDataSource.id}/records?templates=true`,
      headers: headers(owner),
    });
    expect(templatesResponse.statusCode, templatesResponse.body).toBe(200);
    const templates = (
      templatesResponse.json() as {
        templates: Array<{ name: string; isDefault: boolean; properties: Record<string, unknown>; pageId: string }>;
      }
    ).templates;
    expect(templates).toHaveLength(1);
    expect(templates[0]).toMatchObject({
      name: "Template one",
      isDefault: true,
      properties: { Status: "Open", Tags: ["template"] },
    });
    const templatePage = await built.app.inject({
      method: "GET",
      url: `/api/pages/${templates[0]!.pageId}`,
      headers: headers(owner),
    });
    expect(templatePage.statusCode, templatePage.body).toBe(200);
    expect(JSON.stringify((templatePage.json() as { blocks: unknown[] }).blocks)).toContain("Template guidance body");

    const sourceRecords = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${sourceDataSourceId}/records?limit=100`,
      headers: headers(owner),
    });
    expect((sourceRecords.json() as { records: unknown[] }).records).toHaveLength(2);
  });

  it("duplicates structure and templates without content and enforces permissions", async () => {
    const stamp = Date.now();
    const owner = await register(`dup-perm-owner-${stamp}@example.com`, "Dup Perm Owner");
    const editor = await register(`dup-perm-editor-${stamp}@example.com`, "Dup Perm Editor");
    const viewer = await register(`dup-perm-viewer-${stamp}@example.com`, "Dup Perm Viewer");
    const workspace = await createWorkspace(owner, "Duplicate Permissions Workspace");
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
        name: "Permission Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Score", type: "number" },
        ],
      },
    });
    expect(databaseResponse.statusCode, databaseResponse.body).toBe(201);
    const databaseBody = databaseResponse.json() as {
      database: { database: { id: string }; pageId: string; dataSources: Array<{ id: string }> };
    };
    const databaseId = databaseBody.database.database.id;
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
    const record = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/records`,
      headers: headers(owner),
      payload: { properties: { Name: "Existing", Score: 3 } },
    });
    expect(record.statusCode, record.body).toBe(201);
    const template = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/templates`,
      headers: headers(owner),
      payload: { name: "Setup template", properties: { Score: 1 } },
    });
    expect(template.statusCode, template.body).toBe(201);

    const viewerDuplicate = await built.app.inject({
      method: "POST",
      url: `/api/databases/${databaseId}/duplicate`,
      headers: headers(viewer),
      payload: { withContent: false },
    });
    expect(viewerDuplicate.statusCode).toBe(403);

    const structureOnly = await built.app.inject({
      method: "POST",
      url: `/api/databases/${databaseId}/duplicate`,
      headers: headers(editor),
      payload: { name: "Structure copy", withContent: false },
    });
    expect(structureOnly.statusCode, structureOnly.body).toBe(201);
    const structureBody = structureOnly.json() as {
      database: {
        database: { id: string; name: string };
        dataSources: Array<{ id: string; properties: Array<{ name: string }> }>;
      };
    };
    expect(structureBody.database.database.name).toBe("Structure copy");
    expect(structureBody.database.dataSources[0]!.properties.map((property) => property.name)).toEqual([
      "Name",
      "Score",
    ]);
    const recordsResponse = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${structureBody.database.dataSources[0]!.id}/records?limit=100`,
      headers: headers(editor),
    });
    expect(recordsResponse.statusCode, recordsResponse.body).toBe(200);
    expect((recordsResponse.json() as { records: unknown[] }).records).toHaveLength(0);
    const templatesResponse = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${structureBody.database.dataSources[0]!.id}/records?templates=true`,
      headers: headers(editor),
    });
    expect(templatesResponse.statusCode, templatesResponse.body).toBe(200);
    expect((templatesResponse.json() as { templates: unknown[] }).templates).toHaveLength(1);
  });
});
