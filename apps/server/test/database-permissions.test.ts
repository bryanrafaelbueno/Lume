import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "database-permissions-secret", mailProvider: "none", aiProvider: "none" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function register(prefix: string, name: string) {
  const stamp = Date.now();
  const email = `${prefix}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`;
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

async function setupWorkspace(prefix: string) {
  const owner = await register(`${prefix}-owner`, "Permissions Owner");
  const member = await register(`${prefix}-member`, "Permissions Member");
  const ws = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers: headers(owner),
    payload: { name: `Permissions WS ${prefix} ${Date.now()}` },
  });
  expect(ws.statusCode, ws.body).toBe(201);
  const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
  const invite = await built.app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/invitations`,
    headers: headers(owner),
    payload: { email: member.email, role: "member" },
  });
  expect(invite.statusCode, invite.body).toBe(201);
  const accepted = await built.app.inject({
    method: "POST",
    url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
    headers: headers(member),
  });
  expect(accepted.statusCode, accepted.body).toBe(200);
  return { owner, member, workspaceId };
}

async function createDatabase(
  owner: { cookie: string; csrf: string },
  workspaceId: string,
  name: string,
  properties: Array<{ name: string; type: string; config?: Record<string, unknown> }>,
) {
  const response = await built.app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/databases`,
    headers: headers(owner),
    payload: { name, properties },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as {
    database: {
      database: { id: string };
      dataSources: Array<{ id: string; properties: Array<{ id: string; name: string }> }>;
      views: Array<{ id: string; type: string }>;
    };
  };
  const dataSource = body.database.dataSources[0]!;
  const tableView = body.database.views.find((view) => view.type === "table") ?? body.database.views[0]!;
  return {
    databaseId: body.database.database.id,
    dataSourceId: dataSource.id,
    viewId: tableView.id,
    properties: dataSource.properties,
  };
}

async function setDatabasePermission(
  owner: { cookie: string; csrf: string },
  databaseId: string,
  payload: { principalKind: "user" | "group"; principalId: string; level: string; canCreatePages?: boolean },
) {
  return built.app.inject({
    method: "PUT",
    url: `/api/databases/${databaseId}/permissions`,
    headers: headers(owner),
    payload,
  });
}

describe("Database granular permissions", () => {
  it("grants Can view/Can create, Can edit content and Full access levels and enforces capabilities", async () => {
    const { owner, member, workspaceId } = await setupWorkspace("dbperm");
    const db = await createDatabase(owner, workspaceId, "Permissions Database", [
      { name: "Name", type: "title" },
      { name: "Salary", type: "number" },
      { name: "Notes", type: "rich_text" },
      { name: "Owner", type: "people" },
    ]);

    const initial = await built.app.inject({
      method: "GET",
      url: `/api/databases/${db.databaseId}`,
      headers: headers(member),
    });
    expect(initial.statusCode).toBe(404);
    const ownerRecord = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${db.dataSourceId}/records`,
      headers: headers(owner),
      payload: { properties: { Name: "Owner seed row", Salary: 100 } },
    });
    expect(ownerRecord.statusCode, ownerRecord.body).toBe(201);
    const ownerRecordId = (ownerRecord.json() as { record: { id: string } }).record.id;

    const invalidUser = await setDatabasePermission(owner, db.databaseId, {
      principalKind: "user",
      principalId: "usr_missing",
      level: "view",
    });
    expect(invalidUser.statusCode).toBe(400);

    const viewCreate = await setDatabasePermission(owner, db.databaseId, {
      principalKind: "user",
      principalId: member.userId,
      level: "view",
      canCreatePages: true,
    });
    expect(viewCreate.statusCode, viewCreate.body).toBe(200);
    const memberView = await built.app.inject({
      method: "GET",
      url: `/api/databases/${db.databaseId}`,
      headers: headers(member),
    });
    expect(memberView.statusCode, memberView.body).toBe(200);
    expect(memberView.json()).toMatchObject({
      accessLevel: "view",
      capabilities: { canEditContent: false, canEditStructure: false, canCreate: true },
    });

    const created = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${db.dataSourceId}/records`,
      headers: headers(member),
      payload: { properties: { Name: "Created by viewer", Salary: 10 } },
    });
    expect(created.statusCode, created.body).toBe(201);
    const createdRecordId = (created.json() as { record: { id: string } }).record.id;

    const viewerPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${ownerRecordId}`,
      headers: headers(member),
      payload: { properties: { Name: "Changed by viewer" } },
    });
    expect(viewerPatch.statusCode).toBe(403);

    const viewerView = await built.app.inject({
      method: "POST",
      url: `/api/databases/${db.databaseId}/views`,
      headers: headers(member),
      payload: { type: "board", name: "Viewer board" },
    });
    expect(viewerView.statusCode).toBe(403);

    const editContent = await setDatabasePermission(owner, db.databaseId, {
      principalKind: "user",
      principalId: member.userId,
      level: "edit",
    });
    expect(editContent.statusCode, editContent.body).toBe(200);
    const memberEdit = await built.app.inject({
      method: "GET",
      url: `/api/databases/${db.databaseId}`,
      headers: headers(member),
    });
    expect(memberEdit.json()).toMatchObject({
      accessLevel: "edit",
      capabilities: { canEditContent: true, canEditStructure: false, canCreate: true },
    });
    const edited = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${ownerRecordId}`,
      headers: headers(member),
      payload: { properties: { Name: "Edited by content editor", Salary: 20 } },
    });
    expect(edited.statusCode, edited.body).toBe(200);
    const renameDb = await built.app.inject({
      method: "PATCH",
      url: `/api/databases/${db.databaseId}`,
      headers: headers(member),
      payload: { name: "Should not rename" },
    });
    expect(renameDb.statusCode).toBe(403);

    const fullAccess = await setDatabasePermission(owner, db.databaseId, {
      principalKind: "user",
      principalId: member.userId,
      level: "full",
    });
    expect(fullAccess.statusCode, fullAccess.body).toBe(200);
    const memberFull = await built.app.inject({
      method: "GET",
      url: `/api/databases/${db.databaseId}`,
      headers: headers(member),
    });
    expect(memberFull.json()).toMatchObject({
      accessLevel: "full",
      capabilities: { canEditContent: true, canEditStructure: true, canCreate: true },
    });
    const renamed = await built.app.inject({
      method: "PATCH",
      url: `/api/databases/${db.databaseId}`,
      headers: headers(member),
      payload: { name: "Renamed by full access" },
    });
    expect(renamed.statusCode, renamed.body).toBe(200);

    const list = await built.app.inject({
      method: "GET",
      url: `/api/databases/${db.databaseId}/permissions`,
      headers: headers(owner),
    });
    expect(list.statusCode, list.body).toBe(200);
    const listBody = list.json() as {
      canManage: boolean;
      permissions: Array<{ id: string; principalId: string; level: string; canCreatePages: boolean }>;
    };
    expect(listBody.canManage).toBe(true);
    const permissionRow = listBody.permissions.find((row) => row.principalId === member.userId);
    expect(permissionRow).toMatchObject({ level: "full", canCreatePages: false });

    const removed = await built.app.inject({
      method: "DELETE",
      url: `/api/databases/${db.databaseId}/permissions/${permissionRow!.id}`,
      headers: headers(owner),
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const afterDelete = await built.app.inject({
      method: "GET",
      url: `/api/databases/${db.databaseId}`,
      headers: headers(member),
    });
    expect(afterDelete.statusCode).toBe(404);

    const audits = await built.ctx.db.query<{ action: string }>(
      "SELECT action FROM audit_logs WHERE workspace_id = $1 AND action LIKE 'database.permission_%'",
      [workspaceId],
    );
    expect(audits.rows.some((row) => row.action === "database.permission_updated")).toBe(true);
    expect(audits.rows.some((row) => row.action === "database.permission_removed")).toBe(true);
  });

  it("supports Can only create, row-level rules for people/created by and filters database rows", async () => {
    const { owner, member, workspaceId } = await setupWorkspace("dbrows");
    const db = await createDatabase(owner, workspaceId, "Row Permissions Database", [
      { name: "Name", type: "title" },
      { name: "Owner", type: "people" },
      { name: "Creator", type: "created_by" },
    ]);

    const assigned = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${db.dataSourceId}/records`,
      headers: headers(owner),
      payload: { properties: { Name: "Assigned to member", Owner: [member.userId] } },
    });
    expect(assigned.statusCode, assigned.body).toBe(201);
    const assignedId = (assigned.json() as { record: { id: string } }).record.id;
    const other = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${db.dataSourceId}/records`,
      headers: headers(owner),
      payload: { properties: { Name: "Private to owner", Owner: [] } },
    });
    expect(other.statusCode, other.body).toBe(201);
    const otherId = (other.json() as { record: { id: string } }).record.id;

    const ownerRule = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${db.dataSourceId}/access-rules`,
      headers: headers(owner),
      payload: { propertyId: "Owner", level: "edit" },
    });
    expect(ownerRule.statusCode, ownerRule.body).toBe(201);
    const ownerRuleId = (ownerRule.json() as { rule: { id: string } }).rule.id;

    const rowDatabase = await built.app.inject({
      method: "GET",
      url: `/api/databases/${db.databaseId}`,
      headers: headers(member),
    });
    expect(rowDatabase.statusCode, rowDatabase.body).toBe(200);
    expect(rowDatabase.json()).toMatchObject({
      accessLevel: "view",
      rowRestricted: true,
      capabilities: { canEditContent: false, canCreate: false },
    });

    const restrictedQuery = await built.app.inject({
      method: "GET",
      url: `/api/views/${db.viewId}/query`,
      headers: headers(member),
    });
    expect(restrictedQuery.statusCode, restrictedQuery.body).toBe(200);
    const restrictedBody = restrictedQuery.json() as {
      rowRestricted: boolean;
      records: Array<{ id: string }>;
    };
    expect(restrictedBody.rowRestricted).toBe(true);
    expect(restrictedBody.records.map((record) => record.id)).toEqual([assignedId]);

    const allowedPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${assignedId}`,
      headers: headers(member),
      payload: { properties: { Name: "Assigned edited by member" } },
    });
    expect(allowedPatch.statusCode, allowedPatch.body).toBe(200);
    const blockedPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${otherId}`,
      headers: headers(member),
      payload: { properties: { Name: "Should fail" } },
    });
    expect(blockedPatch.statusCode).toBe(404);

    const creatorRule = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${db.dataSourceId}/access-rules`,
      headers: headers(owner),
      payload: { propertyId: "Creator", level: "edit" },
    });
    expect(creatorRule.statusCode, creatorRule.body).toBe(201);
    const creatorRuleId = (creatorRule.json() as { rule: { id: string } }).rule.id;

    const onlyCreate = await setDatabasePermission(owner, db.databaseId, {
      principalKind: "user",
      principalId: member.userId,
      level: "none",
      canCreatePages: true,
    });
    expect(onlyCreate.statusCode, onlyCreate.body).toBe(200);

    const mine = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${db.dataSourceId}/records`,
      headers: headers(member),
      payload: { properties: { Name: "Created by member" } },
    });
    expect(mine.statusCode, mine.body).toBe(201);
    const mineId = (mine.json() as { record: { id: string } }).record.id;

    const combinedQuery = await built.app.inject({
      method: "GET",
      url: `/api/views/${db.viewId}/query`,
      headers: headers(member),
    });
    expect(combinedQuery.statusCode, combinedQuery.body).toBe(200);
    const combinedIds = (combinedQuery.json() as { records: Array<{ id: string }> }).records.map((record) => record.id);
    expect(combinedIds.sort()).toEqual([assignedId, mineId].sort());

    const minePatch = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${mineId}`,
      headers: headers(member),
      payload: { properties: { Name: "Created by member edited" } },
    });
    expect(minePatch.statusCode, minePatch.body).toBe(200);

    for (const ruleId of [ownerRuleId, creatorRuleId]) {
      const removed = await built.app.inject({
        method: "DELETE",
        url: `/api/data-sources/${db.dataSourceId}/access-rules/${ruleId}`,
        headers: headers(owner),
      });
      expect(removed.statusCode, removed.body).toBe(200);
    }
    const noView = await built.app.inject({
      method: "GET",
      url: `/api/databases/${db.databaseId}`,
      headers: headers(member),
    });
    expect(noView.statusCode).toBe(404);
    const stillCanCreate = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${db.dataSourceId}/records`,
      headers: headers(member),
      payload: { properties: { Name: "Another created while hidden" } },
    });
    expect(stillCanCreate.statusCode, stillCanCreate.body).toBe(201);
  });

  it("restricts property values and edits per column rule with full access bypass and audit", async () => {
    const { owner, member, workspaceId } = await setupWorkspace("dbprops");
    const db = await createDatabase(owner, workspaceId, "Property Access Database", [
      { name: "Name", type: "title" },
      { name: "Salary", type: "number" },
      { name: "Bonus", type: "number" },
      { name: "Notes", type: "rich_text" },
    ]);
    const record = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${db.dataSourceId}/records`,
      headers: headers(owner),
      payload: { properties: { Name: "Alice", Salary: 120000, Bonus: 500, Notes: "Confidential" } },
    });
    expect(record.statusCode, record.body).toBe(201);
    const recordId = (record.json() as { record: { id: string } }).record.id;

    const salaryRule = await built.app.inject({
      method: "PUT",
      url: `/api/data-sources/${db.dataSourceId}/property-access/Salary`,
      headers: headers(owner),
      payload: {
        defaultLevel: "view_values",
        exceptions: [{ principalKind: "user", principalId: member.userId, level: "none" }],
      },
    });
    expect(salaryRule.statusCode, salaryRule.body).toBe(200);
    const notesRule = await built.app.inject({
      method: "PUT",
      url: `/api/data-sources/${db.dataSourceId}/property-access/Notes`,
      headers: headers(owner),
      payload: {
        defaultLevel: "inherit",
        exceptions: [{ principalKind: "user", principalId: member.userId, level: "view_property" }],
      },
    });
    expect(notesRule.statusCode, notesRule.body).toBe(200);
    const bonusRule = await built.app.inject({
      method: "PUT",
      url: `/api/data-sources/${db.dataSourceId}/property-access/Bonus`,
      headers: headers(owner),
      payload: {
        defaultLevel: "edit_values",
        exceptions: [{ principalKind: "user", principalId: member.userId, level: "view_values" }],
      },
    });
    expect(bonusRule.statusCode, bonusRule.body).toBe(200);

    const titleRule = await built.app.inject({
      method: "PUT",
      url: `/api/data-sources/${db.dataSourceId}/property-access/Name`,
      headers: headers(owner),
      payload: { defaultLevel: "none", exceptions: [] },
    });
    expect(titleRule.statusCode).toBe(400);
    const invalidPrincipal = await built.app.inject({
      method: "PUT",
      url: `/api/data-sources/${db.dataSourceId}/property-access/Salary`,
      headers: headers(owner),
      payload: {
        defaultLevel: "view_values",
        exceptions: [{ principalKind: "user", principalId: "usr_missing", level: "view_values" }],
      },
    });
    expect(invalidPrincipal.statusCode).toBe(400);

    await setDatabasePermission(owner, db.databaseId, {
      principalKind: "user",
      principalId: member.userId,
      level: "edit",
    });

    const config = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${db.dataSourceId}/property-access`,
      headers: headers(owner),
    });
    expect(config.statusCode, config.body).toBe(200);
    const configBody = config.json() as {
      canManage: boolean;
      properties: Array<{
        name: string;
        defaultLevel: string;
        exceptions: Array<{ principalId: string; level: string }>;
      }>;
    };
    expect(configBody.canManage).toBe(true);
    const salaryConfig = configBody.properties.find((property) => property.name === "Salary");
    expect(salaryConfig).toMatchObject({ defaultLevel: "view_values" });
    expect(salaryConfig?.exceptions).toContainEqual(
      expect.objectContaining({ principalId: member.userId, level: "none" }),
    );
    const memberConfig = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${db.dataSourceId}/property-access`,
      headers: headers(member),
    });
    expect(memberConfig.statusCode, memberConfig.body).toBe(200);
    expect((memberConfig.json() as { canManage: boolean }).canManage).toBe(false);

    const memberDb = await built.app.inject({
      method: "GET",
      url: `/api/databases/${db.databaseId}`,
      headers: headers(member),
    });
    expect(memberDb.statusCode, memberDb.body).toBe(200);
    const memberDbBody = memberDb.json() as {
      database: { dataSources: Array<{ properties: Array<{ name: string }> }> };
      propertyAccess: Record<string, Record<string, { level: string; editable: boolean; valueVisible: boolean }>>;
      capabilities: { canEditContent: boolean; canEditStructure: boolean };
    };
    const memberPropertyNames = memberDbBody.database.dataSources[0]!.properties.map((property) => property.name);
    expect(memberPropertyNames).not.toContain("Salary");
    expect(memberPropertyNames).toContain("Notes");
    expect(memberDbBody.capabilities).toMatchObject({ canEditContent: true, canEditStructure: false });
    expect(memberDbBody.propertyAccess[db.dataSourceId]).toMatchObject({
      Salary: { level: "none", editable: false, valueVisible: false },
      Notes: { level: "view_property", editable: false, valueVisible: false },
      Bonus: { level: "view_values", editable: false, valueVisible: true },
      Name: { level: "edit_values", editable: true, valueVisible: true },
    });

    const maskedQuery = await built.app.inject({
      method: "GET",
      url: `/api/views/${db.viewId}/query`,
      headers: headers(member),
    });
    expect(maskedQuery.statusCode, maskedQuery.body).toBe(200);
    const maskedRecord = (
      maskedQuery.json() as {
        records: Array<{ id: string; properties: Record<string, unknown>; rawProperties: Record<string, unknown> }>;
      }
    ).records.find((row) => row.id === recordId);
    expect(maskedRecord?.properties).toMatchObject({ Name: "Alice", Bonus: 500, Notes: null });
    expect(maskedRecord?.properties).not.toHaveProperty("Salary");
    expect(maskedRecord?.rawProperties).not.toHaveProperty("Salary");

    const detail = await built.app.inject({
      method: "GET",
      url: `/api/records/${recordId}`,
      headers: headers(member),
    });
    expect(detail.statusCode, detail.body).toBe(200);
    const detailBody = detail.json() as {
      properties: Record<string, unknown>;
      schema: { properties: Array<{ name: string }> };
    };
    expect(detailBody.properties).not.toHaveProperty("Salary");
    expect(detailBody.properties.Notes).toBeNull();
    expect(detailBody.schema.properties.map((property) => property.name)).not.toContain("Salary");

    for (const key of ["Notes", "Bonus", "Salary"]) {
      const denied = await built.app.inject({
        method: "PATCH",
        url: `/api/records/${recordId}`,
        headers: headers(member),
        payload: { properties: { [key]: key === "Salary" ? 1 : key === "Bonus" ? 2 : "Changed" } },
      });
      expect(denied.statusCode, `${key}: ${denied.body}`).toBe(403);
    }
    const titleEdit = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${recordId}`,
      headers: headers(member),
      payload: { properties: { Name: "Alice Updated" } },
    });
    expect(titleEdit.statusCode, titleEdit.body).toBe(200);
    expect((titleEdit.json() as { properties: Record<string, unknown> }).properties).not.toHaveProperty("Salary");

    await setDatabasePermission(owner, db.databaseId, {
      principalKind: "user",
      principalId: member.userId,
      level: "full",
    });
    const fullDb = await built.app.inject({
      method: "GET",
      url: `/api/databases/${db.databaseId}`,
      headers: headers(member),
    });
    const fullDbBody = fullDb.json() as {
      database: { dataSources: Array<{ properties: Array<{ name: string }> }> };
      propertyAccess: Record<string, Record<string, { level: string; editable: boolean }>>;
    };
    expect(fullDbBody.database.dataSources[0]!.properties.map((property) => property.name)).toContain("Salary");
    expect(fullDbBody.propertyAccess[db.dataSourceId]?.Salary).toMatchObject({
      level: "edit_property",
      editable: true,
    });
    const fullQuery = await built.app.inject({
      method: "GET",
      url: `/api/views/${db.viewId}/query`,
      headers: headers(member),
    });
    const fullRecord = (
      fullQuery.json() as { records: Array<{ id: string; properties: Record<string, unknown> }> }
    ).records.find((row) => row.id === recordId);
    expect(fullRecord?.properties).toMatchObject({ Salary: 120000, Notes: "Confidential" });
    const salaryEdit = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${recordId}`,
      headers: headers(member),
      payload: { properties: { Salary: 130000 } },
    });
    expect(salaryEdit.statusCode, salaryEdit.body).toBe(200);

    const audits = await built.ctx.db.query<{ action: string }>(
      "SELECT action FROM audit_logs WHERE workspace_id = $1 AND action = 'property_access.updated'",
      [workspaceId],
    );
    expect(audits.rows.length).toBeGreaterThanOrEqual(3);
  });
});
