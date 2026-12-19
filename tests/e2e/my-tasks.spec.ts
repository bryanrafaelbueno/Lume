import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - task databases and My tasks", () => {
  test("converts a database to tasks, aggregates assigned tasks, updates status and undoes task mode", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{
      database: { database: { id: string }; dataSources: Array<{ id: string }> };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: `My Tasks DB E2E ${Date.now()}`,
        properties: [
          { name: "Name", type: "title" },
          {
            name: "Status",
            type: "status",
            config: {
              options: [
                { value: "To do", color: "gray", group: "todo" },
                { value: "Done", color: "green", group: "complete" },
              ],
            },
          },
          { name: "Assignee", type: "people" },
          { name: "Due", type: "date" },
        ],
      },
      session.csrfToken,
    );
    const databaseId = created.database.database.id;
    const dataSourceId = created.database.dataSources[0]!.id;
    const mine = await apiPost<{ record: { id: string } }>(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      {
        properties: {
          Name: "Task E2E",
          Status: "To do",
          Assignee: [session.userId],
          Due: "2030-01-15",
        },
      },
      session.csrfToken,
    );
    await apiPost(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      {
        properties: {
          Name: "Other person's task",
          Status: "To do",
          Assignee: ["usr_someone_else"],
          Due: "2030-01-16",
        },
      },
      session.csrfToken,
    );
    try {
      await page.goto("/app/library");
      await page.getByRole("link", { name: "My tasks" }).click();
      await expect(page).toHaveURL(/\/app\/tasks$/);
      await expect(page.getByRole("heading", { name: "My tasks", exact: true })).toBeVisible();
      await expect(page.getByText("No tasks assigned to you")).toBeVisible();

      await page.goto(`/app/db/${databaseId}`);
      await expect(page.getByLabel("Database name")).toHaveValue(/My Tasks DB E2E/);
      await page.getByRole("button", { name: "Task database", exact: true }).click();
      const modal = page.getByRole("dialog", { name: "Task database" });
      await expect(modal).toBeVisible();
      await expect(modal.getByRole("combobox", { name: "Status property" })).toContainText("Status");
      await expect(modal.getByRole("combobox", { name: "Assignee property" })).toContainText("Assignee");
      await expect(modal.getByRole("combobox", { name: "Due property" })).toContainText("Due");
      await modal.getByRole("button", { name: "Convert to task database" }).click();
      await expect(modal).toBeHidden();
      await expect(page.getByText("Task database enabled. Assigned tasks appear in My tasks.")).toBeVisible();

      await page.goto("/app/tasks");
      const taskRow = page.locator(".task-row", { hasText: "Task E2E" });
      await expect(taskRow).toBeVisible();
      await expect(page.locator(".task-row", { hasText: "Other person's task" })).toHaveCount(0);
      await expect(taskRow.getByRole("link", { name: "Task E2E" })).toBeVisible();
      await expect(taskRow).toContainText("Due Jan 15, 2030");
      await expect(page.locator(".task-summary-card", { hasText: "Open tasks" })).toContainText("1");
      await expect(page.getByRole("combobox", { name: "Status for Task E2E" })).toContainText("To do");

      await page.getByRole("combobox", { name: "Status for Task E2E" }).click();
      await page
        .getByRole("listbox", { name: "Status for Task E2E" })
        .getByRole("option", { name: "Done", exact: true })
        .click();
      await expect(page.locator(".task-row", { hasText: "Task E2E" })).toHaveClass(/task-done/);
      await expect(page.locator(".task-summary-card", { hasText: "Completed" })).toContainText("1");
      await expect(page.locator(".task-summary-card", { hasText: "Open tasks" })).toContainText("0");

      await page.getByRole("tab", { name: /^Open \(0\)/ }).click();
      await expect(page.getByText("No tasks match these filters")).toBeVisible();
      await page.getByRole("button", { name: "Clear filters" }).first().click();
      await expect(page.locator(".task-row", { hasText: "Task E2E" })).toBeVisible();
      await page.getByLabel("Search my tasks").fill("Other person");
      await expect(page.getByText("No tasks match these filters")).toBeVisible();
      await page.getByLabel("Search my tasks").fill("");

      await page.goto(`/app/db/${databaseId}`);
      await page.getByRole("button", { name: "Task database", exact: true }).click();
      const editModal = page.getByRole("dialog", { name: "Task database" });
      await expect(editModal.getByRole("button", { name: "Save task settings" })).toBeVisible();
      await editModal.getByRole("button", { name: "Undo task database" }).click();
      const undoDialog = page.getByRole("dialog", { name: "Undo task database" });
      await expect(undoDialog).toBeVisible();
      await undoDialog.getByRole("button", { name: "Undo task database" }).click();
      await expect(editModal).toBeHidden();
      await expect(page.getByText("Task database removed. Records and properties were kept.")).toBeVisible();
      await page.goto("/app/tasks");
      await expect(page.getByText("No tasks assigned to you")).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/databases/${databaseId}`, { headers: { "x-csrf-token": session.csrfToken } })
        .catch(() => undefined);
      void mine;
    }
  });
});
