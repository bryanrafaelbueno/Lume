import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - AI web browsing", () => {
  test("governs web browsing in workspace AI settings", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("ai-browser-settings"), "AI Browser Settings User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `AI Browser Settings Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/settings?tab=ai");
      await expect(page.getByRole("heading", { name: "Web search", exact: true })).toBeVisible();
      const browserToggle = page.getByLabel("Allow AI to browse web pages");
      await expect(browserToggle).toBeVisible();
      await expect(browserToggle).not.toBeChecked();
      await browserToggle.check();
      await page.getByRole("button", { name: "Save web search", exact: true }).click();
      await expect(page.getByText("Web search settings saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/status`);
          const body = (await response.json()) as { webSearch: { browserEnabled?: boolean } };
          return Boolean(body.webSearch.browserEnabled);
        })
        .toBe(true);
      await page.reload();
      await expect(page.getByLabel("Allow AI to browse web pages")).toBeChecked();
      await page.getByLabel("Allow AI to browse web pages").uncheck();
      await page.getByRole("button", { name: "Save web search", exact: true }).click();
      await expect(page.getByText("Web search settings saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/status`);
          const body = (await response.json()) as { webSearch: { browserEnabled?: boolean } };
          return Boolean(body.webSearch.browserEnabled);
        })
        .toBe(false);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });

  test("browses a linked page in chat and shows its content as an external citation", async ({ page }) => {
    test.skip(
      Boolean(process.env.LUME_E2E_URL) &&
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(process.env.LUME_E2E_URL ?? ""),
      "Requires local fake AI and web page servers reachable by the API.",
    );
    test.setTimeout(150_000);
    const user = await registerViaApi(page.request, uniqueEmail("ai-browser-chat"), "AI Browser Chat User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `AI Browser Chat Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    let fakeServer: Server | null = null;
    let articleFetches = 0;
    const receivedAi: Array<{ prompt?: string; system?: string }> = [];
    try {
      fakeServer = createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => {
          body += String(chunk);
        });
        request.on("end", () => {
          if (request.url === "/article") {
            articleFetches += 1;
            response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
            response.end(
              "<html><head><title>Lume Article</title></head><body><h1>Lume Article</h1><p>Detailed page content about Lume browsing.</p></body></html>",
            );
            return;
          }
          if (request.method === "POST" && request.url === "/api/generate") {
            try {
              const parsed = JSON.parse(body) as { prompt?: string; system?: string };
              receivedAi.push({ prompt: parsed.prompt, system: parsed.system });
            } catch {
              receivedAi.push({});
            }
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify({ response: "Browser answer from E2E." }));
            return;
          }
          if (request.method === "POST" && request.url === "/search") {
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify({ results: [] }));
            return;
          }
          response.writeHead(404);
          response.end();
        });
      });
      await new Promise<void>((resolve) => fakeServer!.listen(0, "127.0.0.1", () => resolve()));
      const address = fakeServer.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const fakeOrigin = `http://127.0.0.1:${port}`;

      const configuredAi = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { provider: "ollama", baseUrl: fakeOrigin, model: "e2e-ollama" },
      });
      expect(configuredAi.ok(), await configuredAi.text()).toBeTruthy();
      const savedSearch = await page.request.put(`/api/workspaces/${workspaceId}/ai/web-search-config`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { provider: "tavily", apiKey: "tvly-browser-secret", baseUrl: fakeOrigin },
      });
      expect(savedSearch.ok(), await savedSearch.text()).toBeTruthy();
      const enabled = await page.request.patch(`/api/workspaces/${workspaceId}`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { settings: { aiWebSearch: true, aiBrowserEnabled: true } },
      });
      expect(enabled.ok(), await enabled.text()).toBeTruthy();

      await page.goto("/app/ai?tab=chat");
      const webToggle = page.getByLabel("Search the web");
      await expect(webToggle).toBeVisible();
      await expect(webToggle).toBeChecked();
      await page.getByLabel("Message to Lume AI").fill(`Summarize ${fakeOrigin}/article`);
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("Browser answer from E2E.")).toBeVisible();
      await expect.poll(() => articleFetches).toBeGreaterThan(0);
      await expect.poll(() => receivedAi.length).toBeGreaterThan(0);
      expect(receivedAi[0]?.system).toContain("Web pages were fetched");
      expect(receivedAi[0]?.prompt).toContain("Detailed page content about Lume browsing.");
      const citation = page.getByRole("link", { name: "Lume Article" });
      await expect(citation).toBeVisible();
      await expect(citation).toHaveAttribute("href", `${fakeOrigin}/article`);
      await expect(citation).toHaveAttribute("target", "_blank");
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
      if (fakeServer) await new Promise<void>((resolve) => fakeServer!.close(() => resolve()));
    }
  });
});
