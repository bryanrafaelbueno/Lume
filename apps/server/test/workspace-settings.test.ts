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

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "workspace-settings-test-secret" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

describe("Workspace general settings", () => {
  it("validates default page, respects the page views toggle and supports leaving with ownership rules", async () => {
    const stamp = Date.now();
    const owner = await register(`ws-owner-${stamp}@example.com`, "Workspace Owner");
    const member = await register(`ws-member-${stamp}@example.com`, "Workspace Member");
    const successor = await register(`ws-successor-${stamp}@example.com`, "Workspace Successor");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "General Workspace" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    for (const user of [member, successor]) {
      const invite = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/invitations`,
        headers: headers(owner),
        payload: { email: user.email, role: "member" },
      });
      expect(invite.statusCode, invite.body).toBe(201);
      const accepted = await built.app.inject({
        method: "POST",
        url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
        headers: headers(user),
      });
      expect(accepted.statusCode, accepted.body).toBe(200);
    }
    const createPage = async (title: string) => {
      const created = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/pages`,
        headers: headers(owner),
        payload: { title, text: `${title} body` },
      });
      expect(created.statusCode, created.body).toBe(201);
      return (created.json() as { page: { id: string } }).page.id;
    };
    const firstPageId = await createPage("General Page One");
    const secondPageId = await createPage("General Page Two");

    const invalidDefault = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { defaultPageId: "pg_missing_default" } },
    });
    expect(invalidDefault.statusCode).toBe(400);
    const savedDefault = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { defaultPageId: secondPageId } },
    });
    expect(savedDefault.statusCode, savedDefault.body).toBe(200);
    expect(
      (savedDefault.json() as { workspace: { settings: Record<string, unknown> } }).workspace.settings.defaultPageId,
    ).toBe(secondPageId);
    const clearedDefault = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { defaultPageId: secondPageId } },
    });
    expect(clearedDefault.statusCode, clearedDefault.body).toBe(200);

    const openedPage = await built.app.inject({
      method: "GET",
      url: `/api/pages/${firstPageId}`,
      headers: { cookie: owner.cookie },
    });
    expect(openedPage.statusCode, openedPage.body).toBe(200);
    const insightsBefore = await built.app.inject({
      method: "GET",
      url: `/api/pages/${firstPageId}/insights`,
      headers: { cookie: owner.cookie },
    });
    expect(insightsBefore.statusCode, insightsBefore.body).toBe(200);
    expect((insightsBefore.json() as { metrics: { totalViews: number } }).metrics.totalViews).toBeGreaterThan(0);

    const disableViews = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { collectPageViews: false } },
    });
    expect(disableViews.statusCode, disableViews.body).toBe(200);
    const hiddenMetrics = await built.app.inject({
      method: "GET",
      url: `/api/pages/${firstPageId}/insights`,
      headers: { cookie: owner.cookie },
    });
    expect(hiddenMetrics.statusCode, hiddenMetrics.body).toBe(200);
    expect(hiddenMetrics.json() as { metrics: { totalViews: number; viewers: unknown[] } }).toMatchObject({
      metrics: { totalViews: 0, viewers: [] },
    });
    const reopenWhileDisabled = await built.app.inject({
      method: "GET",
      url: `/api/pages/${firstPageId}`,
      headers: { cookie: member.cookie },
    });
    expect(reopenWhileDisabled.statusCode).toBe(404);
    const reopenOwnerWhileDisabled = await built.app.inject({
      method: "GET",
      url: `/api/pages/${firstPageId}`,
      headers: { cookie: owner.cookie },
    });
    expect(reopenOwnerWhileDisabled.statusCode).toBe(200);
    const enableViews = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { collectPageViews: true } },
    });
    expect(enableViews.statusCode, enableViews.body).toBe(200);

    const ownerLastLeave = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/leave`,
      headers: headers(owner),
    });
    expect(ownerLastLeave.statusCode).toBe(400);
    const memberLeave = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/leave`,
      headers: headers(member),
    });
    expect(memberLeave.statusCode, memberLeave.body).toBe(200);
    const memberWorkspaces = await built.app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: { cookie: member.cookie },
    });
    expect(
      (memberWorkspaces.json() as { workspaces: Array<{ id: string }> }).workspaces.some(
        (workspace) => workspace.id === workspaceId,
      ),
    ).toBe(false);
    const memberPagesAfterLeave = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: { cookie: member.cookie },
    });
    expect(memberPagesAfterLeave.statusCode).toBe(404);

    const promote = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}/members/${successor.userId}`,
      headers: headers(owner),
      payload: { role: "owner" },
    });
    expect(promote.statusCode, promote.body).toBe(200);
    const ownerLeave = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/leave`,
      headers: headers(owner),
    });
    expect(ownerLeave.statusCode, ownerLeave.body).toBe(200);
    const successorPages = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: { cookie: successor.cookie },
    });
    expect(successorPages.statusCode, successorPages.body).toBe(200);
  });
});
