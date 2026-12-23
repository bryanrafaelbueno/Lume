import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "chat-attachments-secret",
      mailProvider: "none",
      aiProvider: "stub",
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
});

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function ownerContext() {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `chat-attach-${Date.now()}@example.com`,
      name: "Chat Attach Owner",
      password: "StrongPassword123",
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  const csrf = (response.json() as { csrfToken: string }).csrfToken;
  const auth = { cookie, "x-csrf-token": csrf };
  const ws = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    payload: { name: `Chat Attachments WS ${Date.now()}` },
    headers: auth,
  });
  expect(ws.statusCode, ws.body).toBe(201);
  return { workspaceId: (ws.json() as { workspace: { id: string } }).workspace.id, headers: auth, csrf };
}

describe("AI chat text file attachments", () => {
  it("uses attached text files as chat context, persists names for history and shares names", async () => {
    const { workspaceId, headers: auth, csrf } = await ownerContext();
    const chat = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/chat`,
      headers: auth,
      payload: {
        message: "When is launch?",
        attachments: [{ name: "notes.txt", content: "Project launch is on Friday. Budget is approved." }],
        useConnectors: false,
        useWebSearch: false,
      },
    });
    expect(chat.statusCode, chat.body).toBe(201);
    const chatBody = chat.json() as { sessionId: string; message: { content: string } };
    expect(chatBody.message.content).toContain("notes.txt");
    expect(chatBody.message.content).toContain("Project launch is on Friday.");

    const stored = await built.ctx.db.query<{ attachments: Array<{ name: string; content: string }> }>(
      "SELECT attachments FROM ai_messages WHERE session_id = $1 AND role = 'user' ORDER BY created_at ASC LIMIT 1",
      [chatBody.sessionId],
    );
    expect(stored.rows[0]?.attachments).toEqual([
      { name: "notes.txt", content: "Project launch is on Friday. Budget is approved." },
    ]);

    const sessionMessages = await built.app.inject({
      method: "GET",
      url: `/api/ai/sessions/${chatBody.sessionId}/messages`,
      headers: auth,
    });
    expect(sessionMessages.statusCode, sessionMessages.body).toBe(200);
    const sessionBody = sessionMessages.json() as {
      messages: Array<{ role: string; content: string; attachments: Array<{ name: string }> }>;
    };
    const userMessage = sessionBody.messages.find((message) => message.role === "user");
    expect(userMessage?.content).toBe("When is launch?");
    expect(userMessage?.attachments).toEqual([{ name: "notes.txt" }]);

    const share = await built.app.inject({
      method: "POST",
      url: `/api/ai/sessions/${chatBody.sessionId}/share`,
      headers: auth,
    });
    expect(share.statusCode, share.body).toBe(200);
    const shareUrl = (share.json() as { url: string }).url;
    const token = shareUrl.split("/").pop() ?? "";
    const shared = await built.app.inject({ method: "GET", url: `/api/public/chats/${token}` });
    expect(shared.statusCode, shared.body).toBe(200);
    const sharedBody = shared.json() as {
      chat: { messages: Array<{ role: string; attachments: Array<{ name: string }> }> };
    };
    expect(sharedBody.chat.messages.find((message) => message.role === "user")?.attachments).toEqual([
      { name: "notes.txt" },
    ]);

    const followUp = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/chat`,
      headers: auth,
      payload: {
        sessionId: chatBody.sessionId,
        message: "Thanks, anything else?",
        useConnectors: false,
        useWebSearch: false,
      },
    });
    expect(followUp.statusCode, followUp.body).toBe(200);
    const sessions = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/sessions`,
      headers: auth,
    });
    expect(sessions.statusCode, sessions.body).toBe(200);
    void csrf;
  });

  it("validates attachment count, emptiness and total size", async () => {
    const { workspaceId, headers: auth } = await ownerContext();
    const call = (attachments: Array<{ name: string; content: string }>) =>
      built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers: auth,
        payload: { message: "Check attachments", attachments, useConnectors: false, useWebSearch: false },
      });
    const tooMany = await call(
      Array.from({ length: 6 }, (_, index) => ({ name: `file-${index}.txt`, content: "content" })),
    );
    expect(tooMany.statusCode).toBe(400);
    const empty = await call([{ name: "empty.txt", content: "   " }]);
    expect(empty.statusCode).toBe(400);
    expect(empty.body).toContain("cannot be empty");
    const tooLarge = await call([
      { name: "a.txt", content: "a".repeat(60_000) },
      { name: "b.txt", content: "b".repeat(60_000) },
      { name: "c.txt", content: "c".repeat(60_000) },
    ]);
    expect(tooLarge.statusCode).toBe(400);
    expect(tooLarge.body).toContain("maximum 160,000 characters");
    const singleTooLarge = await call([{ name: "big.txt", content: "x".repeat(80_001) }]);
    expect(singleTooLarge.statusCode).toBe(400);
  });
});
