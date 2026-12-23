import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - AI chat text file attachments", () => {
  test("attaches and removes text files in the chat composer", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("chat-attach"), "Chat Attach User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Chat Attachments ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/ai?tab=chat");
      await expect(page.getByLabel("Message to Lume AI")).toBeVisible();
      await page.getByLabel("Attach text files").setInputFiles([
        { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Project launch is on Friday.") },
        { name: "plan.md", mimeType: "text/markdown", buffer: Buffer.from("# Plan\n- Ship the beta") },
      ]);
      await expect(page.getByText("notes.txt", { exact: true })).toBeVisible();
      await expect(page.getByText("plan.md", { exact: true })).toBeVisible();
      await expect(page.locator("#ai-chat-input")).toHaveAttribute("placeholder", /2 attached file/);
      await page.getByRole("button", { name: "Remove attached file notes.txt", exact: true }).click();
      await expect(page.getByText("notes.txt", { exact: true })).toHaveCount(0);
      await expect(page.locator("#ai-chat-input")).toHaveAttribute("placeholder", /1 attached file/);
      await page.getByRole("button", { name: "Remove attached file plan.md", exact: true }).click();
      await expect(page.getByText("plan.md", { exact: true })).toHaveCount(0);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });

  test("sends an attached file as context and keeps its name in chat history", async ({ page }) => {
    test.skip(
      Boolean(process.env.LUME_E2E_URL) &&
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(process.env.LUME_E2E_URL ?? ""),
      "Requires a local fake AI provider reachable by the server.",
    );
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("chat-attach-send"), "Chat Attach Sender");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Chat Attachments Send ${Date.now()}` },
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
          if (request.method === "POST" && request.url === "/api/generate") {
            received.push(body);
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify({ response: "Answer from Lume E2E AI." }));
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

      await page.goto("/app/ai?tab=chat");
      await page.getByLabel("Attach text files").setInputFiles({
        name: "notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Project launch is on Friday. Budget is approved."),
      });
      await expect(page.getByText("notes.txt", { exact: true })).toBeVisible();
      await page.getByLabel("Message to Lume AI").fill("When is launch?");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("Answer from Lume E2E AI.")).toBeVisible();
      await expect(page.getByText("notes.txt", { exact: true })).toBeVisible();
      await expect.poll(() => received.length).toBeGreaterThan(0);
      expect(received[0]).toContain("Project launch is on Friday.");
      expect(received[0]).toContain("notes.txt");

      await page.reload();
      const conversations = page.getByRole("list", { name: "Conversations" });
      await expect(conversations.getByRole("button", { name: "When is launch?", exact: true })).toBeVisible();
      await conversations.getByRole("button", { name: "When is launch?", exact: true }).click();
      await expect(page.getByText("Answer from Lume E2E AI.")).toBeVisible();
      await expect(page.getByText("notes.txt", { exact: true })).toBeVisible();
      await page
        .getByRole("button", { name: "Remove attached file notes.txt", exact: true })
        .waitFor({ state: "detached" });
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
      if (fakeServer) await new Promise<void>((resolve) => fakeServer!.close(() => resolve()));
    }
  });
});
