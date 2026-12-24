import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "page-editors-secret", mailProvider: "none", aiProvider: "none" },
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

describe("Page analytics editors list", () => {
  it("tracks distinct editors with edit counts and first/last edit timestamps in insights", async () => {
    const owner = await register("editor-owner", "Editor Owner");
    const member = await register("editor-member", "Editor Member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Editors Analytics WS ${Date.now()}` },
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

    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Analytics Page", text: "Initial body" },
    });
    expect(page.statusCode, page.body).toBe(201);
    const pageId = (page.json() as { page: { id: string } }).page.id;
    const share = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    });
    expect(share.statusCode, share.body).toBe(200);

    const ownerEdit = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: headers(owner),
      payload: { title: "Analytics Page Renamed" },
    });
    expect(ownerEdit.statusCode, ownerEdit.body).toBe(200);

    const memberBlock = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: headers(member),
      payload: { type: "paragraph", text: "Member addition" },
    });
    expect(memberBlock.statusCode, memberBlock.body).toBe(201);
    const blockId = (memberBlock.json() as { block: { id: string } }).block.id;
    const memberBlockEdit = await built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${blockId}`,
      headers: headers(member),
      payload: { text: "Member edit" },
    });
    expect(memberBlockEdit.statusCode, memberBlockEdit.body).toBe(200);
    const ownerBlockEdit = await built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${blockId}`,
      headers: headers(owner),
      payload: { text: "Owner edit" },
    });
    expect(ownerBlockEdit.statusCode, ownerBlockEdit.body).toBe(200);
    const memberBlockEditAgain = await built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${blockId}`,
      headers: headers(member),
      payload: { text: "Member final edit" },
    });
    expect(memberBlockEditAgain.statusCode, memberBlockEditAgain.body).toBe(200);

    const insights = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/insights`,
      headers: headers(owner),
    });
    expect(insights.statusCode, insights.body).toBe(200);
    const metrics = (
      insights.json() as {
        metrics: {
          createdBy: { name: string | null };
          lastEditedBy: { name: string | null };
          editors: Array<{
            userId: string;
            name: string;
            email: string;
            editCount: number;
            firstEditedAt: string;
            lastEditedAt: string;
            isSelf: boolean;
          }>;
        };
      }
    ).metrics;
    expect(metrics.createdBy.name).toBe("Editor Owner");
    expect(metrics.lastEditedBy.name).toBe("Editor Member");
    expect(metrics.editors).toHaveLength(2);
    const byUser = new Map(metrics.editors.map((editor) => [editor.userId, editor]));
    expect(byUser.get(owner.userId)).toMatchObject({
      name: "Editor Owner",
      email: owner.email,
      editCount: 2,
      isSelf: true,
    });
    expect(byUser.get(member.userId)).toMatchObject({
      name: "Editor Member",
      email: member.email,
      editCount: 3,
      isSelf: false,
    });
    expect(byUser.get(member.userId)?.lastEditedAt >= (byUser.get(owner.userId)?.lastEditedAt ?? "")).toBe(true);
    expect(byUser.get(owner.userId)?.firstEditedAt).toBeTruthy();
    expect(metrics.editors[0]?.userId).toBe(member.userId);

    const rows = await built.ctx.db.query<{ user_id: string; edit_count: number }>(
      "SELECT user_id, edit_count FROM page_editors WHERE page_id = $1 ORDER BY user_id",
      [pageId],
    );
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows.find((row) => row.user_id === owner.userId)?.edit_count).toBe(2);
    expect(rows.rows.find((row) => row.user_id === member.userId)?.edit_count).toBe(3);
  });
});
