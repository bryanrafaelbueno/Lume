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
    config: { nodeEnv: "test", signingSecret: "ai-sessions-test-secret", aiProvider: "stub" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

describe("AI chat session management", () => {
  it("renames and deletes only the owner's conversation and validates titles", async () => {
    const stamp = Date.now();
    const owner = await register(`chat-owner-${stamp}@example.com`, "Chat Owner");
    const member = await register(`chat-member-${stamp}@example.com`, "Chat Member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "AI Sessions WS" },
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
    const inviteToken = (invite.json() as { inviteToken: string }).inviteToken;
    const accepted = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${inviteToken}/accept`,
      headers: headers(member),
    });
    expect(accepted.statusCode, accepted.body).toBe(200);

    const chat = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Help me plan the launch checklist" },
    });
    expect(chat.statusCode, chat.body).toBe(201);
    const sessionId = (chat.json() as { sessionId: string }).sessionId;

    const listed = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/sessions`,
      headers: { cookie: owner.cookie },
    });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(
      (listed.json() as { sessions: Array<{ id: string; title: string }> }).sessions.find(
        (session) => session.id === sessionId,
      )?.title,
    ).toBe("Help me plan the launch checklist");

    const rename = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/sessions/${sessionId}`,
      headers: headers(owner),
      payload: { title: "Launch planning" },
    });
    expect(rename.statusCode, rename.body).toBe(200);
    expect((rename.json() as { session: { title: string } }).session.title).toBe("Launch planning");
    const blankTitle = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/sessions/${sessionId}`,
      headers: headers(owner),
      payload: { title: "   " },
    });
    expect(blankTitle.statusCode).toBe(400);
    const longTitle = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/sessions/${sessionId}`,
      headers: headers(owner),
      payload: { title: "x".repeat(121) },
    });
    expect(longTitle.statusCode).toBe(400);
    const memberRename = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/sessions/${sessionId}`,
      headers: headers(member),
      payload: { title: "Not mine" },
    });
    expect(memberRename.statusCode).toBe(403);
    const memberDelete = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/sessions/${sessionId}`,
      headers: headers(member),
    });
    expect(memberDelete.statusCode).toBe(403);
    const renamedList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/sessions`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (renamedList.json() as { sessions: Array<{ id: string; title: string }> }).sessions.find(
        (session) => session.id === sessionId,
      )?.title,
    ).toBe("Launch planning");
    const removed = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/sessions/${sessionId}`,
      headers: headers(owner),
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const afterDelete = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/sessions`,
      headers: { cookie: owner.cookie },
    });
    expect((afterDelete.json() as { sessions: unknown[] }).sessions).toHaveLength(0);
    const messagesAfterDelete = await built.app.inject({
      method: "GET",
      url: `/api/ai/sessions/${sessionId}/messages`,
      headers: { cookie: owner.cookie },
    });
    expect(messagesAfterDelete.statusCode).toBe(404);
  });
});
