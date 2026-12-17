import http from "node:http";
import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("VFY-TC-053/056/057/059/062/065 - Search, AI, templates, calendar, admin and styleguide", () => {
  test("Command Search (Ctrl+K), search and navigation to page", async ({ page }) => {
    await openDemoApp(page);
    await page.keyboard.press("Control+k");
    await expect(page).toHaveURL(/\/app\/search/);
    const searchInput = page.getByLabel("Search workspace");
    await expect(searchInput).toBeFocused();
    await searchInput.fill("Welcome");
    await expect(page.getByText(/result\(s\)/)).toBeVisible();
    await page
      .getByRole("link", { name: /Welcome to Lume/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/app\/page\//);
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    await expect(page.locator(".block-heading-1").first()).toContainText("Welcome to Lume Workspace");
  });

  test("Lume AI: optional without API, user configurable, chat with citation and PII redaction", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/ai");
    await expect(page.getByRole("heading", { name: "Lume AI" })).toBeVisible();
    // Without a configured API, the platform works and AI remains optional/disabled.
    await expect(page.getByText(/AI not configured/).first()).toBeVisible();

    const receivedBodies: string[] = [];
    const fakeProvider = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        receivedBodies.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: req.url?.includes("chat/completions")
                    ? "Based on the accessible sources, the Welcome to Lume page describes the workspace."
                    : "Result from the user-configured provider.",
                },
              },
            ],
          }),
        );
      });
    });
    await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", () => resolve()));
    const addr = fakeProvider.address();
    if (!addr || typeof addr === "string") throw new Error("Fake provider has no port");
    try {
      const me = (await (await page.request.get("/api/auth/me")).json()) as { csrfToken: string };
      const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
      const configured = await page.request.put(`/api/workspaces/${ws.workspaces[0]!.id}/ai/config`, {
        headers: { "x-csrf-token": me.csrfToken },
        data: {
          provider: "openai",
          apiKey: "sk-e2e-user-key",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "gpt-e2e",
        },
      });
      expect(configured.ok(), await configured.text()).toBeTruthy();
      await page.reload();
      await expect(page.getByText(/AI configured/)).toBeVisible();

      const chatInput = page.getByLabel("Message to Lume AI");
      await chatInput.fill("What does the Welcome to Lume page say?");
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.getByText("Based on the accessible sources")).toBeVisible();
      await expect(
        page
          .locator(".comment")
          .filter({ hasText: "Lume AI" })
          .getByRole("link", { name: /Welcome to Lume/ }),
      ).toBeVisible();
      // Writing
      await page.getByRole("tab", { name: "Writing" }).click();
      await page.getByLabel("Text").fill("Contact: person@example.com needs to review the text.");
      await page.getByRole("button", { name: /Generate/ }).click();
      await expect(page.getByText("Result").first()).toBeVisible();
      await expect(page.locator(".panel").filter({ hasText: "Result" })).not.toContainText("person@example.com");
      expect(receivedBodies.some((body) => body.includes("person@example.com"))).toBe(false);
      // Usage and policies
      await page.getByRole("tab", { name: "Usage & policies" }).click();
      await expect(page.getByText(/Provider costs are the user's responsibility/)).toBeVisible();
      await expect(page.getByText("external provider configured")).toBeVisible();
    } finally {
      await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
    }
  });

  test("Free templates, calendar and admin audit chain", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/templates");
    await expect(page.getByRole("heading", { name: "Templates and Marketplace" })).toBeVisible();
    await expect(page.getByText("Team meeting")).toBeVisible();
    await expect(page.getByText("All templates are free")).toBeVisible();
    await page.getByRole("button", { name: "Publish template" }).click();
    const publish = page.getByRole("dialog", { name: "Publish template" });
    await publish.getByLabel("Title").fill("E2E Template");
    await publish.getByLabel("Description").fill("Template created in the E2E test");
    await publish.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("E2E Template")).toBeVisible();
    // Install template and open created page
    const card = page.locator("article.card", { hasText: "E2E Template" });
    await card.getByRole("button", { name: "Use template" }).click();
    await expect(page).toHaveURL(/\/app\/page\//);
    await expect(page.getByLabel("Page title")).toHaveValue("E2E Template");

    // Calendar: create event
    await page.goto("/app/calendar");
    await expect(page.getByRole("heading", { name: "Calendar" })).toBeVisible();
    await page.getByRole("button", { name: /Event/ }).click();
    const eventDialog = page.getByRole("dialog", { name: "New event" });
    await eventDialog.getByLabel("Title").fill("E2E Event");
    const now = new Date();
    const iso = new Date(now.getTime() + 3_600_000).toISOString().slice(0, 16);
    await eventDialog.getByLabel("Start").fill(iso);
    await eventDialog.getByLabel("End").fill(new Date(now.getTime() + 7_200_000).toISOString().slice(0, 16));
    await eventDialog.getByRole("button", { name: "Create event" }).click();
    await expect(page.getByRole("button", { name: "E2E Event" })).toBeVisible();

    // Admin: audit log and integrity verification
    await page.goto("/app/admin");
    await expect(page.getByRole("heading", { name: "Administration & Security" })).toBeVisible();
    await expect(page.getByRole("cell", { name: /template\.(installed|created)/ }).first()).toBeVisible();
    await page.getByRole("button", { name: "Verify chain integrity" }).click();
    await expect(page.getByText(/Chain intact/)).toBeVisible();

    // Lume styleguide
    await page.goto("/app/styleguide");
    await expect(page.getByRole("heading", { name: "Lume Design System - Styleguide" })).toBeVisible();
    await expect(page.getByText("color.surface.canvas")).toBeVisible();
    await page.getByRole("button", { name: "Open modal" }).click();
    await expect(page.getByRole("dialog", { name: "Modal example" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Modal example" })).toBeHidden();
  });
});
