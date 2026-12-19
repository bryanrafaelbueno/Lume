import http from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, openDemoApp } from "./helpers";

test.describe("Notion parity - scheduled agent routines", () => {
  test("creates, runs with an agent, shows history, edits, pauses and deletes routines", async ({ page }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const agent = await apiPost<{ agent: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/ai/agents`,
      { name: "Routine E2E Agent", instructions: "Keep routine responses concise." },
      session.csrfToken,
    );
    const receivedBodies: string[] = [];
    const fakeProvider = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        receivedBodies.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        const content = body.includes("Summarize top priorities")
          ? "Routine output: prioritize planning and follow-ups."
          : "Routine completed.";
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      });
    });
    await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", () => resolve()));
    const address = fakeProvider.address();
    if (!address || typeof address === "string") throw new Error("Fake provider has no port");
    try {
      const configured = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: {
          provider: "openai",
          apiKey: "sk-e2e-routine",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          model: "gpt-e2e-routine",
        },
      });
      expect(configured.ok(), await configured.text()).toBeTruthy();

      await page.goto("/app/library");
      await page.getByRole("link", { name: "Agent routines" }).click();
      await expect(page).toHaveURL(/\/app\/routines$/);
      await expect(page.getByRole("heading", { name: "Agent routines", exact: true })).toBeVisible();
      await expect(page.getByText("No routines yet")).toBeVisible();

      await page.getByRole("button", { name: "New routine" }).first().click();
      const dialog = page.getByRole("dialog", { name: "New routine" });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("Name").fill("Weekly Planning E2E");
      await chooseSelectMenu(page, dialog, "Agent", "Routine E2E Agent");
      await dialog.getByLabel("Instructions").fill("Summarize top priorities for the week.");
      await chooseSelectMenu(page, dialog, "Frequency", "Weekly");
      await chooseSelectMenu(page, dialog, "Weekday", "Monday");
      await expect(dialog.getByText("Every Monday at 09:00 UTC")).toBeVisible();
      await dialog.getByRole("button", { name: "Create routine" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText("Routine created.")).toBeVisible();

      const card = page.locator(".routine-card", { hasText: "Weekly Planning E2E" });
      await expect(card).toBeVisible();
      await expect(card).toContainText("Active");
      await expect(card).toContainText("Agent: Routine E2E Agent");
      await expect(card).toContainText("Every Monday at 09:00 UTC");
      await expect(card).toContainText("Summarize top priorities for the week.");

      await card.getByRole("button", { name: "Run now" }).click();
      await expect(page.getByText("Routine run completed.")).toBeVisible();
      expect(
        receivedBodies.some(
          (body) =>
            body.includes("Keep routine responses concise.") && body.includes("Summarize top priorities for the week."),
        ),
      ).toBe(true);
      await card.getByRole("button", { name: "History" }).click();
      const history = card.getByRole("region", { name: "Run history for Weekly Planning E2E" });
      await expect(history).toBeVisible();
      await expect(history).toContainText("Success");
      await expect(history).toContainText("Manual");
      await expect(history).toContainText("Routine output: prioritize planning and follow-ups.");

      await card.getByRole("button", { name: "Edit" }).click();
      const editDialog = page.getByRole("dialog", { name: "Edit routine" });
      await expect(editDialog.getByLabel("Name")).toHaveValue("Weekly Planning E2E");
      await expect(editDialog.getByLabel("Instructions")).toHaveValue("Summarize top priorities for the week.");
      await editDialog.getByLabel("Name").fill("Weekday Planning E2E");
      await chooseSelectMenu(page, editDialog, "Frequency", "Weekdays");
      await expect(editDialog.getByText("Every weekday at 09:00 UTC")).toBeVisible();
      await editDialog.getByRole("button", { name: "Save changes" }).click();
      await expect(editDialog).toBeHidden();
      await expect(page.getByText("Routine updated.")).toBeVisible();
      const editedCard = page.locator(".routine-card", { hasText: "Weekday Planning E2E" });
      await expect(editedCard).toContainText("Every weekday at 09:00 UTC");

      await editedCard.getByRole("button", { name: "Pause" }).click();
      await expect(page.getByText("Routine paused.")).toBeVisible();
      await expect(editedCard).toContainText("Paused");
      await editedCard.getByRole("button", { name: "Enable" }).click();
      await expect(page.getByText("Routine enabled.")).toBeVisible();
      await expect(editedCard).toContainText("Active");

      await page.goto("/app/library");
      const libraryTabs = page.getByRole("tablist", { name: "Library sections" });
      await expect(libraryTabs.getByRole("tab", { name: /^Routines/ })).toContainText("1");
      await libraryTabs.getByRole("tab", { name: /^Routines/ }).click();
      const libraryRoutines = page.getByRole("list", { name: "Routines" });
      await expect(libraryRoutines).toContainText("Weekday Planning E2E");
      await expect(libraryRoutines).toContainText("Agent: Routine E2E Agent");
      await expect(libraryRoutines).toContainText("Every weekday at 09:00 UTC");
      await expect(libraryRoutines).toContainText("Active");
      await page.getByLabel("Search routines").fill("does-not-exist");
      await expect(page.getByText("No routines match your search")).toBeVisible();
      await page.getByLabel("Search routines").fill("Weekday");
      await expect(libraryRoutines).toContainText("Weekday Planning E2E");
      await page.goto("/app/routines");
      await expect(page.getByRole("heading", { name: "Agent routines", exact: true })).toBeVisible();

      await editedCard.getByRole("button", { name: "Delete" }).click();
      const confirmDialog = page.getByRole("dialog", { name: "Delete routine" });
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(page.getByText("Routine deleted.")).toBeVisible();
      await expect(page.getByText("No routines yet")).toBeVisible();
    } finally {
      const routines = (await (await page.request.get(`/api/workspaces/${workspaceId}/routines`)).json()) as {
        routines?: Array<{ id: string }>;
      };
      for (const routine of routines.routines ?? []) {
        await page.request
          .delete(`/api/routines/${routine.id}`, { headers: { "x-csrf-token": session.csrfToken } })
          .catch(() => undefined);
      }
      await page.request
        .put(`/api/workspaces/${workspaceId}/ai/config`, {
          headers: { "x-csrf-token": session.csrfToken },
          data: { provider: "none" },
        })
        .catch(() => undefined);
      await page.request
        .delete(`/api/ai/agents/${agent.agent.id}`, { headers: { "x-csrf-token": session.csrfToken } })
        .catch(() => undefined);
      await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
    }
  });
});
