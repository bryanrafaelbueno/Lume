import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let fakeProvider: http.Server;
let fakeBaseUrl = "";
const receivedBodies: string[] = [];

beforeAll(async () => {
  fakeProvider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += String(chunk);
    });
    req.on("end", () => {
      receivedBodies.push(body);
      if (req.url?.includes("/chat/completions")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: "Model answer from provider." } }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeProvider.address();
  if (!address || typeof address === "string") throw new Error("missing fake provider port");
  fakeBaseUrl = `http://127.0.0.1:${address.port}/v1`;
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "chat-model-secret",
      mailProvider: "none",
      aiProvider: "stub",
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
});

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function ownerContext() {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email: `chat-model-${Date.now()}@example.com`, name: "Chat Model Owner", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  const csrf = (response.json() as { csrfToken: string }).csrfToken;
  const auth = { cookie, "x-csrf-token": csrf };
  const ws = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    payload: { name: `Chat Model WS ${Date.now()}` },
    headers: auth,
  });
  expect(ws.statusCode, ws.body).toBe(201);
  const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
  const configured = await built.app.inject({
    method: "PUT",
    url: `/api/workspaces/${workspaceId}/ai/config`,
    headers: auth,
    payload: { provider: "openai", apiKey: "sk-test", baseUrl: fakeBaseUrl, model: "gpt-base" },
  });
  expect(configured.statusCode, configured.body).toBe(200);
  return { workspaceId, headers: auth };
}

describe("AI chat model selection", () => {
  it("allows per-message model overrides and enforces workspace model restrictions", async () => {
    const { workspaceId, headers: auth } = await ownerContext();
    const chatUrl = `/api/workspaces/${workspaceId}/ai/chat`;
    const send = (payload: Record<string, unknown>) =>
      built.app.inject({
        method: "POST",
        url: chatUrl,
        headers: auth,
        payload: { useConnectors: false, useWebSearch: false, ...payload },
      });

    receivedBodies.length = 0;
    const automatic = await send({ message: "Default model question" });
    expect(automatic.statusCode, automatic.body).toBe(201);
    expect((automatic.json() as { model: string }).model).toBe("gpt-base");
    expect(receivedBodies[0]).toContain('"model":"gpt-base"');

    receivedBodies.length = 0;
    const override = await send({ message: "Override model question", model: "gpt-4o" });
    expect(override.statusCode, override.body).toBe(201);
    expect((override.json() as { model: string }).model).toBe("gpt-4o");
    expect(receivedBodies[0]).toContain('"model":"gpt-4o"');

    const restricted = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}/ai/policies`,
      headers: auth,
      payload: { allowedModels: ["gpt-base", "gpt-4o-mini"] },
    });
    expect(restricted.statusCode, restricted.body).toBe(200);
    const blocked = await send({ message: "Blocked model question", model: "gpt-4o" });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.body).toContain("ai_model_not_allowed");
    const allowed = await send({ message: "Allowed model question", model: "gpt-4o-mini" });
    expect(allowed.statusCode, allowed.body).toBe(201);
    expect((allowed.json() as { model: string }).model).toBe("gpt-4o-mini");

    const invalid = await send({ message: "Invalid model question", model: "bad model with spaces" });
    expect(invalid.statusCode).toBe(400);
    const empty = await send({ message: "Empty model question", model: "" });
    expect(empty.statusCode).toBe(400);
  });
});
