import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - suggesting mode and review", () => {
  test("suggests text edits, opens block proposal dialog, accepts and rejects suggestions", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Suggesting Mode E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const original = await apiPost<{ block: { id: string } }>(
      page.request,
      `/api/pages/${pageId}/blocks`,
      { type: "paragraph", richText: [{ text: "Original paragraph" }] },
      session.csrfToken,
    );
    const blockId = original.block.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      const editable = page.locator(`.block-row[data-block-id="${blockId}"] .block-editable`);
      await expect(editable).toContainText("Original paragraph");
      const suggestToggle = page.getByRole("button", { name: "Suggesting", exact: true });
      await expect(suggestToggle).toHaveAttribute("aria-pressed", "false");
      await suggestToggle.click();
      await expect(suggestToggle).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator(".suggesting-banner")).toContainText("Suggesting mode");

      // Adding blocks opens a proposal dialog instead of adding immediately.
      const rowCount = await page.locator(".block-list .block-row").count();
      await editable.click();
      await page.keyboard.press("Enter");
      const suggestDialog = page.getByRole("dialog", { name: "Suggest block" });
      await expect(suggestDialog).toBeVisible();
      await suggestDialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(suggestDialog).toBeHidden();
      await expect(page.locator(".block-list .block-row")).toHaveCount(rowCount);

      // Typing proposes a suggestion and restores the original block.
      await editable.fill("Proposed wording");
      await page.getByLabel("Page title").click();
      await expect(page.getByText("Suggestion submitted for review.")).toBeVisible();
      await expect(editable).toHaveText("Original paragraph");

      const readSuggestions = async () =>
        (await (await page.request.get(`/api/pages/${pageId}/suggestions`)).json()) as {
          suggestions: Array<{
            id: string;
            status: string;
            original: { richText?: Array<{ text?: string }> };
            proposed: { richText?: Array<{ text?: string }> };
          }>;
        };
      await expect
        .poll(async () => {
          const body = await readSuggestions();
          return body.suggestions.find((item) => item.status === "open")?.proposed.richText?.[0]?.text ?? "";
        })
        .toBe("Proposed wording");
      const firstSuggestion = (await readSuggestions()).suggestions.find((item) => item.status === "open")!;
      expect(firstSuggestion.original.richText?.[0]?.text).toBe("Original paragraph");

      await page.getByRole("button", { name: /Review suggestions/ }).click();
      const panel = page.getByRole("dialog", { name: "Suggestions" });
      await expect(panel).toBeVisible();
      await expect(panel).toContainText("Original paragraph");
      await expect(panel).toContainText("Proposed wording");
      await expect(panel).toContainText("Open");
      await panel.getByRole("button", { name: "Accept", exact: true }).click();
      await expect(page.getByText("Suggestion accepted.")).toBeVisible();
      await expect(panel).toContainText("Accepted");
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await expect(panel).toBeHidden();
      await expect(editable).toHaveText("Proposed wording");
      expect((await readSuggestions()).suggestions.find((item) => item.id === firstSuggestion.id)?.status).toBe(
        "accepted",
      );

      // Reject a second suggestion and keep the accepted text.
      await expect(suggestToggle).toHaveAttribute("aria-pressed", "true");
      await editable.click();
      await editable.fill("Rejected wording");
      await page.getByLabel("Page title").click();
      await expect(editable).toHaveText("Proposed wording");
      await expect
        .poll(async () => {
          const body = await readSuggestions();
          return body.suggestions.filter((item) => item.status === "open").length;
        })
        .toBe(1);
      await page
        .getByRole("button", { name: /^Suggestions/ })
        .first()
        .click();
      await expect(panel).toBeVisible();
      const rejectedItem = panel
        .locator(".suggestion-item")
        .filter({ has: page.locator(".suggestion-after p", { hasText: "Rejected wording" }) });
      await expect(rejectedItem).toContainText("Rejected wording");
      await rejectedItem.getByRole("button", { name: "Reject", exact: true }).click();
      await expect(page.getByText("Suggestion rejected.")).toBeVisible();
      await expect(rejectedItem).toContainText("Rejected");
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await expect(editable).toHaveText("Proposed wording");
      expect((await readSuggestions()).suggestions.filter((item) => item.status === "open")).toHaveLength(0);
      expect((await readSuggestions()).suggestions.filter((item) => item.status === "rejected")).toHaveLength(1);

      await suggestToggle.click();
      await expect(suggestToggle).toHaveAttribute("aria-pressed", "false");
      await expect(page.locator(".suggesting-banner")).toHaveCount(0);
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
