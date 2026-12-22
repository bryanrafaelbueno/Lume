import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let fakeServer: http.Server;
let fakeOrigin = "";
const receivedAi: Array<{ auth?: string; body: string; url?: string }> = [];
const receivedSearch: Array<{ body: string; headers: http.IncomingHttpHeaders; url?: string }> = [];

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "ai-memory-web-test-secret" },
    memoryDb: true,
  });
  fakeServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.url?.endsWith("/chat/completions")) {
        receivedAi.push({ auth: req.headers.authorization, body, url: req.url });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: "Answer using the supplied context." } }] }));
        return;
      }
      if (req.url === "/search") {
        receivedSearch.push({ body, headers: req.headers, url: req.url });
        const parsed = JSON.parse(body || "{}") as { api_key?: string; q?: string };
        res.writeHead(200, { "content-type": "application/json" });
        if (parsed.api_key !== undefined || parsed.q === undefined) {
          res.end(
            JSON.stringify({
              results: [
                {
                  title: "Lume web result",
                  url: "https://example.com/lume-news",
                  content: "Fresh web snippet about Lume updates.",
                },
              ],
            }),
          );
        } else {
          res.end(
            JSON.stringify({
              organic: [
                {
                  title: "Serper result",
                  link: "https://example.com/serper-result",
                  snippet: "Serper snippet.",
                },
              ],
            }),
          );
        }
        return;
      }
      if (req.url?.startsWith("/res/v1/web/search")) {
        receivedSearch.push({ body, headers: req.headers, url: req.url });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            web: {
              results: [
                {
                  title: "Brave result",
                  url: "https://example.com/brave-result",
                  description: "Brave snippet.",
                },
              ],
            },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((resolve) => fakeServer.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeServer.address();
  if (!address || typeof address === "string") throw new Error("missing fake server port");
  fakeOrigin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeServer.close(() => resolve()));
});

async function createWorkspace(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const reg = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`,
      name: "AI Owner",
      password: "StrongPassword123",
    },
  });
  expect(reg.statusCode, reg.body).toBe(201);
  const setCookie = reg.headers["set-cookie"];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
  const csrf = (reg.json() as { csrfToken: string }).csrfToken;
  const headers = { cookie, "x-csrf-token": csrf };
  const wsRes = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers,
    payload: { name: `${prefix} WS ${stamp}` },
  });
  expect(wsRes.statusCode, wsRes.body).toBe(201);
  const workspace = (wsRes.json() as { workspace: { id: string } }).workspace;
  return { workspace, headers, cookie };
}

describe("Workspace AI web search and memories", () => {
  it("configures an encrypted web search provider, enforces workspace governance and adds web citations to chat", async () => {
    const { workspace, headers, cookie } = await createWorkspace("AI Web");
    const base = `/api/workspaces/${workspace.id}`;

    const initial = await built.app.inject({ method: "GET", url: `${base}/ai/web-search-config`, headers: { cookie } });
    expect(initial.statusCode, initial.body).toBe(200);
    expect((initial.json() as { config: Record<string, unknown> }).config).toMatchObject({
      provider: "none",
      configured: false,
      hasApiKey: false,
    });

    const missingKey = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/web-search-config`,
      headers,
      payload: { provider: "tavily" },
    });
    expect(missingKey.statusCode).toBe(400);

    const invalidUrl = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/web-search-config`,
      headers,
      payload: { provider: "tavily", apiKey: "tvly-test-secret", baseUrl: "ftp://example.com" },
    });
    expect(invalidUrl.statusCode).toBe(400);

    const saved = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/web-search-config`,
      headers,
      payload: { provider: "tavily", apiKey: "tvly-test-secret", baseUrl: fakeOrigin },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const savedConfig = (saved.json() as { config: Record<string, unknown> }).config;
    expect(savedConfig).toMatchObject({
      provider: "tavily",
      configured: true,
      hasApiKey: true,
      baseUrl: fakeOrigin,
      source: "workspace",
    });
    expect(JSON.stringify(savedConfig)).not.toContain("tvly-test-secret");

    const statusBefore = await built.app.inject({ method: "GET", url: `${base}/ai/status`, headers: { cookie } });
    expect(statusBefore.statusCode, statusBefore.body).toBe(200);
    expect(statusBefore.json() as Record<string, unknown>).toMatchObject({
      webSearch: { enabled: false, configured: true, provider: "tavily" },
      memories: { enabled: true, agentMemoriesEnabled: false },
    });

    const invalidSetting = await built.app.inject({
      method: "PATCH",
      url: base,
      headers,
      payload: { settings: { aiWebSearch: "yes" } },
    });
    expect(invalidSetting.statusCode).toBe(400);

    const enableSearch = await built.app.inject({
      method: "PATCH",
      url: base,
      headers,
      payload: { settings: { aiWebSearch: true } },
    });
    expect(enableSearch.statusCode, enableSearch.body).toBe(200);

    const savedAi = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/config`,
      headers,
      payload: { provider: "openai", apiKey: "sk-test-ai-key", baseUrl: `${fakeOrigin}/v1`, model: "gpt-test" },
    });
    expect(savedAi.statusCode, savedAi.body).toBe(200);

    receivedSearch.length = 0;
    receivedAi.length = 0;
    const chat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: { message: "What is new with Lume?", useConnectors: false },
    });
    expect(chat.statusCode, chat.body).toBe(201);
    expect(receivedSearch).toHaveLength(1);
    expect(receivedSearch[0]?.url).toBe("/search");
    const searchBody = JSON.parse(receivedSearch[0]!.body) as { api_key?: string; query?: string };
    expect(searchBody.api_key).toBe("tvly-test-secret");
    expect(searchBody.query).toBe("What is new with Lume?");
    expect(receivedAi).toHaveLength(1);
    const aiBody = JSON.parse(receivedAi[0]!.body) as { messages?: Array<{ role?: string; content?: string }> };
    expect(aiBody.messages?.[0]?.content).toContain("Web search results are included");
    expect(aiBody.messages?.[aiBody.messages.length - 1]?.content).toContain("Lume web result");
    expect(aiBody.messages?.[aiBody.messages.length - 1]?.content).toContain("https://example.com/lume-news");
    const chatJson = chat.json() as {
      citations: Array<{ pageId: string; title: string }>;
      provider: string;
      redacted: boolean;
    };
    expect(chatJson.citations.some((citation) => citation.pageId === "web:https://example.com/lume-news")).toBe(true);
    expect(chatJson.provider).toBe("openai");

    // The user can turn web search off for a single chat request.
    receivedSearch.length = 0;
    const chatWithoutSearch = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: { message: "Use only my pages", useConnectors: false, useWebSearch: false },
    });
    expect(chatWithoutSearch.statusCode, chatWithoutSearch.body).toBe(201);
    expect(receivedSearch).toHaveLength(0);

    // Workspace governance disables web search for everyone.
    const disableSearch = await built.app.inject({
      method: "PATCH",
      url: base,
      headers,
      payload: { settings: { aiWebSearch: false } },
    });
    expect(disableSearch.statusCode, disableSearch.body).toBe(200);
    receivedSearch.length = 0;
    const chatDisabled = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: { message: "Search even though disabled", useConnectors: false },
    });
    expect(chatDisabled.statusCode, chatDisabled.body).toBe(201);
    expect(receivedSearch).toHaveLength(0);

    // Clearing the provider removes the encrypted key and base URL.
    const cleared = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/web-search-config`,
      headers,
      payload: { provider: "none" },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect((cleared.json() as { config: Record<string, unknown> }).config).toMatchObject({
      provider: "none",
      configured: false,
      hasApiKey: false,
      baseUrl: null,
    });

    // Brave and Serper adapters normalize their responses.
    const braveSaved = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/web-search-config`,
      headers,
      payload: { provider: "brave", apiKey: "brave-secret", baseUrl: fakeOrigin },
    });
    expect(braveSaved.statusCode, braveSaved.body).toBe(200);
    await built.app.inject({ method: "PATCH", url: base, headers, payload: { settings: { aiWebSearch: true } } });
    receivedSearch.length = 0;
    const braveChat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: { message: "Brave query", useConnectors: false },
    });
    expect(braveChat.statusCode, braveChat.body).toBe(201);
    expect(receivedSearch[0]?.headers["x-subscription-token"]).toBe("brave-secret");
    expect(
      (braveChat.json() as { citations: Array<{ pageId: string }> }).citations.some(
        (citation) => citation.pageId === "web:https://example.com/brave-result",
      ),
    ).toBe(true);

    const serperSaved = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/web-search-config`,
      headers,
      payload: { provider: "serper", apiKey: "serper-secret", baseUrl: fakeOrigin },
    });
    expect(serperSaved.statusCode, serperSaved.body).toBe(200);
    receivedSearch.length = 0;
    const serperChat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: { message: "Serper query", useConnectors: false },
    });
    expect(serperChat.statusCode, serperChat.body).toBe(201);
    expect(receivedSearch[0]?.headers["x-api-key"]).toBe("serper-secret");
    expect(
      (serperChat.json() as { citations: Array<{ pageId: string }> }).citations.some(
        (citation) => citation.pageId === "web:https://example.com/serper-result",
      ),
    ).toBe(true);
  });

  it("persists personal and agent memories, injects them into chat and respects workspace governance", async () => {
    const { workspace, headers, cookie } = await createWorkspace("AI Memory");
    const base = `/api/workspaces/${workspace.id}`;

    const savedAi = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/config`,
      headers,
      payload: { provider: "openai", apiKey: "sk-memory-ai-key", baseUrl: `${fakeOrigin}/v1`, model: "gpt-test" },
    });
    expect(savedAi.statusCode, savedAi.body).toBe(200);

    const initial = await built.app.inject({ method: "GET", url: `${base}/ai/memories`, headers: { cookie } });
    expect(initial.statusCode, initial.body).toBe(200);
    expect(initial.json() as Record<string, unknown>).toMatchObject({ enabled: true, memories: [] });

    const invalid = await built.app.inject({
      method: "POST",
      url: `${base}/ai/memories`,
      headers,
      payload: { content: "   " },
    });
    expect(invalid.statusCode).toBe(400);

    const created = await built.app.inject({
      method: "POST",
      url: `${base}/ai/memories`,
      headers,
      payload: { content: "Prefer concise bullet answers." },
    });
    expect(created.statusCode, created.body).toBe(201);
    const memory = (created.json() as { memory: { id: string; content: string; source: string } }).memory;
    expect(memory.content).toBe("Prefer concise bullet answers.");
    expect(memory.source).toBe("manual");

    const updated = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/memories/${memory.id}`,
      headers,
      payload: { content: "Prefer concise bullet answers with owners." },
    });
    expect(updated.statusCode, updated.body).toBe(200);
    expect((updated.json() as { memory: { content: string } }).memory.content).toBe(
      "Prefer concise bullet answers with owners.",
    );

    receivedAi.length = 0;
    const chatWithMemory = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: { message: "Draft a status update", useConnectors: false },
    });
    expect(chatWithMemory.statusCode, chatWithMemory.body).toBe(201);
    const memoryPrompt = JSON.parse(receivedAi[0]!.body) as { messages?: Array<{ content?: string }> };
    expect(memoryPrompt.messages?.[0]?.content).toContain("User memories");
    expect(memoryPrompt.messages?.[0]?.content).toContain("Prefer concise bullet answers with owners.");

    // Workspace governance: disabling memories blocks creation and stops injecting them into chat.
    const disableMemories = await built.app.inject({
      method: "PATCH",
      url: base,
      headers,
      payload: { settings: { aiMemories: false } },
    });
    expect(disableMemories.statusCode, disableMemories.body).toBe(200);
    const disabledList = await built.app.inject({ method: "GET", url: `${base}/ai/memories`, headers: { cookie } });
    expect(disabledList.json() as Record<string, unknown>).toMatchObject({ enabled: false });
    const blockedCreate = await built.app.inject({
      method: "POST",
      url: `${base}/ai/memories`,
      headers,
      payload: { content: "Should not be saved" },
    });
    expect(blockedCreate.statusCode).toBe(403);
    receivedAi.length = 0;
    const chatDisabledMemory = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: { message: "Draft a status update", useConnectors: false },
    });
    expect(chatDisabledMemory.statusCode, chatDisabledMemory.body).toBe(201);
    const disabledPrompt = JSON.parse(receivedAi[0]!.body) as { messages?: Array<{ content?: string }> };
    expect(disabledPrompt.messages?.[0]?.content).not.toContain("User memories");

    const reenable = await built.app.inject({
      method: "PATCH",
      url: base,
      headers,
      payload: { settings: { aiMemories: true } },
    });
    expect(reenable.statusCode, reenable.body).toBe(200);

    const removed = await built.app.inject({ method: "DELETE", url: `/api/ai/memories/${memory.id}`, headers });
    expect(removed.statusCode, removed.body).toBe(200);
    const afterDelete = await built.app.inject({ method: "GET", url: `${base}/ai/memories`, headers: { cookie } });
    expect((afterDelete.json() as { memories: unknown[] }).memories).toEqual([]);

    // Agent memories require explicit workspace opt-in.
    const agentRes = await built.app.inject({
      method: "POST",
      url: `${base}/ai/agents`,
      headers,
      payload: { name: "Metrics agent", instructions: "Report workspace metrics." },
    });
    expect(agentRes.statusCode, agentRes.body).toBe(201);
    const agentId = (agentRes.json() as { agent: { id: string } }).agent.id;

    const blockedAgentMemory = await built.app.inject({
      method: "POST",
      url: `/api/ai/agents/${agentId}/memories`,
      headers,
      payload: { content: "Always report metrics in USD." },
    });
    expect(blockedAgentMemory.statusCode).toBe(403);
    const disabledAgentList = await built.app.inject({
      method: "GET",
      url: `/api/ai/agents/${agentId}/memories`,
      headers: { cookie },
    });
    expect(disabledAgentList.json() as Record<string, unknown>).toMatchObject({ enabled: false, memories: [] });

    const enableAgentMemories = await built.app.inject({
      method: "PATCH",
      url: base,
      headers,
      payload: { settings: { aiAgentMemories: true } },
    });
    expect(enableAgentMemories.statusCode, enableAgentMemories.body).toBe(200);

    const agentMemoryRes = await built.app.inject({
      method: "POST",
      url: `/api/ai/agents/${agentId}/memories`,
      headers,
      payload: { content: "Always report metrics in USD." },
    });
    expect(agentMemoryRes.statusCode, agentMemoryRes.body).toBe(201);
    const agentMemory = (agentMemoryRes.json() as { memory: { id: string; content: string } }).memory;
    const agentList = await built.app.inject({
      method: "GET",
      url: `/api/ai/agents/${agentId}/memories`,
      headers: { cookie },
    });
    expect(agentList.json() as Record<string, unknown>).toMatchObject({
      enabled: true,
      memories: [{ content: "Always report metrics in USD." }],
    });

    receivedAi.length = 0;
    const agentChat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: { message: "Summarize metrics", agentId, useConnectors: false },
    });
    expect(agentChat.statusCode, agentChat.body).toBe(201);
    const agentPrompt = JSON.parse(receivedAi[0]!.body) as { messages?: Array<{ content?: string }> };
    expect(agentPrompt.messages?.[0]?.content).toContain("Agent memories");
    expect(agentPrompt.messages?.[0]?.content).toContain("Always report metrics in USD.");

    const agentMemoryDelete = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/memories/${agentMemory.id}`,
      headers,
    });
    expect(agentMemoryDelete.statusCode, agentMemoryDelete.body).toBe(200);
    const agentAfterDelete = await built.app.inject({
      method: "GET",
      url: `/api/ai/agents/${agentId}/memories`,
      headers: { cookie },
    });
    expect((agentAfterDelete.json() as { memories: unknown[] }).memories).toEqual([]);
  });
});
