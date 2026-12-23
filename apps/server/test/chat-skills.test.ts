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
        res.end(JSON.stringify({ choices: [{ message: { content: "Skill answer from provider." } }] }));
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
      signingSecret: "chat-skills-secret",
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
    payload: { email: `chat-skill-${Date.now()}@example.com`, name: "Chat Skill Owner", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  const csrf = (response.json() as { csrfToken: string }).csrfToken;
  const auth = { cookie, "x-csrf-token": csrf };
  const ws = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    payload: { name: `Chat Skills WS ${Date.now()}` },
    headers: auth,
  });
  expect(ws.statusCode, ws.body).toBe(201);
  const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
  const configured = await built.app.inject({
    method: "PUT",
    url: `/api/workspaces/${workspaceId}/ai/config`,
    headers: auth,
    payload: { provider: "openai", apiKey: "sk-test", baseUrl: fakeBaseUrl, model: "gpt-test" },
  });
  expect(configured.statusCode, configured.body).toBe(200);
  return { workspaceId, headers: auth };
}

describe("AI chat skills", () => {
  it("applies a selected skill to the chat prompt and respects workspace skill governance", async () => {
    const { workspaceId, headers: auth } = await ownerContext();
    const skill = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/skills`,
      headers: auth,
      payload: {
        name: "Meeting recap",
        description: "Summarizes meetings",
        instructions: "Always list owners and deadlines.",
      },
    });
    expect(skill.statusCode, skill.body).toBe(201);
    const skillId = (skill.json() as { skill: { id: string } }).skill.id;

    receivedBodies.length = 0;
    const chat = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/chat`,
      headers: auth,
      payload: {
        message: "Summarize the sync",
        skillId,
        useConnectors: false,
        useWebSearch: false,
      },
    });
    expect(chat.statusCode, chat.body).toBe(201);
    expect((chat.json() as { message: { content: string } }).message.content).toBe("Skill answer from provider.");
    expect(receivedBodies).toHaveLength(1);
    expect(receivedBodies[0]).toContain("Skill name: Meeting recap");
    expect(receivedBodies[0]).toContain("Always list owners and deadlines.");
    expect(receivedBodies[0]).toContain("Skill description: Summarizes meetings");

    receivedBodies.length = 0;
    const plain = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/chat`,
      headers: auth,
      payload: { message: "Plain question", useConnectors: false, useWebSearch: false },
    });
    expect(plain.statusCode, plain.body).toBe(201);
    expect(receivedBodies[0]).not.toContain("Skill name: Meeting recap");

    const missingSkill = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/chat`,
      headers: auth,
      payload: { message: "Unknown skill", skillId: "skill_missing", useConnectors: false, useWebSearch: false },
    });
    expect(missingSkill.statusCode).toBe(404);

    const disabled = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: auth,
      payload: { settings: { disableSkills: true } },
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    const blocked = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/chat`,
      headers: auth,
      payload: { message: "Blocked skill", skillId, useConnectors: false, useWebSearch: false },
    });
    expect(blocked.statusCode).toBe(403);
  });
});
