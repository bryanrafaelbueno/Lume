import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - teamspace actions and Help resources", () => {
  test("duplicates teamspace settings without pages or members and leaves a teamspace", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const stamp = Date.now();
    const originalName = `Parity Teamspace ${stamp}`;
    const copyName = `Parity Teamspace Copy ${stamp}`;
    const created = await apiPost<{ teamspace: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/teamspaces`,
      {
        name: originalName,
        description: "Duplicate settings only",
        privacy: "open",
        defaultLevel: "edit",
      },
      session.csrfToken,
    );
    const originalId = created.teamspace.id;
    const pageRes = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: `Teamspace Page ${stamp}`, teamspaceId: originalId },
      session.csrfToken,
    );
    const teamspacePageId = pageRes.page.id;
    let copyId = "";
    try {
      await page.goto("/app/settings?tab=teamspaces");
      const rows = page.locator(".teamspace-row");
      const originalRow = rows.filter({ hasText: originalName });
      await expect(originalRow).toBeVisible();
      await expect(originalRow).toContainText("open");
      await expect(originalRow).toContainText("default level edit");
      await expect(originalRow).toContainText("owner");
      const defaultRow = rows.filter({ hasText: "Default" }).first();
      await expect(defaultRow.getByRole("button", { name: "Leave" })).toHaveCount(0);

      await originalRow.getByRole("button", { name: "Duplicate" }).click();
      const duplicatePrompt = page.getByRole("dialog", { name: "Duplicate teamspace" });
      await expect(duplicatePrompt).toBeVisible();
      const nameInput = duplicatePrompt.getByLabel("New teamspace name");
      await expect(nameInput).toHaveValue(`${originalName} copy`);
      await nameInput.fill(copyName);
      await duplicatePrompt.getByRole("button", { name: "Duplicate", exact: true }).click();
      await expect(duplicatePrompt).toBeHidden();
      await expect(page.getByText("Teamspace duplicated. Pages and members were not copied.")).toBeVisible();

      const copyRow = rows.filter({ hasText: copyName });
      await expect(copyRow).toBeVisible();
      await expect(copyRow).toContainText("open");
      await expect(copyRow).toContainText("default level edit");
      await expect(copyRow).toContainText("1 member");
      await expect(copyRow).toContainText("owner");

      const list = (await (await page.request.get(`/api/workspaces/${workspaceId}/teamspaces`)).json()) as {
        teamspaces: Array<{
          id: string;
          name: string;
          privacy: string;
          defaultLevel: string;
          isDefault: boolean;
          members: unknown[];
        }>;
      };
      const duplicate = list.teamspaces.find((team) => team.name === copyName);
      expect(duplicate).toBeTruthy();
      copyId = duplicate!.id;
      expect(duplicate).toMatchObject({ privacy: "open", defaultLevel: "edit", isDefault: false });
      expect(duplicate!.members).toHaveLength(1);
      const allPages = (await (await page.request.get(`/api/workspaces/${workspaceId}/pages`)).json()) as {
        pages: Array<{ id: string; teamspaceId?: string | null }>;
      };
      expect(allPages.pages.some((item) => item.id === teamspacePageId && item.teamspaceId === originalId)).toBe(true);
      expect(allPages.pages.some((item) => item.teamspaceId === copyId)).toBe(false);

      await copyRow.getByRole("button", { name: "Leave" }).click();
      const leaveDialog = page.getByRole("dialog", { name: "Leave teamspace" });
      await expect(leaveDialog).toBeVisible();
      await leaveDialog.getByRole("button", { name: "Leave teamspace" }).click();
      await expect(leaveDialog).toBeHidden();
      await expect(page.getByText("You left the teamspace.")).toBeVisible();
      await expect(copyRow.getByRole("button", { name: "Join" })).toBeVisible();
      await expect(copyRow.getByRole("button", { name: "Leave" })).toHaveCount(0);
    } finally {
      for (const id of [copyId, originalId]) {
        if (!id) continue;
        await page.request
          .patch(`/api/workspaces/${workspaceId}/teamspaces/${id}`, {
            headers: { "x-csrf-token": session.csrfToken },
            data: { archive: true },
          })
          .catch(() => undefined);
      }
      await page.request
        .delete(`/api/pages/${teamspacePageId}/permanent`, { headers: { "x-csrf-token": session.csrfToken } })
        .catch(() => undefined);
    }
  });

  test("opens the Help menu, navigates Help center sections and exposes support links", async ({ page }) => {
    await openDemoApp(page);
    const helpButton = page.locator(".sidebar-nav, .sidebar").getByRole("button", { name: "Help and resources" });
    await expect(helpButton).toBeVisible();
    await helpButton.click();
    const menu = page.getByRole("menu", { name: "Help and resources" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Help center" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Documentation" })).toHaveAttribute(
      "href",
      "https://github.com/bryanrafaelbueno/Lume/tree/main/docs",
    );
    await expect(menu.getByRole("menuitem", { name: "Report an issue" })).toHaveAttribute(
      "href",
      "https://github.com/bryanrafaelbueno/Lume/issues",
    );
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    await helpButton.click();
    await page
      .getByRole("menu", { name: "Help and resources" })
      .getByRole("menuitem", { name: "Keyboard shortcuts" })
      .click();
    await expect(page).toHaveURL(/\/app\/help\?section=shortcuts$/);
    await expect(page.getByRole("heading", { name: "Help center", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Keyboard shortcuts", exact: true })).toBeVisible();
    await expect(page.getByText("Ctrl/Cmd + K")).toBeVisible();
    await expect(page.getByText("Open the block command menu", { exact: false })).toBeVisible();

    await helpButton.click();
    await page.getByRole("menu", { name: "Help and resources" }).getByRole("menuitem", { name: "What's new" }).click();
    await expect(page).toHaveURL(/\/app\/help\?section=whats-new$/);
    await expect(page.getByRole("heading", { name: "What's new", exact: true })).toBeVisible();
    await expect(page.getByText("Task databases and My tasks", { exact: false })).toBeVisible();
    await expect(page.getByText("Agent routines", { exact: false }).first()).toBeVisible();

    await page
      .getByRole("link", { name: "Documentation" })
      .click({ trial: true })
      .catch(() => undefined);
    const supportLinks = page.locator("#support a");
    await expect(supportLinks.filter({ hasText: "Documentation" })).toHaveAttribute(
      "href",
      "https://github.com/bryanrafaelbueno/Lume/tree/main/docs",
    );
    await expect(supportLinks.filter({ hasText: "Report an issue" })).toHaveAttribute(
      "href",
      "https://github.com/bryanrafaelbueno/Lume/issues",
    );
  });
});
