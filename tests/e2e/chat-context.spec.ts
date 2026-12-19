import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - Lume AI chat page context", () => {
  test("attaches a page as context, toggles connected apps search and shows the answer with the attached page", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const workspaces = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = workspaces.workspaces[0]!.id;
    const stamp = Date.now();
    const pageTitle = `Chat Context ${stamp}`;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: pageTitle, text: "The launch date is July 14 and the owner is Maya." },
      session.csrfToken,
    );
    const contextPageId = created.page.id;
    let fakeAi: Server | null = null;
    let previousAiProvider = "none";
    const receivedPrompts: string[] = [];
    try {
      const aiStatusBefore = (await (await page.request.get(`/api/workspaces/${workspaceId}/ai/status`)).json()) as {
        provider: string;
      };
      previousAiProvider = aiStatusBefore.provider;
      fakeAi = createServer((request, response) => {
        if (request.method === "POST" && request.url === "/api/generate") {
          let body = "";
          request.on("data", (chunk) => {
            body += String(chunk);
          });
          request.on("end", () => {
            try {
              const parsed = JSON.parse(body) as { prompt?: string };
              receivedPrompts.push(parsed.prompt ?? "");
            } catch {
              receivedPrompts.push(body);
            }
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify({ response: "The launch date is July 14 and Maya owns it." }));
          });
          return;
        }
        response.writeHead(404);
        response.end();
      });
      await new Promise<void>((resolve) => fakeAi!.listen(0, "127.0.0.1", () => resolve()));
      const address = fakeAi.address();
      const fakeAiPort = typeof address === "object" && address ? address.port : 0;
      const configuredAi = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { provider: "ollama", baseUrl: `http://127.0.0.1:${fakeAiPort}`, model: "e2e-ollama" },
      });
      expect(configuredAi.ok(), await configuredAi.text()).toBeTruthy();

      await page.goto("/app/ai?tab=chat");
      await expect(page.getByRole("tab", { name: "Chat & Q&A" })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByLabel("Message to Lume AI")).toBeVisible();
      const connectorsToggle = page.getByLabel("Search connected apps");
      await expect(connectorsToggle).toBeChecked();
      await connectorsToggle.uncheck();
      await expect(connectorsToggle).not.toBeChecked();
      await connectorsToggle.check();

      await page.getByRole("button", { name: "Attach page" }).click();
      const attachDialog = page.getByRole("dialog", { name: "Attach a page" });
      await expect(attachDialog).toBeVisible();
      await attachDialog.getByLabel("Search pages").fill(pageTitle);
      const pageOption = attachDialog.getByRole("button", { name: pageTitle, exact: true });
      await expect(pageOption).toBeVisible();
      await pageOption.click();
      await expect(attachDialog).toBeHidden();
      const attachment = page.locator(".chat-attachment");
      await expect(attachment).toContainText(pageTitle);
      await expect(page.getByLabel("Message to Lume AI")).toHaveAttribute("placeholder", `Ask about ${pageTitle}…`);

      await page.getByLabel("Message to Lume AI").fill("When is the launch and who owns it?");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("When is the launch and who owns it?")).toBeVisible();
      await expect(page.getByText("The launch date is July 14 and Maya owns it.")).toBeVisible();
      await expect.poll(() => receivedPrompts.length).toBeGreaterThan(0);
      expect(receivedPrompts.join("\n")).toContain(pageTitle);
      expect(receivedPrompts.join("\n")).toContain("The launch date is July 14");

      await page.getByRole("button", { name: "Remove attached page" }).click();
      await expect(page.locator(".chat-attachment")).toHaveCount(0);
      await expect(page.getByLabel("Message to Lume AI")).toHaveAttribute(
        "placeholder",
        "Ask about your pages… (Enter sends, Shift+Enter adds a line break)",
      );
      await page.getByRole("button", { name: "New conversation" }).click();
      await expect(page.getByText("Ask the workspace something")).toBeVisible();
    } finally {
      await page.request
        .put(`/api/workspaces/${workspaceId}/ai/config`, {
          headers: { "x-csrf-token": session.csrfToken },
          data: { provider: previousAiProvider },
        })
        .catch(() => undefined);
      if (fakeAi) await new Promise<void>((resolve) => fakeAi!.close(() => resolve()));
      await page.request
        .delete(`/api/pages/${contextPageId}/permanent`, { headers: { "x-csrf-token": session.csrfToken } })
        .catch(() => undefined);
    }
  });
});
