import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "page-archive-secret", mailProvider: "none", aiProvider: "none" },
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
    payload: {
      email,
      name,
      password: "StrongPassword123",
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
}

async function createPage(
  owner: { cookie: string; csrf: string },
  workspaceId: string,
  payload: Record<string, unknown>,
) {
  const page = await built.app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/pages`,
    headers: headers(owner),
    payload,
  });
  expect(page.statusCode, page.body).toBe(201);
  return (page.json() as { page: { id: string } }).page.id;
}

describe("Page archive separate from trash", () => {
  it("archives a page and its subpages, hides them from default lists/search and lets editors unarchive", async () => {
    const owner = await register("archive-owner", "Archive Owner");
    const member = await register("archive-member", "Archive Member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Page Archive WS ${Date.now()}` },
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

    const stamp = Date.now();
    const parentId = await createPage(owner, workspaceId, { title: `Handbook${stamp}` });
    const childId = await createPage(owner, workspaceId, {
      title: `Child${stamp}`,
      parentType: "page",
      parentId,
    });
    const grandchildId = await createPage(owner, workspaceId, {
      title: `Grandchild${stamp}`,
      parentType: "page",
      parentId: childId,
    });
    const trashedId = await createPage(owner, workspaceId, { title: `Trashed Page ${stamp}` });
    const trashed = await built.app.inject({
      method: "DELETE",
      url: `/api/pages/${trashedId}`,
      headers: headers(owner),
    });
    expect(trashed.statusCode, trashed.body).toBe(200);
    const trashArchive = await built.app.inject({
      method: "POST",
      url: `/api/pages/${trashedId}/archive`,
      headers: headers(owner),
      payload: {},
    });
    expect(trashArchive.statusCode).toBe(400);
    expect(trashArchive.body).toContain("Restore the page before archiving");

    const shareView = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${parentId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "view" }] },
    });
    expect(shareView.statusCode, shareView.body).toBe(200);
    const memberViewArchive = await built.app.inject({
      method: "POST",
      url: `/api/pages/${parentId}/archive`,
      headers: headers(member),
      payload: {},
    });
    expect(memberViewArchive.statusCode).toBe(403);

    const archived = await built.app.inject({
      method: "POST",
      url: `/api/pages/${parentId}/archive`,
      headers: headers(owner),
      payload: {},
    });
    expect(archived.statusCode, archived.body).toBe(200);
    const archivedBody = archived.json() as { archived: boolean; pages: number; ids: string[] };
    expect(archivedBody.archived).toBe(true);
    expect(archivedBody.pages).toBe(3);
    expect(archivedBody.ids.sort()).toEqual([parentId, childId, grandchildId].sort());

    const parentDetail = await built.app.inject({
      method: "GET",
      url: `/api/pages/${parentId}`,
      headers: headers(member),
    });
    expect(parentDetail.statusCode, parentDetail.body).toBe(200);
    expect(parentDetail.json()).toMatchObject({
      page: {
        isArchived: true,
        archivedBy: owner.userId,
        archivedByName: "Archive Owner",
      },
    });
    const parent = (parentDetail.json() as { page: { archivedAt: string | null } }).page;
    expect(parent.archivedAt).toBeTruthy();
    const childDetail = await built.app.inject({
      method: "GET",
      url: `/api/pages/${childId}`,
      headers: headers(owner),
    });
    expect(childDetail.json()).toMatchObject({ page: { isArchived: true } });

    const listDefault = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
    });
    const defaultIds = (listDefault.json() as { pages: Array<{ id: string }> }).pages.map((page) => page.id);
    expect(defaultIds).not.toContain(parentId);
    expect(defaultIds).not.toContain(childId);
    expect(defaultIds).not.toContain(grandchildId);
    const listArchived = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/pages?archived=only`,
      headers: headers(owner),
    });
    expect(
      (listArchived.json() as { pages: Array<{ id: string; isArchived: boolean }> }).pages
        .filter((page) => page.isArchived)
        .map((page) => page.id)
        .sort(),
    ).toEqual([parentId, childId, grandchildId].sort());
    const listAll = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/pages?archived=all`,
      headers: headers(owner),
    });
    expect((listAll.json() as { pages: Array<{ id: string }> }).pages.map((page) => page.id)).toContain(parentId);

    const searchDefault = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(`Handbook${stamp}`)}`,
      headers: headers(owner),
    });
    expect(searchDefault.statusCode, searchDefault.body).toBe(200);
    expect((searchDefault.json() as { results: unknown[] }).results).toHaveLength(0);
    const searchAll = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(`Handbook${stamp}`)}&archived=all`,
      headers: headers(owner),
    });
    expect(searchAll.statusCode, searchAll.body).toBe(200);
    expect(searchAll.json()).toMatchObject({
      results: [{ id: parentId, archived: true, title: `Handbook${stamp}` }],
    });
    const searchOnly = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(`Handbook${stamp}`)}&archived=only`,
      headers: headers(owner),
    });
    expect((searchOnly.json() as { results: Array<{ id: string }> }).results.map((item) => item.id)).toEqual([
      parentId,
    ]);
    const invalidArchived = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/search?q=handbook&archived=maybe`,
      headers: headers(owner),
    });
    expect(invalidArchived.statusCode).toBe(400);

    const shareEdit = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${parentId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    });
    expect(shareEdit.statusCode, shareEdit.body).toBe(200);
    const memberUnarchiveChild = await built.app.inject({
      method: "POST",
      url: `/api/pages/${childId}/unarchive`,
      headers: headers(member),
      payload: {},
    });
    expect(memberUnarchiveChild.statusCode, memberUnarchiveChild.body).toBe(200);
    const childAfter = await built.app.inject({
      method: "GET",
      url: `/api/pages/${childId}`,
      headers: headers(owner),
    });
    expect(childAfter.json()).toMatchObject({ page: { isArchived: false, archivedAt: null, archivedBy: null } });
    const parentStillArchived = await built.app.inject({
      method: "GET",
      url: `/api/pages/${parentId}`,
      headers: headers(owner),
    });
    expect(parentStillArchived.json()).toMatchObject({ page: { isArchived: true } });
    const defaultAfterUnarchive = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
    });
    expect((defaultAfterUnarchive.json() as { pages: Array<{ id: string }> }).pages.map((page) => page.id)).toContain(
      childId,
    );
    const searchChild = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(`Child${stamp}`)}`,
      headers: headers(owner),
    });
    expect((searchChild.json() as { results: Array<{ id: string }> }).results.map((item) => item.id)).toEqual([
      childId,
    ]);

    await built.app.inject({
      method: "POST",
      url: `/api/pages/${parentId}/unarchive`,
      headers: headers(owner),
      payload: {},
    });
    await built.app.inject({
      method: "POST",
      url: `/api/pages/${grandchildId}/unarchive`,
      headers: headers(owner),
      payload: {},
    });
    const audits = await built.ctx.db.query<{ action: string }>(
      "SELECT action FROM audit_logs WHERE workspace_id = $1 AND action IN ('page.archived','page.unarchived') ORDER BY created_at ASC",
      [workspaceId],
    );
    expect(audits.rows.some((row) => row.action === "page.archived")).toBe(true);
    expect(audits.rows.some((row) => row.action === "page.unarchived")).toBe(true);
  });

  it("filters archived database pages out of normal views and exposes them in archived mode", async () => {
    const owner = await register("archive-db-owner", "Archive DB Owner");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Archive DB WS ${Date.now()}` },
    });
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const hostId = await createPage(owner, workspaceId, { title: "Archive DB Host" });
    const database = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: headers(owner),
      payload: {
        name: "Archive Records DB",
        parentPageId: hostId,
        properties: [{ name: "Name", type: "title" }],
      },
    });
    expect(database.statusCode, database.body).toBe(201);
    const dbBody = database.json() as {
      database: {
        database: { id: string };
        dataSources: Array<{ id: string }>;
        views: Array<{ id: string; type: string }>;
      };
    };
    const dataSourceId = dbBody.database.dataSources[0]!.id;
    const viewId = dbBody.database.views.find((view) => view.type === "table")?.id ?? dbBody.database.views[0]!.id;
    const record = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/records`,
      headers: headers(owner),
      payload: { properties: { Name: "Archived Row" } },
    });
    expect(record.statusCode, record.body).toBe(201);
    const recordBody = record.json() as { record: { id: string; pageId: string | null } };
    const recordPageId = recordBody.record.pageId;
    expect(recordPageId).toBeTruthy();

    const query = (mode: string) =>
      built.app.inject({
        method: "GET",
        url: `/api/views/${viewId}/query?archived=${mode}`,
        headers: headers(owner),
      });
    const before = await query("exclude");
    expect(before.statusCode, before.body).toBe(200);
    expect((before.json() as { records: Array<{ id: string }> }).records.map((row) => row.id)).toContain(
      recordBody.record.id,
    );

    const archived = await built.app.inject({
      method: "POST",
      url: `/api/pages/${recordPageId}/archive`,
      headers: headers(owner),
      payload: {},
    });
    expect(archived.statusCode, archived.body).toBe(200);
    const excluded = await query("exclude");
    expect((excluded.json() as { records: Array<{ id: string }> }).records.map((row) => row.id)).not.toContain(
      recordBody.record.id,
    );
    const only = await query("only");
    expect((only.json() as { records: Array<{ id: string }> }).records.map((row) => row.id)).toContain(
      recordBody.record.id,
    );
    const all = await query("all");
    expect((all.json() as { records: Array<{ id: string }> }).records.map((row) => row.id)).toContain(
      recordBody.record.id,
    );
    const memberArchived = await built.app.inject({
      method: "POST",
      url: `/api/pages/${recordPageId}/unarchive`,
      headers: headers(owner),
      payload: {},
    });
    expect(memberArchived.statusCode, memberArchived.body).toBe(200);
    const restored = await query("exclude");
    expect((restored.json() as { records: Array<{ id: string }> }).records.map((row) => row.id)).toContain(
      recordBody.record.id,
    );
  });
});
