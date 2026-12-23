import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - shared chat search", () => {
  test("lets members find shared workspace chats and open the public conversation", async ({ browser }) => {
    test.skip(
      Boolean(process.env.LUME_E2E_URL) &&
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(process.env.LUME_E2E_URL ?? ""),
      "Requires a local fake AI provider reachable by the server.",
    );
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const memberContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();
    let fakeServer: Server | null = null;
    let workspaceId = "";
    let ownerCsrf = "";
    try {
      const owner = await registerViaApi(ownerPage.request, uniqueEmail("shared-chat-owner"), "Shared Chats Owner");
      ownerCsrf = owner.csrfToken;
      const memberEmail = uniqueEmail("shared-chat-member");
      const member = await registerViaApi(memberPage.request, memberEmail, "Shared Chats Member");
      const workspace = await apiPost<{ workspace: { id: string } }>(
        ownerPage.request,
        "/api/workspaces",
        { name: `Shared Chats E2E ${Date.now()}` },
        owner.csrfToken,
      );
      workspaceId = workspace.workspace.id;
      const invite = await apiPost<{ inviteToken: string }>(
        ownerPage.request,
        `/api/workspaces/${workspaceId}/invitations`,
        { email: memberEmail, role: "member" },
        owner.csrfToken,
      );
      const accepted = await memberPage.request.post(`/api/invitations/${invite.inviteToken}/accept`, {
        data: {},
        headers: { "x-csrf-token": member.csrfToken },
      });
      expect(accepted.ok(), await accepted.text()).toBeTruthy();

      fakeServer = createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => {
          body += String(chunk);
        });
        request.on("end", () => {
          if (request.method === "POST" && request.url?.includes("/chat/completions")) {
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify({ choices: [{ message: { content: "Shared answer from Lume E2E AI." } }] }));
            return;
          }
          response.writeHead(404);
          response.end();
        });
      });
      await new Promise<void>((resolve) => fakeServer!.listen(0, "127.0.0.1", () => resolve()));
      const address = fakeServer.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const configuredAi = await ownerPage.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": owner.csrfToken },
        data: {
          provider: "openai",
          apiKey: "sk-e2e-shared",
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: "gpt-4o-mini",
        },
      });
      expect(configuredAi.ok(), await configuredAi.text()).toBeTruthy();
      const chat = await apiPost<{ sessionId: string }>(
        ownerPage.request,
        `/api/workspaces/${workspaceId}/ai/chat`,
        { message: "Shared launch plan" },
        owner.csrfToken,
      );
      const shared = await apiPost<{ url: string }>(
        ownerPage.request,
        `/api/ai/sessions/${chat.sessionId}/share`,
        {},
        owner.csrfToken,
      );
      expect(shared.url).toMatch(/^\/share\/chat\//);

      await memberPage.goto("/app/search?tab=chats");
      const searchInput = memberPage.getByRole("textbox", { name: "Search chat history" });
      await expect(searchInput).toBeVisible();
      await expect(memberPage.getByRole("heading", { name: "Shared with workspace" })).toBeVisible();
      const sharedLink = memberPage.getByRole("link", { name: /Shared launch plan/ });
      await expect(sharedLink).toBeVisible();
      await expect(sharedLink.getByText("by Shared Chats Owner", { exact: true })).toBeVisible();

      await searchInput.fill("Shared answer from Lume E2E AI");
      await expect(sharedLink).toBeVisible();
      await expect(sharedLink.getByText("Shared answer from Lume E2E AI.", { exact: false })).toBeVisible();
      await expect(memberPage.getByText("No personal chats match your search.", { exact: true })).toBeVisible();

      await searchInput.fill("no matching phrase");
      await expect(memberPage.getByText("No chats found", { exact: true })).toBeVisible();
      await expect(memberPage.getByRole("heading", { name: "Shared with workspace" })).toHaveCount(0);

      await searchInput.fill("launch plan");
      await expect(sharedLink).toBeVisible();
      await sharedLink.click();
      await expect(memberPage).toHaveURL(/\/share\/chat\/lume_chat_/);
      await expect(memberPage.getByRole("heading", { name: "Shared launch plan", exact: true })).toBeVisible();
      await expect(memberPage.getByText("Shared launch plan", { exact: true }).last()).toBeVisible();
      await expect(memberPage.getByText("Shared answer from Lume E2E AI.")).toBeVisible();

      await ownerPage.goto("/app/search?tab=chats");
      await expect(ownerPage.getByRole("textbox", { name: "Search chat history" })).toBeVisible();
      await expect(ownerPage.getByRole("link", { name: /Shared launch plan/ })).toBeVisible();
      await expect(ownerPage.getByText("Shared", { exact: true })).toBeVisible();
      await expect(ownerPage.getByRole("heading", { name: "Shared with workspace" })).toHaveCount(0);
    } finally {
      if (workspaceId) {
        await ownerPage.request
          .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": ownerCsrf } })
          .catch(() => undefined);
      }
      if (fakeServer) await new Promise<void>((resolve) => fakeServer!.close(() => resolve()));
      await ownerContext.close();
      await memberContext.close();
    }
  });
});
