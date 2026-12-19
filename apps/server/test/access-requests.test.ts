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
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "access-requests-test-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Page access requests", () => {
  it("requests access, lets owners approve or reject, applies ACL and respects workspace settings", async () => {
    const stamp = Date.now();
    const owner = await register(`requests-owner-${stamp}@example.com`, "Requests Owner");
    const member = await register(`requests-member-${stamp}@example.com`, "Requests Member");
    const outsider = await register(`requests-outsider-${stamp}@example.com`, "Requests Outsider");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Requests Workspace" },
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

    const createPrivatePage = async (title: string) => {
      const created = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/pages`,
        headers: headers(owner),
        payload: { title, text: `${title} confidential content` },
      });
      expect(created.statusCode, created.body).toBe(201);
      return (created.json() as { page: { id: string } }).page.id;
    };
    const pageId = await createPrivatePage("Private Brief");
    const hiddenPage = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: member.cookie },
    });
    expect(hiddenPage.statusCode).toBe(404);

    const outsiderRequest = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/access-requests`,
      headers: headers(outsider),
      payload: { message: "Let me in" },
    });
    expect(outsiderRequest.statusCode).toBe(404);

    const requested = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/access-requests`,
      headers: headers(member),
      payload: { message: "I need this for the launch review." },
    });
    expect(requested.statusCode, requested.body).toBe(201);
    const requestId = (requested.json() as { accessRequest: { id: string } }).accessRequest.id;
    const duplicate = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/access-requests`,
      headers: headers(member),
      payload: { message: "Again" },
    });
    expect(duplicate.statusCode).toBe(409);

    const memberList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/access-requests`,
      headers: { cookie: member.cookie },
    });
    expect(memberList.statusCode).toBe(403);
    const ownerList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/access-requests`,
      headers: { cookie: owner.cookie },
    });
    expect(ownerList.statusCode, ownerList.body).toBe(200);
    const listedRequest = (
      ownerList.json() as {
        requests: Array<{
          id: string;
          pageId: string;
          pageTitle: string;
          userName: string;
          userEmail: string;
          message: string;
          status: string;
        }>;
      }
    ).requests.find((item) => item.id === requestId);
    expect(listedRequest).toMatchObject({
      pageId,
      pageTitle: "Private Brief",
      userName: "Requests Member",
      userEmail: member.email,
      message: "I need this for the launch review.",
      status: "pending",
    });
    const ownerNotifications = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/notifications`,
      headers: { cookie: owner.cookie },
    });
    expect(JSON.stringify(ownerNotifications.json())).toContain("Access request for");

    const memberApprove = await built.app.inject({
      method: "POST",
      url: `/api/access-requests/${requestId}/approve`,
      headers: headers(member),
      payload: { level: "comment" },
    });
    expect(memberApprove.statusCode).toBe(403);
    const approve = await built.app.inject({
      method: "POST",
      url: `/api/access-requests/${requestId}/approve`,
      headers: headers(owner),
      payload: { level: "comment" },
    });
    expect(approve.statusCode, approve.body).toBe(200);
    expect(approve.json()).toMatchObject({ status: "approved", level: "comment" });
    const approveAgain = await built.app.inject({
      method: "POST",
      url: `/api/access-requests/${requestId}/approve`,
      headers: headers(owner),
      payload: { level: "edit" },
    });
    expect(approveAgain.statusCode).toBe(409);
    const visiblePage = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: member.cookie },
    });
    expect(visiblePage.statusCode, visiblePage.body).toBe(200);
    expect((visiblePage.json() as { page: { accessLevel: string } }).page.accessLevel).toBe("comment");
    const alreadyHasAccess = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/access-requests`,
      headers: headers(member),
      payload: {},
    });
    expect(alreadyHasAccess.statusCode).toBe(400);
    const memberNotifications = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/notifications`,
      headers: { cookie: member.cookie },
    });
    expect(JSON.stringify(memberNotifications.json())).toContain("Access granted to");

    const secondPageId = await createPrivatePage("Rejected Page");
    const secondRequest = await built.app.inject({
      method: "POST",
      url: `/api/pages/${secondPageId}/access-requests`,
      headers: headers(member),
      payload: { message: "Can I view this?" },
    });
    expect(secondRequest.statusCode, secondRequest.body).toBe(201);
    const secondRequestId = (secondRequest.json() as { accessRequest: { id: string } }).accessRequest.id;
    const pendingOnly = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/access-requests?status=pending`,
      headers: { cookie: owner.cookie },
    });
    const pendingList = (pendingOnly.json() as { requests: Array<{ id: string; status: string }> }).requests;
    expect(pendingList.some((item) => item.id === secondRequestId)).toBe(true);
    expect(pendingList.every((item) => item.status === "pending")).toBe(true);
    const reject = await built.app.inject({
      method: "POST",
      url: `/api/access-requests/${secondRequestId}/reject`,
      headers: headers(owner),
    });
    expect(reject.statusCode, reject.body).toBe(200);
    expect(reject.json()).toMatchObject({ status: "rejected" });
    const rejectAgain = await built.app.inject({
      method: "POST",
      url: `/api/access-requests/${secondRequestId}/reject`,
      headers: headers(owner),
    });
    expect(rejectAgain.statusCode).toBe(409);
    const stillHidden = await built.app.inject({
      method: "GET",
      url: `/api/pages/${secondPageId}`,
      headers: { cookie: member.cookie },
    });
    expect(stillHidden.statusCode).toBe(404);
    const rejectedList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/access-requests?status=rejected`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (rejectedList.json() as { requests: Array<{ id: string; resolvedAt: string | null }> }).requests.find(
        (item) => item.id === secondRequestId,
      )?.resolvedAt,
    ).toBeTruthy();

    const disabledWorkspace = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { allowPageAccessRequests: false } },
    });
    expect(disabledWorkspace.statusCode, disabledWorkspace.body).toBe(200);
    const thirdPageId = await createPrivatePage("Requests Disabled Page");
    const disabledRequest = await built.app.inject({
      method: "POST",
      url: `/api/pages/${thirdPageId}/access-requests`,
      headers: headers(member),
      payload: { message: "Please" },
    });
    expect(disabledRequest.statusCode).toBe(403);
  });
});
