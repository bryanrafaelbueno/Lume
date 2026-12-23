import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - AI chat history search", () => {
  test("shows Pages and Chats tabs in workspace search", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("chat-history"), "Chat History User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Chat History ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/search");
      await expect(page.getByRole("tab", { name: "Pages", exact: true })).toHaveAttribute("aria-selected", "true");
      await page.getByRole("tab", { name: "Chats", exact: true }).click();
      await expect(page.getByRole("tab", { name: "Chats", exact: true })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByLabel("Search chat history")).toBeVisible();
      await expect(page.getByText("No chats yet", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(/\/app\/search\?.*tab=chats/);
      await page.getByRole("tab", { name: "Pages", exact: true }).click();
      await expect(page.getByLabel("Search workspace")).toBeVisible();
      await expect(page.getByLabel("Title only")).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });

  test("searches chat history by message content and opens the conversation", async ({ page }) => {
    test.skip(
      Boolean(process.env.LUME_E2E_URL) &&
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(process.env.LUME_E2E_URL ?? ""),
      "Requires a local fake AI provider reachable by the server.",
    );
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("chat-history-send"), "Chat History Sender");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Chat History Send ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    let fakeServer: Server | null = null;
    try {
      fakeServer = createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => {
          body += String(chunk);
        });
        request.on("end", () => {
          if (request.method === "POST" && request.url?.includes("/chat/completions")) {
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify({ choices: [{ message: { content: "Model answer from Lume E2E AI." } }] }));
            return;
          }
          response.writeHead(404);
          response.end();
        });
      });
      await new Promise<void>((resolve) => fakeServer!.listen(0, "127.0.0.1", () => resolve()));
      const address = fakeServer.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const configuredAi = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: {
          provider: "openai",
          apiKey: "sk-e2e-history",
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: "gpt-4o-mini",
        },
      });
      expect(configuredAi.ok(), await configuredAi.text()).toBeTruthy();

      await page.goto("/app/ai?tab=chat");
      await page.getByLabel("Message to Lume AI").fill("Find the launch checklist");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("Model answer from Lume E2E AI.")).toBeVisible();

      await page.goto("/app/search");
      await page.getByRole("tab", { name: "Chats", exact: true }).click();
      const searchInput = page.locator("#search-input");
      await expect(searchInput).toHaveAttribute("placeholder", "Search your chat history...");
      const resultLink = page.getByRole("link", { name: /Find the launch checklist/ });
      await expect(resultLink).toBeVisible();

      await searchInput.fill("Model answer from Lume E2E AI");
      await expect(resultLink).toBeVisible();
      await expect(resultLink.getByText("Model answer from Lume E2E AI", { exact: false })).toBeVisible();

      await searchInput.fill("no matching phrase");
      await expect(page.getByText("No chats found", { exact: true })).toBeVisible();

      await searchInput.fill("launch checklist");
      await expect(resultLink).toBeVisible();
      await resultLink.click();
      await expect(page).toHaveURL(/\/app\/ai\?tab=chat&session=ais_/);
      await expect(page.locator(".comment").getByText("Find the launch checklist", { exact: true })).toBeVisible();
      await expect(page.locator(".comment").getByText("Model answer from Lume E2E AI.")).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
      if (fakeServer) await new Promise<void>((resolve) => fakeServer!.close(() => resolve()));
    }
  });
});
