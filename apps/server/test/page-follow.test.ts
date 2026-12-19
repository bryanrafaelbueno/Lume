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

async function commentNotifications(session: { cookie: string }, workspaceId: string) {
  const response = await built.app.inject({
    method: "GET",
    url: `/api/workspaces/${workspaceId}/notifications`,
    headers: { cookie: session.cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return (response.json() as { notifications: Array<{ type: string; title: string; body: string }> }).notifications
    .filter((item) => item.type === "comment")
    .map((item) => item.body);
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "page-follow-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Page notification preferences", () => {
  it("supports all comments, replies and mentions, reply notifications and invalid mode validation", async () => {
    const stamp = Date.now();
    const owner = await register(`follow-owner-${stamp}@example.com`, "Follow Owner");
    const member = await register(`follow-member-${stamp}@example.com`, "Follow Member");
    const third = await register(`follow-third-${stamp}@example.com`, "Follow Third");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Follow Workspace" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;
    for (const user of [member, third]) {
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
        payload: {},
      });
      expect(accepted.statusCode, accepted.body).toBe(200);
    }
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Notifications Page", text: "Discuss here" },
    });
    expect(pageResponse.statusCode, pageResponse.body).toBe(201);
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    const access = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: {
        entries: [
          { principalKind: "user", principalId: member.userId, level: "edit" },
          { principalKind: "user", principalId: third.userId, level: "edit" },
        ],
      },
    });
    expect(access.statusCode, access.body).toBe(200);

    const memberFollow = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/follow`,
      headers: headers(member),
      payload: { mode: "mentions" },
    });
    expect(memberFollow.statusCode, memberFollow.body).toBe(200);
    expect(memberFollow.json()).toMatchObject({ following: true, followMode: "mentions" });
    const thirdFollow = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/follow`,
      headers: headers(third),
      payload: { mode: "all" },
    });
    expect(thirdFollow.statusCode, thirdFollow.body).toBe(200);
    expect(thirdFollow.json()).toMatchObject({ following: true, followMode: "all" });
    const invalidMode = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/follow`,
      headers: headers(member),
      payload: { mode: "bogus" },
    });
    expect(invalidMode.statusCode).toBe(400);
    const memberDetail = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: member.cookie },
    });
    expect(memberDetail.json()).toMatchObject({ page: { following: true, followMode: "mentions" } });
    const thirdDetail = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: third.cookie },
    });
    expect(thirdDetail.json()).toMatchObject({ page: { following: true, followMode: "all" } });

    const general = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "General update" },
    });
    expect(general.statusCode, general.body).toBe(201);
    expect(await commentNotifications(member, workspaceId)).not.toContain("General update");
    expect(await commentNotifications(third, workspaceId)).toContain("General update");

    const mentioned = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Mention for member", mentions: [member.userId] },
    });
    expect(mentioned.statusCode, mentioned.body).toBe(201);
    expect(await commentNotifications(member, workspaceId)).toContain("Mention for member");

    const question = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: { content: "Member question" },
    });
    expect(question.statusCode, question.body).toBe(201);
    const questionId = (question.json() as { comment: { id: string } }).comment.id;
    expect(await commentNotifications(owner, workspaceId)).toContain("Member question");

    const reply = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Reply to member", parentId: questionId },
    });
    expect(reply.statusCode, reply.body).toBe(201);
    expect(await commentNotifications(member, workspaceId)).toContain("Reply to member");

    const unfollow = await built.app.inject({
      method: "DELETE",
      url: `/api/pages/${pageId}/follow`,
      headers: headers(member),
    });
    expect(unfollow.statusCode, unfollow.body).toBe(200);
    expect(unfollow.json()).toMatchObject({ following: false, followMode: null });
    const afterUnfollow = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: member.cookie },
    });
    expect(afterUnfollow.json()).toMatchObject({ page: { following: false, followMode: null } });
    const generalAgain = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Second general update" },
    });
    expect(generalAgain.statusCode, generalAgain.body).toBe(201);
    expect(await commentNotifications(member, workspaceId)).not.toContain("Second general update");
  });
});
