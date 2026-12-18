import http from "node:http";
import { expect, test } from "@playwright/test";
import { chooseSelectMenu, openDemoApp } from "./helpers";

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
    await expect(page.getByText(/Lume AI is off/).first()).toBeVisible();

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
                    ? "## Answer\n\nBased on the **accessible sources**, the Welcome to Lume page describes the workspace.\n\n- First point\n- Second point"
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
    let csrfToken = "";
    let workspaceId = "";
    let createdAgentId: string | null = null;
    try {
      const me = (await (await page.request.get("/api/auth/me")).json()) as { csrfToken: string };
      csrfToken = me.csrfToken;
      const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
      workspaceId = ws.workspaces[0]!.id;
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
      await expect(page.getByText("AI ready")).toBeVisible();

      const chatInput = page.getByLabel("Message to Lume AI");
      await chatInput.fill("What does the Welcome to Lume page say?");
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.getByText("Based on the accessible sources")).toBeVisible();
      const assistantMessage = page.locator(".comment").filter({ hasText: "Lume AI" }).first();
      await expect(assistantMessage.getByRole("heading", { name: "Answer" })).toBeVisible();
      await expect(assistantMessage.locator("strong", { hasText: "accessible sources" })).toBeVisible();
      await expect(assistantMessage.getByRole("listitem")).toHaveCount(2);
      await expect(assistantMessage).not.toContainText("## Answer");
      await expect(assistantMessage).not.toContainText("**accessible sources**");
      await expect(
        page
          .locator(".comment")
          .filter({ hasText: "Lume AI" })
          .getByRole("link", { name: /Welcome to Lume/ }),
      ).toBeVisible();
      // Custom agent page permissions
      await page.getByRole("tab", { name: "Agents", exact: true }).click();
      await page.locator("#agent-name").fill("Page Scoped Agent");
      await page.locator("#agent-instructions").fill("Only answer from granted pages.");
      await page.getByRole("button", { name: "Create agent" }).click();
      await expect(page.getByText("Agent created.")).toBeVisible();
      const agentRow = page.locator(".item-row", { hasText: "Page Scoped Agent" });
      await expect(agentRow).toBeVisible();
      const agentsResponse = await page.request.get(`/api/workspaces/${workspaceId}/ai/agents`);
      const agentsBody = (await agentsResponse.json()) as { agents: Array<{ id: string; name: string }> };
      createdAgentId = agentsBody.agents.find((agent) => agent.name === "Page Scoped Agent")?.id ?? null;
      await agentRow.getByRole("button", { name: "Page access for Page Scoped Agent" }).click();
      const accessDialog = page.getByRole("dialog", { name: "Page access for Page Scoped Agent" });
      await expect(accessDialog).toBeVisible();
      await expect(accessDialog.getByText(/This agent only uses the pages granted here/)).toBeVisible();
      await accessDialog.getByLabel("Search pages to grant").fill("Welcome to Lume");
      await accessDialog.getByRole("checkbox", { name: /Welcome to Lume/ }).check();
      await accessDialog.getByRole("button", { name: /Grant selected \(1\)/ }).click();
      await expect(page.getByText("Page access granted.")).toBeVisible();
      await expect(accessDialog.getByText("Granted pages (1)")).toBeVisible();
      const permissionSelect = accessDialog.getByRole("combobox", { name: "Permission for Welcome to Lume" });
      await expect(permissionSelect).toContainText("Can view");
      await chooseSelectMenu(page, accessDialog, "Permission for Welcome to Lume", "Can edit");
      await expect(page.getByText("Agent permission updated.")).toBeVisible();
      await expect(permissionSelect).toContainText("Can edit");
      await accessDialog.getByRole("button", { name: "Remove access to Welcome to Lume" }).click();
      await expect(page.getByText("Agent permission removed.")).toBeVisible();
      await expect(accessDialog.getByText("Granted pages (0)")).toBeVisible();
      await accessDialog.getByRole("checkbox", { name: /Welcome to Lume/ }).check();
      await accessDialog.getByRole("button", { name: /Grant selected \(1\)/ }).click();
      await expect(accessDialog.getByText("Granted pages (1)")).toBeVisible();
      await accessDialog.getByRole("button", { name: "Close" }).click();
      await expect(accessDialog).toBeHidden();
      await page.getByRole("tab", { name: "Chat & Q&A" }).click();
      await chooseSelectMenu(page, page, "Agent", "Agent: Page Scoped Agent");
      await expect(page.getByText(/This agent only uses pages granted to it/)).toBeVisible();
      const agentChatInput = page.getByLabel("Message to Lume AI");
      await agentChatInput.fill("What does the Welcome to Lume page say?");
      await page.getByRole("button", { name: "Send" }).click();
      await expect(
        page
          .locator(".comment")
          .filter({ hasText: "Lume AI" })
          .last()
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
      if (createdAgentId && csrfToken) {
        await page.request.delete(`/api/ai/agents/${createdAgentId}`, {
          headers: { "x-csrf-token": csrfToken },
        });
      }
      await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
    }
  });

  test("Free templates, calendar and admin audit chain", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/templates");
    await expect(page.getByRole("heading", { name: "Templates and Marketplace" })).toBeVisible();
    await expect(page.getByText("Team meeting")).toBeVisible();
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
    await eventDialog.getByRole("button", { name: /^Start:/ }).click();
    const startCalendar = page.getByRole("dialog", { name: "Start calendar" });
    await startCalendar.getByRole("button", { name: "Today", exact: true }).click();
    await startCalendar.getByRole("button", { name: "Done", exact: true }).click();
    await eventDialog.getByRole("button", { name: /^End:/ }).click();
    const endCalendar = page.getByRole("dialog", { name: "End calendar" });
    await endCalendar.getByRole("button", { name: "Today", exact: true }).click();
    await endCalendar.getByRole("button", { name: "Done", exact: true }).click();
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

  test("automations: daily schedule and create-record action created from the UI", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    let createdRecordId: string | null = null;
    try {
      await page.goto("/app/automations");
      await expect(page.getByRole("heading", { name: "Automations and buttons" })).toBeVisible();

      await page.getByRole("button", { name: "New automation" }).click();
      const dailyDialog = page.getByRole("dialog", { name: "New automation" });
      await dailyDialog.locator("#atm-name").fill("Daily automation E2E");
      await chooseSelectMenu(page, dailyDialog, "Trigger", "Scheduled (daily)");
      await expect(dailyDialog.locator("#atm-time")).toContainText("09:00");
      await chooseSelectMenu(page, dailyDialog, "Action type 1", "Add comment");
      await dailyDialog.locator("#atm-msg").fill("Automated comment");
      await dailyDialog.getByRole("button", { name: "Add action" }).click();
      await chooseSelectMenu(page, dailyDialog, "Action type 2", "Send notification");
      await dailyDialog.locator("#atm-msg-1").fill("Automated notification");
      await dailyDialog.getByRole("button", { name: "Create automation" }).click();
      await expect(dailyDialog).toBeHidden();
      const dailyCard = page.locator("article.card", { hasText: "Daily automation E2E" });
      await expect(dailyCard).toContainText("schedule.daily");
      await expect(dailyCard).toContainText("add_comment, send_notification");

      await page.getByRole("button", { name: "New automation" }).click();
      const recordDialog = page.getByRole("dialog", { name: "New automation" });
      await recordDialog.locator("#atm-name").fill("Create record automation E2E");
      await chooseSelectMenu(page, recordDialog, "Database", "Projects");
      await chooseSelectMenu(page, recordDialog, "Action type 1", "Create record");
      const targetSource = recordDialog.getByRole("combobox", { name: "Target data source 1" });
      await expect(targetSource).toBeVisible();
      await expect(targetSource).toContainText("Projects");
      await targetSource.click();
      await expect(page.getByRole("listbox", { name: "Target data source 1" }).getByRole("option")).toHaveCount(2);
      await page.keyboard.press("Escape");
      await recordDialog.locator("#atm-record-title").fill("Auto record E2E");
      await recordDialog.getByRole("button", { name: "Create automation" }).click();
      await expect(recordDialog).toBeHidden();
      const recordCard = page.locator("article.card", { hasText: "Create record automation E2E" });
      await expect(recordCard).toContainText("create_record");
      await recordCard.getByRole("button", { name: "Run", exact: true }).click();
      await expect(page.getByText("Manual run triggered.")).toBeVisible();

      const databases = (await (await page.request.get(`/api/workspaces/${workspaceId}/databases`)).json()) as {
        databases: Array<{ id: string; name: string }>;
      };
      const projects = databases.databases.find((item) => item.name === "Projects");
      expect(projects).toBeTruthy();
      const bundle = (await (await page.request.get(`/api/databases/${projects!.id}`)).json()) as {
        database: { views: Array<{ id: string; type: string }> };
      };
      const tableView = bundle.database.views.find((view) => view.type === "table");
      expect(tableView).toBeTruthy();
      await expect
        .poll(async () => {
          const query = (await (await page.request.get(`/api/views/${tableView!.id}/query?limit=100`)).json()) as {
            records: Array<{ id: string; properties: Record<string, unknown> }>;
          };
          const record = query.records.find((item) => item.properties.Name === "Auto record E2E");
          createdRecordId = record?.id ?? null;
          return Boolean(record);
        })
        .toBe(true);
    } finally {
      const automations = (await (await page.request.get(`/api/workspaces/${workspaceId}/automations`)).json()) as {
        automations: Array<{ id: string; name: string }>;
      };
      for (const automation of automations.automations.filter((item) => item.name.endsWith("E2E"))) {
        await page.request.delete(`/api/automations/${automation.id}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      if (createdRecordId) {
        await page.request.delete(`/api/records/${createdRecordId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });
});
