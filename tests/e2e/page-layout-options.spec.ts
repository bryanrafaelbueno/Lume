import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - page appearance and layout options", () => {
  test("controls outline, inline comments and page discussions with persistence", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("page-layout"), "Page Layout User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Page Layout Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      {
        title: "Layout Page",
        content: [
          { type: "heading_1", richText: [{ text: "First layout heading" }] },
          { type: "heading_2", richText: [{ text: "Second layout heading" }] },
          { type: "paragraph", richText: [{ text: "Inline comment target paragraph" }] },
        ],
      },
      user.csrfToken,
    );
    const pageId = created.page.id;
    const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
      blocks: Array<{ id: string; type: string }>;
    };
    const paragraphId = detail.blocks.find((block) => block.type === "paragraph")!.id;
    const layoutOf = async () => {
      const response = await page.request.get(`/api/pages/${pageId}`);
      expect(response.ok(), await response.text()).toBeTruthy();
      return ((await response.json()) as { page: { layout: Record<string, unknown> } }).page.layout;
    };

    await apiPost(
      page.request,
      `/api/pages/${pageId}/comments`,
      { content: "Inline layout comment", blockId: paragraphId },
      user.csrfToken,
    );
    await apiPost(
      page.request,
      `/api/pages/${pageId}/comments`,
      { content: "Page level discussion comment" },
      user.csrfToken,
    );

    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Layout Page");

      const outline = page.getByRole("navigation", { name: "Page table of contents" });
      await expect(outline).toBeVisible();
      await expect(outline.getByRole("button", { name: "Go to First layout heading" })).toBeVisible();
      await expect(outline.getByRole("button", { name: "Go to Second layout heading" })).toBeVisible();

      const commentCard = page.locator(`.block-row[data-block-id="${paragraphId}"] .block-comment-card`);
      await expect(commentCard).toBeVisible();
      await expect(commentCard).toContainText("Page Layout User");
      await expect(commentCard).toContainText("Inline layout comment");

      const discussions = page.getByRole("region", { name: "Page discussions" });
      await expect(discussions).toBeVisible();
      await expect(discussions.getByText("Page level discussion comment")).toBeVisible();
      await expect(discussions.getByLabel("Add a page comment")).toBeVisible();

      const openLayout = async () => {
        await page.getByRole("button", { name: "More actions" }).click();
        const menu = page.getByRole("menu", { name: "More page actions" });
        await expect(menu).toBeVisible();
        await menu.getByRole("menuitem", { name: /^Appearance and layout/ }).click();
        const panel = page.getByRole("group", { name: "Appearance and layout" });
        await expect(panel).toBeVisible();
        return panel;
      };

      let panel = await openLayout();
      const outlineSwitch = panel.getByRole("switch", { name: "Table of contents" });
      const discussionsSwitch = panel.getByRole("switch", { name: "Page discussions" });
      const inlineGroup = panel.getByRole("radiogroup", { name: "Inline comments" });
      await expect(outlineSwitch).toHaveAttribute("aria-checked", "true");
      await expect(discussionsSwitch).toHaveAttribute("aria-checked", "true");
      await expect(inlineGroup.getByRole("radio", { name: "Default" })).toHaveAttribute("aria-checked", "true");
      await expect(inlineGroup.getByRole("radio", { name: "Minimal" })).toHaveAttribute("aria-checked", "false");

      await outlineSwitch.click();
      await expect(outlineSwitch).toHaveAttribute("aria-checked", "false");
      await expect(outline).toBeHidden();
      await expect.poll(async () => (await layoutOf()).outline).toBe(false);

      await inlineGroup.getByRole("radio", { name: "Minimal" }).click();
      await expect(inlineGroup.getByRole("radio", { name: "Minimal" })).toHaveAttribute("aria-checked", "true");
      await expect(commentCard).toBeHidden();
      const minimalIndicator = page.locator(`.block-row[data-block-id="${paragraphId}"] .block-comment-minimal`);
      await expect(minimalIndicator).toBeVisible();
      await expect(minimalIndicator).toContainText("1");
      await expect.poll(async () => (await layoutOf()).inlineComments).toBe("minimal");

      await discussionsSwitch.click();
      await expect(discussionsSwitch).toHaveAttribute("aria-checked", "false");
      await expect(discussions).toBeHidden();
      await expect.poll(async () => (await layoutOf()).pageDiscussions).toBe(false);
      await page.keyboard.press("Escape");

      await page.reload();
      await expect(page.getByLabel("Page title")).toHaveValue("Layout Page");
      await expect(outline).toBeHidden();
      await expect(commentCard).toBeHidden();
      await expect(minimalIndicator).toBeVisible();
      await expect(discussions).toBeHidden();

      panel = await openLayout();
      await expect(panel.getByRole("switch", { name: "Table of contents" })).toHaveAttribute("aria-checked", "false");
      await expect(panel.getByRole("switch", { name: "Page discussions" })).toHaveAttribute("aria-checked", "false");
      await expect(
        panel.getByRole("radiogroup", { name: "Inline comments" }).getByRole("radio", { name: "Minimal" }),
      ).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Escape");

      await minimalIndicator.click();
      const dialog = page.getByRole("dialog", { name: "Comments" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText("Showing comments for the selected block")).toBeVisible();
      await expect(dialog.getByText("Inline layout comment")).toBeVisible();
      await expect(dialog.getByText("Page level discussion comment")).toHaveCount(0);
      await expect(dialog.getByLabel("New comment")).toHaveCount(0);
      await dialog.getByRole("button", { name: "Show all comments" }).click();
      await expect(dialog.getByText("Showing comments for the selected block")).toHaveCount(0);
      await expect(dialog.getByText("Inline layout comment")).toBeVisible();
      await expect(dialog.getByText("Page level discussion comment")).toHaveCount(0);
      await expect(dialog.getByText("Page discussions are turned off for this page.")).toBeVisible();
      await expect(dialog.getByLabel("New comment")).toHaveCount(0);
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dialog).toBeHidden();

      const blockedPageComment = await page.request.post(`/api/pages/${pageId}/comments`, {
        data: { content: "Blocked page discussion" },
        headers: { "x-csrf-token": user.csrfToken },
      });
      expect(blockedPageComment.status()).toBe(403);
      const allowedInlineComment = await page.request.post(`/api/pages/${pageId}/comments`, {
        data: { content: "Another inline comment", blockId: paragraphId },
        headers: { "x-csrf-token": user.csrfToken },
      });
      expect(allowedInlineComment.ok(), await allowedInlineComment.text()).toBeTruthy();

      panel = await openLayout();
      await panel.getByRole("switch", { name: "Table of contents" }).click();
      await panel.getByRole("switch", { name: "Page discussions" }).click();
      await panel.getByRole("radiogroup", { name: "Inline comments" }).getByRole("radio", { name: "Default" }).click();
      await expect(panel.getByRole("switch", { name: "Table of contents" })).toHaveAttribute("aria-checked", "true");
      await expect(panel.getByRole("switch", { name: "Page discussions" })).toHaveAttribute("aria-checked", "true");
      await expect(
        panel.getByRole("radiogroup", { name: "Inline comments" }).getByRole("radio", { name: "Default" }),
      ).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Escape");

      await expect(outline).toBeVisible();
      await expect(discussions).toBeVisible();
      await expect(commentCard).toBeVisible();
      await expect(minimalIndicator).toHaveCount(0);
      await expect
        .poll(async () => {
          const layout = await layoutOf();
          return `${layout.outline}:${layout.pageDiscussions}:${layout.inlineComments}`;
        })
        .toBe("true:true:default");

      await discussions.getByLabel("Add a page comment").fill("New page discussion from UI");
      await discussions.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(page.getByText("Page discussion posted.")).toBeVisible();
      await expect(discussions.getByText("New page discussion from UI")).toBeVisible();

      await page.reload();
      await expect(outline).toBeVisible();
      await expect(discussions.getByText("New page discussion from UI")).toBeVisible();
      await expect(commentCard).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
