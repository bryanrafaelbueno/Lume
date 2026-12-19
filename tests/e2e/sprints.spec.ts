import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, openDemoApp } from "./helpers";

test.describe("Notion parity - sprints for task databases", () => {
  test("enables sprints, plans current/next/backlog, completes sprints with rollover and disables cleanly", async ({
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
        name: `Sprint DB E2E ${Date.now()}`,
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
    const sourceId = created.database.dataSources[0]!.id;
    const taskConfig = await page.request.put(`/api/databases/${databaseId}/task-config`, {
      headers: { "x-csrf-token": session.csrfToken },
      data: { statusProperty: "Status", assigneeProperty: "Assignee", dueProperty: "Due" },
    });
    expect(taskConfig.ok(), await taskConfig.text()).toBeTruthy();
    for (const [name, status] of [
      ["Sprint Task A", "To do"],
      ["Sprint Task Done", "Done"],
      ["Sprint Backlog Task", "To do"],
    ] as const) {
      const record = await apiPost(
        page.request,
        `/api/data-sources/${sourceId}/records`,
        { properties: { Name: name, Status: status, Assignee: [session.userId], Due: "2030-01-15" } },
        session.csrfToken,
      );
      expect(record).toBeTruthy();
    }
    try {
      await page.goto("/app/library");
      await page.getByRole("link", { name: "Sprints", exact: true }).click();
      await expect(page).toHaveURL(/\/app\/sprints$/);
      await expect(page.getByRole("heading", { name: "Sprint boards", exact: true })).toBeVisible();
      await expect(page.getByText("No sprint boards yet")).toBeVisible();

      await page.goto(`/app/db/${databaseId}`);
      await page.getByRole("button", { name: "Sprints", exact: true }).click();
      const modal = page.getByRole("dialog", { name: "Sprints" });
      await expect(modal).toBeVisible();
      await chooseSelectMenu(page, modal, "Sprint duration", "1 week");
      await chooseSelectMenu(page, modal, "Sprints start on", "Monday");
      await modal.getByRole("button", { name: "Enable sprints" }).click();
      await expect(modal).toBeHidden();
      await expect(page).toHaveURL(new RegExp(`/app/sprints\\?databaseId=${databaseId}$`));
      await expect(page.getByRole("heading", { name: "Sprint board", exact: true })).toBeVisible();
      const board = (await (await page.request.get(`/api/databases/${databaseId}/sprints`)).json()) as {
        currentSprint: { recordId: string; name: string };
        nextSprint: { recordId: string; name: string };
        sprints: Array<{ recordId: string; status: string }>;
      };
      const currentId = board.currentSprint.recordId;
      const nextId = board.nextSprint.recordId;
      const columns = page.locator(".sprint-column");
      await expect(columns.nth(0)).toContainText("Sprint 1 · Current");
      await expect(columns.nth(1)).toContainText("Sprint 2 · Next");
      await expect(columns.nth(2)).toContainText("Backlog");
      await expect(columns.nth(2).getByRole("link", { name: "Sprint Task A" })).toBeVisible();
      await expect(columns.nth(2).getByRole("link", { name: "Sprint Backlog Task" })).toBeVisible();

      await chooseSelectMenu(page, page, "Sprint for Sprint Task A", "Sprint 1 (Current)");
      await chooseSelectMenu(page, page, "Sprint for Sprint Task Done", "Sprint 1 (Current)");
      await expect
        .poll(async () => {
          const state = (await (await page.request.get(`/api/databases/${databaseId}/sprints`)).json()) as {
            tasks: Array<{ title: string; sprintIds: string[] }>;
          };
          return {
            a: state.tasks.find((task) => task.title === "Sprint Task A")?.sprintIds,
            done: state.tasks.find((task) => task.title === "Sprint Task Done")?.sprintIds,
          };
        })
        .toEqual({ a: [currentId], done: [currentId] });
      await expect(columns.nth(0).getByRole("link", { name: "Sprint Task A" })).toBeVisible();
      await expect(columns.nth(0).getByRole("link", { name: "Sprint Task Done" })).toBeVisible();
      await expect(columns.nth(2).getByRole("link", { name: "Sprint Backlog Task" })).toBeVisible();

      await page.getByRole("button", { name: "Complete current sprint" }).click();
      const completeDialog = page.getByRole("dialog", { name: "Complete current sprint" });
      await expect(completeDialog).toBeVisible();
      await completeDialog.getByRole("button", { name: "Complete sprint" }).click();
      await expect(page.getByText("1 moved to next sprint.")).toBeVisible();
      await expect(page.locator(".sprint-column").nth(0)).toContainText("Sprint 2 · Current");
      await expect(page.locator(".sprint-column").nth(0).getByRole("link", { name: "Sprint Task A" })).toBeVisible();
      await expect(page.locator(".sprint-column").nth(1)).toContainText("Sprint 3 · Next");

      await page.goto(`/app/db/${databaseId}`);
      await page.getByRole("button", { name: "Sprints", exact: true }).click();
      const settingsModal = page.getByRole("dialog", { name: "Sprints" });
      await expect(settingsModal).toBeVisible();
      await chooseSelectMenu(page, settingsModal, "Incomplete tasks when completing a sprint", "Move to backlog");
      await settingsModal.getByRole("button", { name: "Save changes" }).click();
      await expect(settingsModal).toBeHidden();
      await expect(page.getByText("Sprint settings saved.")).toBeVisible();
      await page.goto(`/app/sprints?databaseId=${databaseId}`);
      await expect(page.getByText("Incomplete tasks: Move to backlog")).toBeVisible();
      await page.getByRole("button", { name: "Complete current sprint" }).click();
      const secondConfirm = page.getByRole("dialog", { name: "Complete current sprint" });
      await secondConfirm.getByRole("button", { name: "Complete sprint" }).click();
      await expect(page.getByText("1 moved to backlog.")).toBeVisible();
      await expect
        .poll(async () => {
          const state = (await (await page.request.get(`/api/databases/${databaseId}/sprints`)).json()) as {
            tasks: Array<{ title: string; sprintIds: string[] }>;
          };
          return state.tasks.find((task) => task.title === "Sprint Task A")?.sprintIds;
        })
        .toEqual([]);
      await expect(page.locator(".sprint-column").nth(2).getByRole("link", { name: "Sprint Task A" })).toBeVisible();

      await page.goto(`/app/db/${databaseId}`);
      await page.getByRole("button", { name: "Sprints", exact: true }).click();
      const disableModal = page.getByRole("dialog", { name: "Sprints" });
      await expect(disableModal.getByRole("link", { name: "Open sprint board" })).toBeVisible();
      await disableModal.getByRole("button", { name: "Disable sprints" }).click();
      const disableConfirm = page.getByRole("dialog", { name: "Disable sprints" });
      await expect(disableConfirm).toBeVisible();
      await disableConfirm.getByRole("button", { name: "Disable sprints" }).click();
      await expect(disableConfirm).toBeHidden();
      await expect(page.getByText("Sprints disabled. Task records were kept.")).toBeVisible();
      await page.goto("/app/sprints");
      await expect(page.getByText("No sprint boards yet")).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/databases/${databaseId}`, { headers: { "x-csrf-token": session.csrfToken } })
        .catch(() => undefined);
    }
  });
});
