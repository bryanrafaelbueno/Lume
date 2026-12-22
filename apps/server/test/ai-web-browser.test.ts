import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import { browseUrls, extractUrlsFromText, fetchPageText } from "../src/services/webBrowser";

let built: BuiltApp;
let fakeServer: http.Server;
let fakeOrigin = "";
let articleFetches = 0;
const receivedAi: string[] = [];
const receivedSearch: string[] = [];

beforeAll(async () => {
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "ai-web-browser-secret",
      allowPrivateWebhooks: true,
    },
    memoryDb: true,
  });
  fakeServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.url?.endsWith("/chat/completions")) {
        receivedAi.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: "Browser answer." } }] }));
        return;
      }
      if (req.url === "/search") {
        receivedSearch.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            results: [
              {
                title: "Search Result",
                url: `${fakeOrigin}/article`,
                content: "Search snippet about Lume.",
              },
            ],
          }),
        );
        return;
      }
      if (req.url === "/article") {
        articleFetches += 1;
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(
          "<html><head><title>Lume Article</title><script>badScript()</script></head><body><h1>Lume Article</h1><p>Detailed page content about Lume browsing.</p></body></html>",
        );
        return;
      }
      if (req.url === "/article2") {
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        res.end("Second page plain text content.");
        return;
      }
      if (req.url === "/image") {
        res.writeHead(200, { "content-type": "image/png" });
        res.end("binary");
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

async function setupWorkspace(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const reg = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`,
      name: "Browser User",
      password: "StrongPassword123",
    },
  });
  expect(reg.statusCode, reg.body).toBe(201);
  const setCookie = reg.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  const csrf = (reg.json() as { csrfToken: string }).csrfToken;
  const headers = { cookie, "x-csrf-token": csrf };
  const ws = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers,
    payload: { name: `${prefix} WS ${stamp}` },
  });
  expect(ws.statusCode, ws.body).toBe(201);
  const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
  const configured = await built.app.inject({
    method: "PUT",
    url: `/api/workspaces/${workspaceId}/ai/config`,
    headers,
    payload: { provider: "openai", apiKey: "sk-browser-key", baseUrl: `${fakeOrigin}/v1`, model: "gpt-4o-mini" },
  });
  expect(configured.statusCode, configured.body).toBe(200);
  return { workspaceId, headers, cookie };
}

describe("AI web browsing and governance", () => {
  it("browses URLs linked in chat when enabled, respects the workspace toggle and skips browsing when disabled", async () => {
    const { workspaceId, headers, cookie } = await setupWorkspace("AI Browser Direct");
    const base = `/api/workspaces/${workspaceId}`;
    const invalid = await built.app.inject({
      method: "PATCH",
      url: base,
      headers,
      payload: { settings: { aiBrowserEnabled: "yes" } },
    });
    expect(invalid.statusCode).toBe(400);
    const enabled = await built.app.inject({
      method: "PATCH",
      url: base,
      headers,
      payload: { settings: { aiBrowserEnabled: true } },
    });
    expect(enabled.statusCode, enabled.body).toBe(200);
    const status = await built.app.inject({ method: "GET", url: `${base}/ai/status`, headers: { cookie } });
    expect(status.json() as unknown).toMatchObject({ webSearch: { browserEnabled: true } });

    articleFetches = 0;
    receivedAi.length = 0;
    const direct = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: {
        message: `Summarize ${fakeOrigin}/article.`,
        useConnectors: false,
        useWebSearch: true,
      },
    });
    expect(direct.statusCode, direct.body).toBe(201);
    expect(articleFetches).toBe(1);
    const aiPayload = JSON.parse(receivedAi.at(-1)!) as { messages: Array<{ role: string; content: string }> };
    expect(aiPayload.messages[0]?.content).toContain("Web pages were fetched");
    expect(aiPayload.messages.at(-1)?.content).toContain("Detailed page content about Lume browsing.");
    expect(aiPayload.messages.at(-1)?.content).not.toContain("badScript");
    const directBody = direct.json() as { citations: Array<{ pageId: string; title: string }> };
    expect(directBody.citations).toEqual(
      expect.arrayContaining([expect.objectContaining({ pageId: `web:${fakeOrigin}/article`, title: "Lume Article" })]),
    );

    // Per-message toggle off skips browsing even when enabled in the workspace.
    articleFetches = 0;
    const noWeb = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: {
        message: `Summarize ${fakeOrigin}/article.`,
        useConnectors: false,
        useWebSearch: false,
      },
    });
    expect(noWeb.statusCode, noWeb.body).toBe(201);
    expect(articleFetches).toBe(0);

    // Disabling browser governance stops fetching linked pages.
    const disabled = await built.app.inject({
      method: "PATCH",
      url: base,
      headers,
      payload: { settings: { aiBrowserEnabled: false } },
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    articleFetches = 0;
    receivedAi.length = 0;
    const blocked = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: {
        message: `Summarize ${fakeOrigin}/article.`,
        useConnectors: false,
        useWebSearch: true,
      },
    });
    expect(blocked.statusCode, blocked.body).toBe(201);
    expect(articleFetches).toBe(0);
    expect(JSON.parse(receivedAi.at(-1)!).messages.at(-1).content).not.toContain(
      "Detailed page content about Lume browsing.",
    );
  });

  it("combines web search results with fetched page content only when browser governance is enabled", async () => {
    const { workspaceId, headers } = await setupWorkspace("AI Browser Search");
    const base = `/api/workspaces/${workspaceId}`;
    const savedSearch = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/web-search-config`,
      headers,
      payload: { provider: "tavily", apiKey: "tvly-browser-secret", baseUrl: fakeOrigin },
    });
    expect(savedSearch.statusCode, savedSearch.body).toBe(200);
    const enabled = await built.app.inject({
      method: "PATCH",
      url: base,
      headers,
      payload: { settings: { aiWebSearch: true, aiBrowserEnabled: true } },
    });
    expect(enabled.statusCode, enabled.body).toBe(200);

    articleFetches = 0;
    receivedSearch.length = 0;
    receivedAi.length = 0;
    const chat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: { message: "What is new with Lume?", useConnectors: false, useWebSearch: true },
    });
    expect(chat.statusCode, chat.body).toBe(201);
    expect(receivedSearch).toHaveLength(1);
    expect(articleFetches).toBe(1);
    const aiPayload = JSON.parse(receivedAi.at(-1)!) as { messages: Array<{ content: string }> };
    expect(aiPayload.messages[0]?.content).toContain("Fetched page content is included");
    expect(aiPayload.messages.at(-1)?.content).toContain("Search snippet about Lume.");
    expect(aiPayload.messages.at(-1)?.content).toContain("Detailed page content about Lume browsing.");
    expect(chat.json() as unknown).toMatchObject({
      citations: [expect.objectContaining({ pageId: `web:${fakeOrigin}/article`, title: "Lume Article" })],
    });

    // Browser off: search still runs but pages are not fetched.
    await built.app.inject({
      method: "PATCH",
      url: base,
      headers,
      payload: { settings: { aiBrowserEnabled: false } },
    });
    articleFetches = 0;
    receivedAi.length = 0;
    const searchOnly = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers,
      payload: { message: "What is new with Lume?", useConnectors: false, useWebSearch: true },
    });
    expect(searchOnly.statusCode, searchOnly.body).toBe(201);
    expect(articleFetches).toBe(0);
    const searchOnlyPayload = JSON.parse(receivedAi.at(-1)!) as { messages: Array<{ content: string }> };
    expect(searchOnlyPayload.messages.at(-1)?.content).toContain("Search snippet about Lume.");
    expect(searchOnlyPayload.messages.at(-1)?.content).not.toContain("Detailed page content about Lume browsing.");
  });

  it("extracts URLs safely and blocks private destinations when private webhooks are not allowed", async () => {
    expect(extractUrlsFromText("See https://example.com/a, and https://example.com/a.")).toEqual([
      "https://example.com/a",
    ]);
    expect(
      extractUrlsFromText(
        "Compare http://example.com/one) and https://example.com/two, then https://example.com/three",
      ),
    ).toEqual(["http://example.com/one", "https://example.com/two"]);
    expect(extractUrlsFromText("No links here")).toEqual([]);

    const blocked = await fetchPageText(`${fakeOrigin}/article`, { allowPrivate: false });
    expect(blocked).toBeNull();
    const allowed = await fetchPageText(`${fakeOrigin}/article`, { allowPrivate: true });
    expect(allowed).toMatchObject({ title: "Lume Article" });
    expect(allowed?.text).toContain("Detailed page content about Lume browsing.");
    const plain = await fetchPageText(`${fakeOrigin}/article2`, { allowPrivate: true });
    expect(plain?.text).toBe("Second page plain text content.");
    const image = await fetchPageText(`${fakeOrigin}/image`, { allowPrivate: true });
    expect(image).toBeNull();
    const pages = await browseUrls([`${fakeOrigin}/article`, `${fakeOrigin}/article2`, `${fakeOrigin}/image`], {
      allowPrivate: true,
    });
    expect(pages).toHaveLength(2);
  });
});
