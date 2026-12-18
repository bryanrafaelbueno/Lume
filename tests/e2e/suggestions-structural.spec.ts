import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, openDemoApp } from "./helpers";

test.describe("Notion parity - structural suggestions", () => {
  test("suggests adding, moving and deleting blocks and applies accepted changes", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Structural Suggestions E2E", text: "Alpha" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
      blocks: Array<{ id: string }>;
    };
    const second = await apiPost<{ block: { id: string } }>(
      page.request,
      `/api/pages/${pageId}/blocks`,
      { type: "paragraph", richText: [{ text: "Beta" }], afterBlockId: detail.blocks[0]!.id },
      session.csrfToken,
    );
    expect(second.block.id).toBeTruthy();
    try {
      await page.goto(`/app/page/${pageId}`);
      const editables = page.locator(".block-editable");
      await expect(editables).toHaveCount(2);
      await page.getByRole("button", { name: "Suggesting", exact: true }).click();
      await expect(page.getByRole("button", { name: "Suggesting", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      // Add a new block proposal through the Suggest block dialog (Enter in a block).
      await editables.first().click();
      await editables.first().press("End");
      await page.keyboard.press("Enter");
      const addDialog = page.getByRole("dialog", { name: "Suggest block" });
      await expect(addDialog).toBeVisible();
      await chooseSelectMenu(page, addDialog, "Suggested block type", "Heading 2");
      await addDialog.getByLabel("Block text").fill("Suggested structural heading");
      await addDialog.getByRole("button", { name: "Suggest block" }).click();
      await expect(page.getByText("Suggestion submitted for review.").last()).toBeVisible();
      await expect(addDialog).toBeHidden();
      await expect(editables).toHaveCount(2);

      await page.getByRole("button", { name: /Review suggestions/ }).click();
      let panel = page.getByRole("dialog", { name: "Suggestions" });
      await expect(panel).toBeVisible();
      const addItem = panel.locator(".suggestion-item", { hasText: "Suggested structural heading" });
      await expect(addItem).toContainText("Add a new");
      await expect(addItem).toContainText('after "Alpha"');
      await addItem.getByRole("button", { name: "Accept", exact: true }).click();
      await expect(page.getByText("Suggestion accepted.").last()).toBeVisible();
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await expect(editables).toHaveCount(3);
      await expect(page.locator(".block-heading-2")).toContainText("Suggested structural heading");
      await expect(editables.nth(0)).toHaveText("Alpha");
      await expect(editables.nth(2)).toHaveText("Beta");

      // Move a block by dragging in Suggesting mode.
      await page
        .locator(".block-drag-handle")
        .nth(2)
        .dragTo(page.locator(".block-row").first(), { targetPosition: { x: 60, y: 4 } });
      await expect(page.getByText("Suggestion submitted for review.").last()).toBeVisible();
      await expect(editables.nth(0)).toHaveText("Alpha");
      await expect(editables.nth(2)).toHaveText("Beta");

      await page.getByRole("button", { name: /Review suggestions/ }).click();
      panel = page.getByRole("dialog", { name: "Suggestions" });
      const moveItem = panel.locator(".suggestion-item", { hasText: "Move block" });
      await expect(moveItem).toContainText('before "Alpha"');
      await moveItem.getByRole("button", { name: "Accept", exact: true }).click();
      await expect(page.getByText("Suggestion accepted.").last()).toBeVisible();
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await expect(editables.nth(0)).toHaveText("Beta");
      await expect(editables.nth(1)).toHaveText("Alpha");
      await expect(editables.nth(2)).toHaveText("Suggested structural heading");

      // Delete a block via the block menu proposes removal instead of deleting immediately.
      const alphaRow = page.locator(".block-row", { hasText: "Alpha" }).first();
      await alphaRow.locator(".block-drag-handle").click();
      await alphaRow.locator(".block-options-menu").getByRole("button", { name: "Delete block" }).click();
      await expect(page.getByText("Suggestion submitted for review.").last()).toBeVisible();
      await expect(editables).toHaveCount(3);
      await expect(editables.nth(1)).toHaveText("Alpha");

      await page.getByRole("button", { name: /Review suggestions/ }).click();
      panel = page.getByRole("dialog", { name: "Suggestions" });
      const deleteItem = panel.locator(".suggestion-item", { hasText: "Remove this" });
      await expect(deleteItem).toContainText("Alpha");
      await deleteItem.getByRole("button", { name: "Accept", exact: true }).click();
      await expect(page.getByText("Suggestion accepted.").last()).toBeVisible();
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await expect(editables).toHaveCount(2);
      await expect(page.locator(".block-list")).not.toContainText("Alpha");
      await expect(editables.nth(0)).toHaveText("Beta");

      const finalDetail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
        blocks: Array<{ type: string; richText?: Array<{ text?: string }> }>;
      };
      expect(finalDetail.blocks.map((block) => block.richText?.map((span) => span.text).join("") ?? "")).toEqual([
        "Beta",
        "Suggested structural heading",
      ]);
      expect(finalDetail.blocks[1]?.type).toBe("heading_2");
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
