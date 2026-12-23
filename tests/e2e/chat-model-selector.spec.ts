import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - AI chat model selector", () => {
  test("shows the chat model selector with Automatic by default", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("chat-model"), "Chat Model User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Chat Model ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/ai?tab=chat");
      await expect(page.getByLabel("Message to Lume AI")).toBeVisible();
      await expect(page.getByRole("combobox", { name: "Model", exact: true })).toBeVisible();
      await expect(page.getByRole("combobox", { name: "Model", exact: true })).toContainText("Automatic");
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });

  test("lets the user choose a model for chat messages", async ({ page }) => {
    test.skip(
      Boolean(process.env.LUME_E2E_URL) &&
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(process.env.LUME_E2E_URL ?? ""),
      "Requires a local fake AI provider reachable by the server.",
    );
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("chat-model-send"), "Chat Model Sender");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Chat Model Send ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    let fakeServer: Server | null = null;
    const received: string[] = [];
    try {
      fakeServer = createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => {
          body += String(chunk);
        });
        request.on("end", () => {
          if (request.method === "POST" && request.url?.includes("/chat/completions")) {
            received.push(body);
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
      const fakeOrigin = `http://127.0.0.1:${port}`;
      const configuredAi = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { provider: "openai", apiKey: "sk-e2e-model", baseUrl: `${fakeOrigin}/v1`, model: "gpt-base" },
      });
      expect(configuredAi.ok(), await configuredAi.text()).toBeTruthy();

      await page.goto("/app/ai?tab=chat");
      const modelCombo = page.getByRole("combobox", { name: "Model", exact: true });
      await expect(modelCombo).toContainText("Automatic (gpt-base)");
      await modelCombo.click();
      await page.getByRole("listbox", { name: "Model" }).getByRole("option", { name: "gpt-4o", exact: true }).click();
      await expect(modelCombo).toContainText("gpt-4o");
      await page.getByLabel("Message to Lume AI").fill("Which model answers?");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("Model answer from Lume E2E AI.")).toBeVisible();
      await expect.poll(() => received.length).toBeGreaterThan(0);
      expect(received[0]).toContain('"model":"gpt-4o"');

      await modelCombo.click();
      await page
        .getByRole("listbox", { name: "Model" })
        .getByRole("option", { name: "Automatic (gpt-base)", exact: true })
        .click();
      await page.getByLabel("Message to Lume AI").fill("Back to automatic");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect.poll(() => received.length).toBeGreaterThan(1);
      expect(received[1]).toContain('"model":"gpt-base"');
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
      if (fakeServer) await new Promise<void>((resolve) => fakeServer!.close(() => resolve()));
    }
  });
});
