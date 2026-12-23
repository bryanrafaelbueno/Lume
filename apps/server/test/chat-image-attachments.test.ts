import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const PNG_DATA_URL = `data:image/png;base64,${PNG_BASE64}`;

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "chat-image-attachments-secret",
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
  const stamp = Date.now();
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `chat-image-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`,
      name: "Chat Image Owner",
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
    payload: { name: `Chat Images WS ${stamp}-${Math.random().toString(36).slice(2, 6)}` },
    headers: auth,
  });
  expect(ws.statusCode, ws.body).toBe(201);
  return { workspaceId: (ws.json() as { workspace: { id: string } }).workspace.id, headers: auth };
}

function startFakeProvider(
  handler: (request: IncomingMessage, body: string, response: ServerResponse) => void,
): Promise<{ origin: string; server: Server; bodies: string[] }> {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += String(chunk);
    });
    request.on("end", () => {
      bodies.push(body);
      handler(request, body, response);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({ origin: `http://127.0.0.1:${port}`, server, bodies });
    });
  });
}

describe("AI chat image attachments", () => {
  it("sends image attachments to OpenAI and persists them in history and shared chats", async () => {
    const { workspaceId, headers: auth } = await ownerContext();
    const fake = await startFakeProvider((request, _body, response) => {
      if (request.method === "POST" && request.url === "/v1/chat/completions") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ choices: [{ message: { content: "Image described." } }] }));
        return;
      }
      response.writeHead(404);
      response.end();
    });
    try {
      const configured = await built.app.inject({
        method: "PUT",
        url: `/api/workspaces/${workspaceId}/ai/config`,
        headers: auth,
        payload: {
          provider: "openai",
          apiKey: "sk-image-test",
          baseUrl: `${fake.origin}/v1`,
          model: "gpt-4o-mini",
        },
      });
      expect(configured.statusCode, configured.body).toBe(200);
      const chat = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers: auth,
        payload: {
          message: "What is in this image?",
          attachments: [{ name: "pixel.png", mimeType: "image/png", dataUrl: PNG_DATA_URL }],
          useConnectors: false,
          useWebSearch: false,
        },
      });
      expect(chat.statusCode, chat.body).toBe(201);
      const chatBody = chat.json() as { sessionId: string; message: { content: string } };
      expect(chatBody.message.content).toBe("Image described.");
      expect(fake.bodies).toHaveLength(1);
      const payload = JSON.parse(fake.bodies[0]!) as {
        messages: Array<{ role: string; content: unknown }>;
      };
      const userMessage = payload.messages.at(-1);
      expect(userMessage?.role).toBe("user");
      expect(Array.isArray(userMessage?.content)).toBeTruthy();
      const parts = userMessage?.content as Array<{
        type: string;
        text?: string;
        image_url?: { url: string };
      }>;
      expect(parts.some((part) => part.type === "text" && part.text?.includes("What is in this image?"))).toBe(true);
      expect(parts.some((part) => part.type === "image_url" && part.image_url?.url === PNG_DATA_URL)).toBe(true);
      expect(payload.messages[0]?.content).toContain("pixel.png");

      const stored = await built.ctx.db.query<{ attachments: unknown }>(
        "SELECT attachments FROM ai_messages WHERE session_id = $1 AND role = 'user' ORDER BY created_at ASC LIMIT 1",
        [chatBody.sessionId],
      );
      expect(stored.rows[0]?.attachments).toEqual([
        { name: "pixel.png", mimeType: "image/png", dataUrl: PNG_DATA_URL },
      ]);

      const messages = await built.app.inject({
        method: "GET",
        url: `/api/ai/sessions/${chatBody.sessionId}/messages`,
        headers: auth,
      });
      expect(messages.statusCode, messages.body).toBe(200);
      const messagesBody = messages.json() as {
        messages: Array<{ role: string; attachments: Array<{ name: string; mimeType?: string; dataUrl?: string }> }>;
      };
      expect(messagesBody.messages.find((message) => message.role === "user")?.attachments).toEqual([
        { name: "pixel.png", mimeType: "image/png", dataUrl: PNG_DATA_URL },
      ]);

      const share = await built.app.inject({
        method: "POST",
        url: `/api/ai/sessions/${chatBody.sessionId}/share`,
        headers: auth,
        payload: {},
      });
      expect(share.statusCode, share.body).toBe(200);
      const token = (share.json() as { url: string }).url.split("/").pop() ?? "";
      const shared = await built.app.inject({ method: "GET", url: `/api/public/chats/${token}` });
      expect(shared.statusCode, shared.body).toBe(200);
      const sharedBody = shared.json() as {
        chat: { messages: Array<{ role: string; attachments: Array<{ name: string; dataUrl?: string }> }> };
      };
      expect(sharedBody.chat.messages.find((message) => message.role === "user")?.attachments).toEqual([
        { name: "pixel.png", mimeType: "image/png", dataUrl: PNG_DATA_URL },
      ]);

      const followUp = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers: auth,
        payload: {
          sessionId: chatBody.sessionId,
          message: "Thanks, summarize it",
          useConnectors: false,
          useWebSearch: false,
        },
      });
      expect(followUp.statusCode, followUp.body).toBe(200);
      expect(fake.bodies).toHaveLength(2);
      const followUpPayload = fake.bodies[1]!;
      expect(followUpPayload).toContain("[Attached image: pixel.png]");
      expect(followUpPayload.split(PNG_BASE64).length - 1).toBe(0);
    } finally {
      await new Promise<void>((resolve) => fake.server.close(() => resolve()));
    }
  });

  it("sends image attachments to Anthropic and Ollama using each provider payload", async () => {
    const { workspaceId, headers: auth } = await ownerContext();
    const fake = await startFakeProvider((request, _body, response) => {
      if (request.method === "POST" && request.url === "/v1/messages") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ content: [{ text: "Anthropic image answer." }] }));
        return;
      }
      if (request.method === "POST" && request.url === "/api/generate") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ response: "Ollama image answer." }));
        return;
      }
      response.writeHead(404);
      response.end();
    });
    try {
      const anthropicConfig = await built.app.inject({
        method: "PUT",
        url: `/api/workspaces/${workspaceId}/ai/config`,
        headers: auth,
        payload: {
          provider: "anthropic",
          apiKey: "sk-ant-image-test",
          baseUrl: fake.origin,
          model: "claude-3-5-sonnet-latest",
        },
      });
      expect(anthropicConfig.statusCode, anthropicConfig.body).toBe(200);
      const anthropicChat = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers: auth,
        payload: {
          message: "Inspect this",
          attachments: [{ name: "pixel.png", mimeType: "image/png", dataUrl: PNG_DATA_URL }],
          useConnectors: false,
          useWebSearch: false,
        },
      });
      expect(anthropicChat.statusCode, anthropicChat.body).toBe(201);
      expect((anthropicChat.json() as { message: { content: string } }).message.content).toBe(
        "Anthropic image answer.",
      );
      const anthropicPayload = JSON.parse(fake.bodies[0]!) as {
        messages: Array<{ role: string; content: unknown }>;
      };
      const anthropicContent = anthropicPayload.messages.at(-1)?.content as Array<{
        type: string;
        source?: { type: string; media_type: string; data: string };
        text?: string;
      }>;
      expect(
        anthropicContent.some(
          (part) =>
            part.type === "image" &&
            part.source?.type === "base64" &&
            part.source.media_type === "image/png" &&
            part.source.data === PNG_BASE64,
        ),
      ).toBe(true);
      expect(anthropicContent.some((part) => part.type === "text" && part.text?.includes("Inspect this"))).toBe(true);

      const ollamaConfig = await built.app.inject({
        method: "PUT",
        url: `/api/workspaces/${workspaceId}/ai/config`,
        headers: auth,
        payload: { provider: "ollama", baseUrl: fake.origin, model: "llava" },
      });
      expect(ollamaConfig.statusCode, ollamaConfig.body).toBe(200);
      const ollamaChat = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers: auth,
        payload: {
          message: "Inspect this locally",
          attachments: [{ name: "pixel.png", mimeType: "image/png", dataUrl: PNG_DATA_URL }],
          useConnectors: false,
          useWebSearch: false,
        },
      });
      expect(ollamaChat.statusCode, ollamaChat.body).toBe(201);
      expect((ollamaChat.json() as { message: { content: string } }).message.content).toBe("Ollama image answer.");
      const ollamaPayload = JSON.parse(fake.bodies[1]!) as { images?: string[]; prompt?: string };
      expect(ollamaPayload.images).toEqual([PNG_BASE64]);
      expect(ollamaPayload.prompt).toContain("Inspect this locally");
    } finally {
      await new Promise<void>((resolve) => fake.server.close(() => resolve()));
    }
  });

  it("validates image type, magic bytes, per-image size and total image size", async () => {
    const { workspaceId, headers: auth } = await ownerContext();
    const call = (attachments: Array<{ name: string; mimeType?: string; dataUrl?: string; content?: string }>) =>
      built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers: auth,
        payload: { message: "Check images", attachments, useConnectors: false, useWebSearch: false },
      });

    const valid = await call([{ name: "pixel.png", mimeType: "image/png", dataUrl: PNG_DATA_URL }]);
    expect(valid.statusCode, valid.body).toBe(201);

    const invalidType = await call([
      { name: "vector.svg", mimeType: "image/svg+xml", dataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" },
    ]);
    expect(invalidType.statusCode).toBe(400);
    expect(invalidType.body).toContain("Invalid image attachment");

    const mismatch = await call([{ name: "pixel.jpg", mimeType: "image/jpeg", dataUrl: PNG_DATA_URL }]);
    expect(mismatch.statusCode).toBe(400);
    expect(mismatch.body).toContain("does not match");

    const fakePng = Buffer.from("this is not a png").toString("base64");
    const invalidBytes = await call([
      { name: "fake.png", mimeType: "image/png", dataUrl: `data:image/png;base64,${fakePng}` },
    ]);
    expect(invalidBytes.statusCode).toBe(400);
    expect(invalidBytes.body).toContain("Image data is invalid");

    const oversized = Buffer.alloc(1_500_001);
    Buffer.from(PNG_BASE64, "base64").copy(oversized, 0, 0, 8);
    const oversize = await call([
      { name: "big.png", mimeType: "image/png", dataUrl: `data:image/png;base64,${oversized.toString("base64")}` },
    ]);
    expect(oversize.statusCode).toBe(400);
    expect(oversize.body).toContain("1.5 MB");

    const largeImage = Buffer.alloc(1_100_000);
    Buffer.from(PNG_BASE64, "base64").copy(largeImage, 0, 0, 8);
    const largeDataUrl = `data:image/png;base64,${largeImage.toString("base64")}`;
    const totalTooLarge = await call([
      { name: "one.png", mimeType: "image/png", dataUrl: largeDataUrl },
      { name: "two.png", mimeType: "image/png", dataUrl: largeDataUrl },
      { name: "three.png", mimeType: "image/png", dataUrl: largeDataUrl },
    ]);
    expect(totalTooLarge.statusCode).toBe(400);
    expect(totalTooLarge.body).toContain("maximum 3 MB total");

    const mixed = await call([
      { name: "notes.txt", content: "Text notes beside the image." },
      { name: "pixel.png", mimeType: "image/png", dataUrl: PNG_DATA_URL },
    ]);
    expect(mixed.statusCode, mixed.body).toBe(201);
  });
});
