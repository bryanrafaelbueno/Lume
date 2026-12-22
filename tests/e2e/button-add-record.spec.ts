import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, openDemoApp } from "./helpers";

test.describe("Notion parity - button add record with friendly property editors", () => {
  test("configures Add line to LOG with variables, date shortcuts, select, checkbox, tags and number", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const suffix = Date.now();
    const createdDb = await apiPost<{
      database: { database: { id: string }; dataSources: Array<{ id: string }> };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: `Button LOG DB ${suffix}`,
        properties: [
          { name: "Name", type: "title" },
          { name: "Data", type: "date" },
          {
            name: "Status",
            type: "select",
            config: {
              options: [
                { name: "Planned", color: "blue" },
                { name: "Done", color: "green" },
              ],
            },
          },
          { name: "Done", type: "checkbox" },
          {
            name: "Tags",
            type: "multi_select",
            config: {
              options: [
                { name: "urgent", color: "red" },
                { name: "study", color: "blue" },
              ],
            },
          },
          { name: "Count", type: "number" },
        ],
      },
      session.csrfToken,
    );
    const databaseId = createdDb.database.database.id;
    const sourceId = createdDb.database.dataSources[0]!.id;
    const createdPage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: `Button LOG Page ${suffix}` },
      session.csrfToken,
    );
    const pageId = createdPage.page.id;
    const createdBlock = await apiPost<{ block: { id: string } }>(
      page.request,
      `/api/pages/${pageId}/blocks`,
      {
        type: "button",
        richText: [{ text: "Add line to LOG" }],
        content: { actions: [] },
      },
      session.csrfToken,
    );
    const blockId = createdBlock.block.id;
    const blockContent = async () => {
      const response = await page.request.get(`/api/pages/${pageId}`);
      const body = (await response.json()) as {
        blocks: Array<{ id: string; content: Record<string, unknown> }>;
      };
      return body.blocks.find((block) => block.id === blockId)?.content ?? {};
    };
    try {
      await page.goto(`/app/page/${pageId}`);
      const buttonBlock = page.locator(".button-block");
      await expect(buttonBlock).toBeVisible();
      await buttonBlock.hover();
      await buttonBlock.getByRole("button", { name: "Configure button" }).click();
      await buttonBlock.getByRole("button", { name: "Add action", exact: true }).click();
      await chooseSelectMenu(page, buttonBlock, "Button action type 1", "Add database record");
      await chooseSelectMenu(page, buttonBlock, "Button action database 1", `Button LOG DB ${suffix}`);

      const titleInput = buttonBlock.getByLabel("Button record title 1");
      await titleInput.fill("LOG");
      await buttonBlock.getByRole("button", { name: "Insert {{today}} into record title" }).click();
      await expect(titleInput).toHaveValue("LOG {{today}}");

      await buttonBlock.getByRole("button", { name: "Add property", exact: true }).click();
      await chooseSelectMenu(page, buttonBlock, "Button property name 1.1", "Data");
      await expect(buttonBlock.getByRole("button", { name: "Use today for button property 1.1" })).toBeVisible();
      await buttonBlock.getByRole("button", { name: "Use today for button property 1.1" }).click();
      await expect(buttonBlock.locator(".button-variable-token").first()).toContainText("{{today}}");

      await buttonBlock.getByRole("button", { name: "Add property", exact: true }).click();
      await chooseSelectMenu(page, buttonBlock, "Button property name 1.2", "Status");
      await chooseSelectMenu(page, buttonBlock, "Button property value 1.2", "Done");

      await buttonBlock.getByRole("button", { name: "Add property", exact: true }).click();
      await chooseSelectMenu(page, buttonBlock, "Button property name 1.3", "Done");
      await chooseSelectMenu(page, buttonBlock, "Button property value 1.3", "Checked");

      await buttonBlock.getByRole("button", { name: "Add property", exact: true }).click();
      await chooseSelectMenu(page, buttonBlock, "Button property name 1.4", "Tags");
      await buttonBlock.getByRole("button", { name: "Edit Button property value 1.4" }).click();
      const tagsDialog = page.getByRole("dialog", { name: "Edit Tags" });
      await expect(tagsDialog).toBeVisible();
      await tagsDialog.getByRole("listbox", { name: "Tags options" }).getByRole("option", { name: "urgent" }).click();
      await tagsDialog.getByRole("listbox", { name: "Tags options" }).getByRole("option", { name: "study" }).click();
      await tagsDialog.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(tagsDialog).toBeHidden();
      await expect(buttonBlock.getByRole("button", { name: "Edit Button property value 1.4" })).toBeVisible();

      await buttonBlock.getByRole("button", { name: "Add property", exact: true }).click();
      await chooseSelectMenu(page, buttonBlock, "Button property name 1.5", "Count");
      const countInput = buttonBlock.getByLabel("Button property value 1.5");
      await expect(countInput).toHaveAttribute("inputmode", "decimal");
      await countInput.fill("42");
      await countInput.blur();

      await expect
        .poll(async () => {
          const action = (
            (await blockContent()).actions as Array<{
              type?: string;
              config?: { title?: string; propertyEdits?: Array<{ property: string; value: string }> };
            }>
          )?.[0];
          return {
            type: action?.type,
            title: action?.config?.title,
            edits: action?.config?.propertyEdits?.map((item) => `${item.property}=${item.value}`),
          };
        })
        .toEqual({
          type: "add_record",
          title: "LOG {{today}}",
          edits: ["Data={{today}}", "Status=Done", "Done=true", "Tags=urgent, study", "Count=42"],
        });

      await buttonBlock.getByRole("button", { name: "Done", exact: true }).click();
      await page.reload();
      const reloaded = page.locator(".button-block");
      await expect(reloaded).toBeVisible();
      await reloaded.hover();
      await reloaded.getByRole("button", { name: "Configure button" }).click();
      await expect(reloaded.getByLabel("Button record title 1")).toHaveValue("LOG {{today}}");
      await expect(reloaded.locator(".button-variable-token").first()).toContainText("{{today}}");
      await expect(reloaded.getByRole("combobox", { name: "Button property value 1.2" })).toContainText("Done");
      await expect(reloaded.getByRole("combobox", { name: "Button property value 1.3" })).toContainText("Checked");
      await expect(reloaded.getByLabel("Button property value 1.5")).toHaveValue("42");
      await reloaded.getByRole("button", { name: "Done", exact: true }).click();

      await reloaded.getByRole("button", { name: /Add line to LOG/ }).click();
      await expect(page.getByText("Button executed.").last()).toBeVisible();
      const recordsResponse = await page.request.get(`/api/data-sources/${sourceId}/records?limit=100`);
      const recordsBody = (await recordsResponse.json()) as {
        records: Array<{ properties: Record<string, unknown> }>;
      };
      const created = recordsBody.records.find((record) => String(record.properties.Name ?? "").startsWith("LOG "));
      expect(created).toBeTruthy();
      const logName = String(created!.properties.Name);
      const dateSuffix = /^LOG (\d{4}-\d{2}-\d{2})$/.exec(logName)?.[1];
      expect(dateSuffix).toBeTruthy();
      expect(created!.properties).toMatchObject({
        Data: dateSuffix,
        Status: "Done",
        Done: true,
        Tags: ["urgent", "study"],
        Count: 42,
      });
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      await page.request.delete(`/api/databases/${databaseId}`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
