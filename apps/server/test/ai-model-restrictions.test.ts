import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let fakeProvider: http.Server;
let fakeBaseUrl = "";
const received: Array<{ body: string }> = [];

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "ai-model-restrictions-secret" },
    memoryDb: true,
  });
  fakeProvider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push({ body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "Allowed model response." } }] }));
    });
  });
  await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeProvider.address();
  if (!address || typeof address === "string") throw new Error("missing fake provider port");
  fakeBaseUrl = `http://127.0.0.1:${address.port}/v1`;
});
afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
});

async function register(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`,
      name: "AI Policy User",
      password: "StrongPassword123",
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

describe("Workspace AI model restrictions", () => {
  it("validates allowed models, blocks disallowed models in AI calls and lets admins update the policy", async () => {
    const owner = await register("ai-models");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `AI Models WS ${Date.now()}` },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;
    const base = `/api/workspaces/${workspaceId}`;

    const configured = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/config`,
      headers: headers(owner),
      payload: { provider: "openai", apiKey: "sk-model-key", baseUrl: fakeBaseUrl, model: "gpt-4o-mini" },
    });
    expect(configured.statusCode, configured.body).toBe(200);

    const setPolicy = (allowedModels: string[]) =>
      built.app.inject({
        method: "PATCH",
        url: `${base}/ai/policies`,
        headers: headers(owner),
        payload: { allowedModels },
      });

    // Invalid allowlists are rejected.
    for (const invalid of [
      ["bad model"],
      [""],
      ["gpt-4o", "GPT-4O"],
      Array.from({ length: 51 }, (_, i) => `model-${i}`),
    ]) {
      const response = await setPolicy(invalid);
      expect(response.statusCode, JSON.stringify(invalid)).toBe(400);
    }

    const policy = await setPolicy(["claude-*"]);
    expect(policy.statusCode, policy.body).toBe(200);
    expect(policy.json() as unknown).toMatchObject({ policy: { allowedModels: ["claude-*"] } });
    const status = await built.app.inject({
      method: "GET",
      url: `${base}/ai/status`,
      headers: { cookie: owner.cookie },
    });
    expect(status.json() as unknown).toMatchObject({ policy: { allowedModels: ["claude-*"] } });

    // The configured gpt model is blocked for chat and writing before any provider request.
    received.length = 0;
    const blockedChat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Hello", useConnectors: false, useWebSearch: false },
    });
    expect(blockedChat.statusCode, blockedChat.body).toBe(403);
    expect(blockedChat.json() as unknown).toMatchObject({ code: "ai_model_not_allowed" });
    expect(blockedChat.body).toContain("gpt-4o-mini");
    expect(blockedChat.body).toContain("claude-*");
    const blockedWrite = await built.app.inject({
      method: "POST",
      url: `${base}/ai/write`,
      headers: headers(owner),
      payload: { action: "improve", text: "Hello world" },
    });
    expect(blockedWrite.statusCode, blockedWrite.body).toBe(403);
    expect(received).toHaveLength(0);

    // Agent models and workspace AI configuration also respect the allowlist.
    const blockedAgent = await built.app.inject({
      method: "POST",
      url: `${base}/ai/agents`,
      headers: headers(owner),
      payload: { name: "Blocked model agent", model: "gpt-4o" },
    });
    expect(blockedAgent.statusCode).toBe(400);
    const allowedAgent = await built.app.inject({
      method: "POST",
      url: `${base}/ai/agents`,
      headers: headers(owner),
      payload: { name: "Allowed model agent", model: "claude-3-5-haiku-latest" },
    });
    expect(allowedAgent.statusCode, allowedAgent.body).toBe(201);
    const agentId = (allowedAgent.json() as { agent: { id: string } }).agent.id;
    const blockedAgentPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/agents/${agentId}`,
      headers: headers(owner),
      payload: { model: "gpt-4o" },
    });
    expect(blockedAgentPatch.statusCode).toBe(400);

    const blockedConfig = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/config`,
      headers: headers(owner),
      payload: { provider: "openai", apiKey: "sk-model-key", baseUrl: fakeBaseUrl, model: "gpt-4o" },
    });
    expect(blockedConfig.statusCode).toBe(400);
    expect(blockedConfig.body).toContain("gpt-4o");
    const allowedConfig = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/config`,
      headers: headers(owner),
      payload: {
        provider: "openai",
        apiKey: "sk-model-key",
        baseUrl: fakeBaseUrl,
        model: "claude-3-5-haiku-latest",
      },
    });
    expect(allowedConfig.statusCode, allowedConfig.body).toBe(200);

    received.length = 0;
    const allowedChat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Hello", useConnectors: false, useWebSearch: false },
    });
    expect(allowedChat.statusCode, allowedChat.body).toBe(201);
    expect(received).toHaveLength(1);
    expect(JSON.parse(received[0]!.body)).toMatchObject({ model: "claude-3-5-haiku-latest" });

    // Switching the allowlist blocks the previously allowed model and empty list removes the restriction.
    const switchPolicy = await setPolicy(["gpt-4o*"]);
    expect(switchPolicy.statusCode, switchPolicy.body).toBe(200);
    const blockedAfterSwitch = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Hello again", useConnectors: false, useWebSearch: false },
    });
    expect(blockedAfterSwitch.statusCode).toBe(403);

    const clearPolicy = await setPolicy([]);
    expect(clearPolicy.statusCode, clearPolicy.body).toBe(200);
    const chatAfterClear = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Hello again", useConnectors: false, useWebSearch: false },
    });
    expect(chatAfterClear.statusCode, chatAfterClear.body).toBe(201);
    const configAfterClear = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/config`,
      headers: headers(owner),
      payload: { provider: "openai", apiKey: "sk-model-key", baseUrl: fakeBaseUrl, model: "gpt-4o" },
    });
    expect(configAfterClear.statusCode, configAfterClear.body).toBe(200);

    // Only owners/admins can change the policy.
    const member = await register("ai-models-member");
    await built.ctx.db.query(
      "INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at) VALUES ($1, $2, 'member', 'active', now())",
      [workspaceId, member.userId],
    );
    const memberPolicy = await built.app.inject({
      method: "PATCH",
      url: `${base}/ai/policies`,
      headers: headers(member),
      payload: { allowedModels: ["gpt-4o"] },
    });
    expect(memberPolicy.statusCode).toBe(403);
  });
});
