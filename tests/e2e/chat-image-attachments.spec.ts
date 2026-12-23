import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const PNG_BUFFER = Buffer.from(PNG_BASE64, "base64");

test.describe("Notion parity - AI chat image attachments", () => {
  test("previews and removes an attached image in the chat composer", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("chat-image"), "Chat Image User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Chat Images ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/ai?tab=chat");
      await expect(page.getByLabel("Message to Lume AI")).toBeVisible();
      await page.getByLabel("Attach files").setInputFiles({
        name: "pixel.png",
        mimeType: "image/png",
        buffer: PNG_BUFFER,
      });
      await expect(page.getByText("pixel.png", { exact: true })).toBeVisible();
      await expect(page.locator(".chat-attachment-thumb")).toBeVisible();
      await expect(page.locator("#ai-chat-input")).toHaveAttribute("placeholder", /1 attached file/);
      await page.getByRole("button", { name: "Remove attached file pixel.png", exact: true }).click();
      await expect(page.getByText("pixel.png", { exact: true })).toHaveCount(0);
      await expect(page.locator(".chat-attachment-thumb")).toHaveCount(0);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });

  test("sends an image to a vision provider, restores it in history and shows it in shared chats", async ({ page }) => {
    test.skip(
      Boolean(process.env.LUME_E2E_URL) &&
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(process.env.LUME_E2E_URL ?? ""),
      "Requires a local fake AI provider reachable by the server.",
    );
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("chat-image-send"), "Chat Image Sender");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Chat Images Send ${Date.now()}` },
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
            response.end(JSON.stringify({ choices: [{ message: { content: "Image answer from Lume E2E AI." } }] }));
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
          apiKey: "sk-e2e-image",
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: "gpt-4o-mini",
        },
      });
      expect(configuredAi.ok(), await configuredAi.text()).toBeTruthy();

      await page.goto("/app/ai?tab=chat");
      await page.getByLabel("Attach files").setInputFiles({
        name: "pixel.png",
        mimeType: "image/png",
        buffer: PNG_BUFFER,
      });
      await expect(page.locator(".chat-attachment-thumb")).toBeVisible();
      await page.getByLabel("Message to Lume AI").fill("Describe this attached image");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("Image answer from Lume E2E AI.")).toBeVisible();
      await expect.poll(() => received.length).toBeGreaterThan(0);
      expect(received[0]).toContain('"type":"image_url"');
      expect(received[0]).toContain(`data:image/png;base64,${PNG_BASE64}`);
      await expect(page.locator(".chat-image-attachment")).toBeVisible();
      await expect(page.locator(".chat-image-attachment")).toHaveAttribute("alt", "pixel.png");
      const sessionId = new URL(page.url()).searchParams.get("session");
      expect(sessionId).toMatch(/^ais_/);

      await page.reload();
      await expect(page.getByText("Image answer from Lume E2E AI.")).toBeVisible();
      await expect(page.locator(".chat-image-attachment")).toBeVisible();
      await expect(page.locator(".chat-image-attachment")).toHaveAttribute("alt", "pixel.png");

      const shared = await page.request.post(`/api/ai/sessions/${sessionId}/share`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: {},
      });
      expect(shared.ok(), await shared.text()).toBeTruthy();
      const shareUrl = ((await shared.json()) as { url: string }).url;
      await page.goto(shareUrl);
      await expect(page.getByRole("heading", { name: "Describe this attached image", exact: true })).toBeVisible();
      await expect(page.getByText("Image answer from Lume E2E AI.")).toBeVisible();
      await expect(page.locator(".chat-image-attachment")).toBeVisible();
      await expect(page.locator(".chat-image-attachment")).toHaveAttribute("alt", "pixel.png");
      await expect(page.getByText("pixel.png", { exact: true })).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
      if (fakeServer) await new Promise<void>((resolve) => fakeServer!.close(() => resolve()));
    }
  });
});
