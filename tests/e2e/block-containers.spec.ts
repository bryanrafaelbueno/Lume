import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

type TreeBlock = {
  id: string;
  type: string;
  richText?: Array<{ text: string }>;
  content?: Record<string, unknown>;
  children?: TreeBlock[];
};

function textOf(block: TreeBlock): string {
  return (block.richText ?? []).map((span) => span.text).join("");
}

test.describe("Notion parity - columns, synced blocks and tabs", () => {
  test("manages columns, sync copies and tabs with friendly controls, persistence and public layouts", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Blocks Containers E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const pageBlocks = async () => {
      const response = await page.request.get(`/api/pages/${pageId}`);
      return ((await response.json()) as { blocks: TreeBlock[] }).blocks;
    };
    const socialPage = await context.newPage();
    try {
      await page.goto(`/app/page/${pageId}`);
      const firstEditable = page.locator(".block-editable").first();
      await firstEditable.click();
      await page.keyboard.type("/");
      const filter = page.getByLabel("Filter commands");
      await filter.fill("Columns");
      await filter.press("Enter");
      const columns = page.locator(".block-columns .block-column");
      await expect(columns).toHaveCount(2);
      await expect(page.locator(".block-columns-toolbar")).toContainText("2 columns");
      await expect(columns.nth(0).getByText("Column 1", { exact: true })).toBeVisible();
      const leftEditable = columns.nth(0).locator(".block-editable").first();
      await expect(leftEditable).toBeFocused();
      await page.keyboard.type("Left column");
      await columns.nth(1).locator(".block-editable").first().click();
      await page.keyboard.type("Right column");

      await page.locator(".block-columns-wrap").hover();
      await page.getByRole("button", { name: "Add column", exact: true }).click();
      await expect(columns).toHaveCount(3);
      const thirdEditable = columns.nth(2).locator(".block-editable").first();
      await expect(thirdEditable).toBeFocused();
      await page.keyboard.type("Third column");
      await thirdEditable.blur();
      await expect
        .poll(async () => {
          const root = (await pageBlocks()).find((block) => block.type === "column_list");
          return root?.children?.map((column) => textOf(column.children?.[0] ?? { id: "", type: "" }));
        })
        .toEqual(["Left column", "Right column", "Third column"]);

      await page.locator(".block-columns-wrap").hover();
      await columns.nth(1).getByRole("button", { name: "Remove column 2", exact: true }).click();
      const removeColumnDialog = page.getByRole("dialog", { name: "Remove column 2" });
      await expect(removeColumnDialog).toBeVisible();
      await removeColumnDialog.getByRole("button", { name: "Remove column", exact: true }).click();
      await expect(removeColumnDialog).toBeHidden();
      await expect(columns).toHaveCount(2);
      await expect(columns.nth(0)).toContainText("Left column");
      await expect(columns.nth(1)).toContainText("Third column");
      await expect(page.locator(".block-columns-toolbar")).toContainText("2 columns");

      await page.getByRole("button", { name: "Add block", exact: true }).click();
      await expect(page.locator(".block-editable").last()).toBeFocused();
      await page.keyboard.type("/");
      await page.getByLabel("Filter commands").fill("Synced block");
      await page.getByLabel("Filter commands").press("Enter");
      const syncedSource = page.locator(".block-synced-source");
      await expect(syncedSource).toBeVisible();
      await expect(syncedSource).toContainText("Synced block");
      const sourceEditable = syncedSource.locator(".block-editable");
      await expect(sourceEditable).toBeFocused();
      await page.keyboard.type("Shared facts");
      await sourceEditable.blur();
      await page.waitForTimeout(250);
      const sourceRow = page.locator(".block-row", { has: sourceEditable });
      await sourceRow.hover();
      await sourceRow.getByRole("button", { name: "Block options" }).click();
      await page.getByRole("button", { name: /Sync as copy/ }).click();
      const syncedCopy = page.locator(".block-synced-copy");
      await expect(syncedCopy).toHaveCount(1);
      await expect(syncedCopy).toContainText("Synced copy (read-only)");
      await expect(syncedCopy).toContainText("Shared facts");
      await sourceEditable.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" updated");
      await sourceEditable.blur();
      await expect(syncedCopy).toContainText("Shared facts updated");

      await page.getByRole("button", { name: "Add block", exact: true }).click();
      await expect(page.locator(".block-editable").last()).toBeFocused();
      await page.keyboard.type("/");
      await page.getByLabel("Filter commands").fill("Tabs");
      await page.getByLabel("Filter commands").press("Enter");
      const tablist = page.getByRole("tablist", { name: "Tabs" });
      await expect(tablist).toBeVisible();
      await expect(tablist.getByRole("tab")).toHaveCount(2);
      const panel = page.locator(".block-tab-panel").first();
      await expect(panel.locator(".block-editable").first()).toBeFocused();
      await page.keyboard.type("Tab one content");
      await tablist.getByRole("tab", { name: "Tab 2", exact: true }).click();
      await panel.locator(".block-editable").first().click();
      await page.keyboard.type("Tab two content");

      await page.locator(".block-tabs").hover();
      await page.getByRole("button", { name: "Add tab", exact: true }).click();
      await expect(tablist.getByRole("tab")).toHaveCount(3);
      const thirdTab = tablist.getByRole("tab", { name: "Tab 3", exact: true });
      await expect(thirdTab).toHaveAttribute("aria-selected", "true");
      await expect(panel.locator(".block-editable").first()).toBeFocused();
      await page.keyboard.type("Tab three content");
      await page.locator(".block-tabs").hover();
      await page.getByLabel("Active tab label").fill("Overview");
      const overviewTab = tablist.getByRole("tab", { name: "Overview", exact: true });
      await expect(overviewTab).toHaveAttribute("aria-selected", "true");
      await expect(panel).toContainText("Tab three content");

      await tablist.getByRole("tab", { name: "Tab 1", exact: true }).click();
      await expect(tablist.getByRole("tab", { name: "Tab 1", exact: true })).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(tablist.getByRole("tab", { name: "Tab 2", exact: true })).toBeFocused();
      await expect(tablist.getByRole("tab", { name: "Tab 2", exact: true })).toHaveAttribute("aria-selected", "true");
      await expect(panel).toContainText("Tab two content");
      await page.keyboard.press("End");
      await expect(overviewTab).toBeFocused();
      await expect(overviewTab).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Home");
      await expect(tablist.getByRole("tab", { name: "Tab 1", exact: true })).toBeFocused();

      await overviewTab.click();
      await page.locator(".block-tabs").hover();
      await page.getByRole("button", { name: "Remove current tab", exact: true }).click();
      const removeTabDialog = page.getByRole("dialog", { name: "Remove Overview" });
      await expect(removeTabDialog).toBeVisible();
      await removeTabDialog.getByRole("button", { name: "Remove tab", exact: true }).click();
      await expect(removeTabDialog).toBeHidden();
      await expect(tablist.getByRole("tab")).toHaveCount(2);
      await expect(tablist.getByRole("tab", { name: "Tab 1", exact: true })).toBeVisible();
      await expect(tablist.getByRole("tab", { name: "Tab 2", exact: true })).toHaveAttribute("aria-selected", "true");
      await expect(panel).toContainText("Tab two content");
      await expect
        .poll(async () => {
          const tabGroup = (await pageBlocks()).find((block) => block.type === "tab" && block.children?.length);
          return tabGroup?.content?.tabs;
        })
        .toEqual(["Tab 1", "Tab 2"]);

      await page.waitForTimeout(350);
      await page.reload();
      await expect(page.locator(".block-columns .block-column")).toHaveCount(2);
      await expect(page.locator(".block-columns .block-column").first()).toContainText("Left column");
      await expect(page.locator(".block-columns .block-column").last()).toContainText("Third column");
      await expect(page.locator(".block-synced-copy")).toContainText("Shared facts updated");
      const reloadedTabs = page.getByRole("tablist", { name: "Tabs" });
      await expect(reloadedTabs.getByRole("tab")).toHaveText(["Tab 1", "Tab 2"]);
      await reloadedTabs.getByRole("tab", { name: "Tab 1", exact: true }).click();
      await expect(page.locator(".block-tab-panel")).toContainText("Tab one content");

      const access = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "view" },
      });
      expect(access.ok(), await access.text()).toBeTruthy();
      const slug = ((await access.json()) as { generalAccess: { slug: string } }).generalAccess.slug;

      await socialPage.goto(`/p/${slug}`, { waitUntil: "domcontentloaded" });
      const publicColumns = socialPage.locator(".public-columns .public-column");
      await expect(publicColumns).toHaveCount(2);
      await expect(publicColumns.nth(0)).toContainText("Left column");
      await expect(publicColumns.nth(1)).toContainText("Third column");
      const publicTablist = socialPage.getByRole("tablist", { name: "Tabs" });
      await expect(publicTablist.getByRole("tab")).toHaveText(["Tab 1", "Tab 2"]);
      const publicPanel = socialPage.locator(".public-tab-panel, .block-tab-panel").first();
      await expect(publicPanel).toContainText("Tab one content");
      await publicTablist.getByRole("tab", { name: "Tab 2", exact: true }).click();
      await expect(publicPanel).toContainText("Tab two content");
      await expect(publicTablist.getByRole("tab", { name: "Tab 2", exact: true })).toBeFocused();
      await socialPage.keyboard.press("ArrowLeft");
      await expect(publicTablist.getByRole("tab", { name: "Tab 1", exact: true })).toBeFocused();
      await expect(publicPanel).toContainText("Tab one content");
      await expect(socialPage.locator("article").getByText("Shared facts updated")).toHaveCount(2);

      const editAccess = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "edit" },
      });
      expect(editAccess.ok(), await editAccess.text()).toBeTruthy();
      await socialPage.reload({ waitUntil: "domcontentloaded" });
      await socialPage.locator(".public-collab-editable").first().waitFor({ state: "visible", timeout: 15000 });
      await expect(socialPage.locator(".public-columns .public-column")).toHaveCount(2);
      await expect(socialPage.locator(".public-columns .public-column").first()).toContainText("Left column");
      const collabTabs = socialPage.getByRole("tablist", { name: "Tabs" });
      await expect(collabTabs.getByRole("tab")).toHaveText(["Tab 1", "Tab 2"]);
      const collabPanel = socialPage.locator(".block-tab-panel");
      await expect(collabPanel).toContainText("Tab one content");
      await collabTabs.getByRole("tab", { name: "Tab 2", exact: true }).click();
      await expect(collabPanel).toContainText("Tab two content");
      await expect(collabPanel.locator(".block-editable")).toBeEditable();
    } finally {
      await socialPage.close();
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
