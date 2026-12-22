import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - customize database page layout", () => {
  test("customizes record layout modules and options and restores the original layout", async ({ page }) => {
    test.setTimeout(150_000);
    const user = await registerViaApi(page.request, uniqueEmail("db-layout"), "DB Layout User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `DB Layout Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const database = await apiPost<{
      database: {
        database: { id: string };
        pageId: string;
        dataSources: Array<{ id: string }>;
      };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: "Layout Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Status", type: "select", config: { options: ["Open", "Done"] } },
          { name: "Notes", type: "rich_text" },
        ],
      },
      user.csrfToken,
    );
    const databaseId = database.database.database.id;
    const databasePageId = database.database.pageId;
    const dataSourceId = database.database.dataSources[0]!.id;
    const createdRecord = await apiPost<{ record: { id: string } }>(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      { properties: { Name: "Alpha", Status: "Open", Notes: "Hello layout" } },
      user.csrfToken,
    );
    const recordId = createdRecord.record.id;
    await apiPost(
      page.request,
      `/api/data-sources/${dataSourceId}/templates`,
      { name: "Standard template", properties: { Name: "Templated" }, sourceRecordId: recordId },
      user.csrfToken,
    );
    const layoutOf = async () => {
      const response = await page.request.get(`/api/databases/${databaseId}`);
      expect(response.ok(), await response.text()).toBeTruthy();
      return (
        (await response.json()) as {
          page: { layout: Record<string, unknown> };
        }
      ).page.layout;
    };

    try {
      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();
      const openMenu = async () => {
        await page.getByRole("button", { name: "More database actions" }).click();
        const menu = page.getByRole("menu", { name: "Database actions" });
        await expect(menu).toBeVisible();
        return menu;
      };

      let menu = await openMenu();
      await expect(menu.getByRole("menuitem", { name: "Customize layout", exact: true })).toBeVisible();
      await menu.getByRole("menuitem", { name: "Customize layout", exact: true }).click();
      let dialog = page.getByRole("dialog", { name: "Customize layout" });
      await expect(dialog).toBeVisible();
      const preview = dialog.getByRole("region", { name: "Layout preview" });
      await expect(preview).toContainText("New page");
      await expect(preview).toContainText("Property group");
      await expect(preview).toContainText("Page discussions");
      await expect(preview).toContainText("Content");

      const structure = dialog.getByRole("group", { name: "Structure" });
      await expect(structure.getByRole("button", { name: "Simple" })).toHaveAttribute("aria-pressed", "true");
      await structure.getByRole("button", { name: "With tabs" }).click();
      await expect(structure.getByRole("button", { name: "With tabs" })).toHaveAttribute("aria-pressed", "true");
      await expect(preview.locator(".db-layout-preview-tabs")).toBeVisible();

      await chooseSelectMenu(dialog, dialog, "Inline comments", "Minimal");
      await dialog.getByRole("switch", { name: "Page discussions" }).click();
      await expect(dialog.getByRole("switch", { name: "Page discussions" })).toHaveAttribute("aria-checked", "false");
      await expect(preview.locator('[data-module="discussions"]')).toContainText("Hidden");
      await expect(preview).not.toContainText("Add a comment");
      await dialog.getByRole("switch", { name: "Property icons" }).click();
      await dialog.getByRole("switch", { name: "Full width" }).click();
      await dialog.getByRole("switch", { name: "Database templates" }).click();
      await dialog.getByRole("switch", { name: "Pin Status to header" }).click();
      await expect(dialog.getByRole("switch", { name: "Pin Status to header" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await dialog.getByRole("switch", { name: "Show Notes in property group" }).click();
      await expect(dialog.getByRole("switch", { name: "Show Notes in property group" })).toHaveAttribute(
        "aria-checked",
        "false",
      );
      await dialog.getByRole("button", { name: "Move Status up" }).click();
      await expect(preview.locator(".db-layout-pinned-preview")).toContainText("Status");
      await expect(preview.locator(".db-layout-group-preview")).not.toContainText("Notes");

      await dialog.getByRole("button", { name: "Apply to all pages" }).click();
      await expect(page.getByText("Layout applied to all pages.").first()).toBeVisible();
      await expect(dialog).toBeHidden();
      const savedLayout = await layoutOf();
      expect(savedLayout).toMatchObject({
        pageDiscussions: false,
        inlineComments: "minimal",
        databasePage: {
          structure: "tabs",
          inlineComments: "minimal",
          pageDiscussions: false,
          propertyIcons: true,
          fullWidth: true,
          databaseTemplates: false,
          propertyLabels: true,
          headerProperties: ["Status"],
          hiddenProperties: ["Notes"],
          propertyOrder: ["Status", "Name", "Notes"],
        },
      });

      await page.locator(".db-table").getByRole("button", { name: "Open", exact: true }).first().click();
      let peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek).toBeVisible();
      await expect(peek).toHaveClass(/record-peek-wide/);
      const tabs = peek.getByRole("tablist", { name: "Record page sections" });
      await expect(tabs).toBeVisible();
      await expect(tabs.getByRole("tab", { name: "Properties" })).toHaveAttribute("aria-selected", "true");
      await expect(peek.locator(".record-pinned-property")).toContainText("Status");
      await expect(peek.locator(".field label svg").first()).toBeVisible();
      await expect(peek.getByLabel(/^Notes/)).toHaveCount(0);
      await expect(peek.getByRole("button", { name: "Save as template" })).toHaveCount(0);
      await expect(peek.getByRole("region", { name: "Record discussions" })).toHaveCount(0);
      await tabs.getByRole("tab", { name: "Details" }).click();
      await expect(peek.getByText("Dependencies", { exact: true })).toBeVisible();
      await expect(peek.getByLabel(/^Status/)).toHaveCount(0);
      await tabs.getByRole("tab", { name: "Properties" }).click();
      await peek.getByRole("button", { name: "Close panel" }).click();
      await expect(peek).toBeHidden();

      await page.getByRole("button", { name: "New record", exact: true }).click();
      const newDialog = page.getByRole("dialog", { name: "New record" });
      await expect(newDialog).toBeVisible();
      await expect(newDialog.getByRole("combobox", { name: "Use template" })).toHaveCount(0);
      await newDialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(newDialog).toBeHidden();
      await page.getByRole("button", { name: "New options" }).click();
      const newMenu = page.getByRole("menu", { name: "New options" });
      await expect(newMenu).toBeVisible();
      await expect(newMenu.getByRole("menuitem", { name: "Templates", exact: true })).toHaveCount(0);
      await page.keyboard.press("Escape");

      menu = await openMenu();
      await menu.getByRole("menuitem", { name: "Customize layout", exact: true }).click();
      dialog = page.getByRole("dialog", { name: "Customize layout" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Restore original layout" }).click();
      await expect(
        dialog.getByRole("group", { name: "Structure" }).getByRole("button", { name: "Simple" }),
      ).toHaveAttribute("aria-pressed", "true");
      await dialog.getByRole("button", { name: "Apply to all pages" }).click();
      await expect(dialog).toBeHidden();
      const restoredLayout = await layoutOf();
      expect(restoredLayout).toMatchObject({
        pageDiscussions: true,
        inlineComments: "default",
        databasePage: {
          structure: "simple",
          inlineComments: "default",
          pageDiscussions: true,
          propertyIcons: false,
          fullWidth: false,
          databaseTemplates: true,
          propertyLabels: true,
          headerProperties: [],
          hiddenProperties: [],
        },
      });

      await page.locator(".db-table").getByRole("button", { name: "Open", exact: true }).first().click();
      peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek).toBeVisible();
      await expect(peek).not.toHaveClass(/record-peek-wide/);
      await expect(peek.getByRole("tablist", { name: "Record page sections" })).toHaveCount(0);
      await expect(peek.getByLabel(/^Notes/)).toBeVisible();
      await expect(peek.getByRole("button", { name: "Save as template" })).toBeVisible();
      const discussions = peek.getByRole("region", { name: "Record discussions" });
      await expect(discussions).toBeVisible();
      await discussions.getByLabel("Add a record comment").fill("Layout discussion note");
      await discussions.getByRole("button", { name: "Post comment", exact: true }).click();
      await expect(discussions).toContainText("Layout discussion note");
      await expect
        .poll(async () => {
          const recordResponse = await page.request.get(`/api/records/${recordId}`);
          const recordBody = (await recordResponse.json()) as { page: { id: string } | null };
          if (!recordBody.page?.id) return false;
          const commentsResponse = await page.request.get(`/api/pages/${recordBody.page.id}/comments`);
          const body = (await commentsResponse.json()) as { comments: Array<{ content: string }> };
          return body.comments.some((comment) => comment.content === "Layout discussion note");
        })
        .toBe(true);
      await peek.getByRole("button", { name: "Close panel" }).click();
      expect(databasePageId).toBeTruthy();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
