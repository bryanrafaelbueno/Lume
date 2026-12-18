import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - Files and Place property cells", () => {
  test("uploads files, adds links, edits places in table, record peek and inline database", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const suffix = Date.now();
    const created = await apiPost<{
      database: { database: { id: string }; dataSources: Array<{ id: string }>; views: Array<{ id: string }> };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: `Files Place E2E ${suffix}`,
        properties: [
          { name: "Name", type: "title" },
          { name: "Attachments", type: "files" },
          { name: "Location", type: "place" },
        ],
      },
      session.csrfToken,
    );
    const databaseId = created.database.database.id;
    const dataSourceId = created.database.dataSources[0]!.id;
    const tableViewId = created.database.views[0]!.id;
    const record = await apiPost<{ record: { id: string } }>(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      { properties: { Name: "Project X" } },
      session.csrfToken,
    );
    const recordId = record.record.id;
    const inlinePage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: `Inline Files Place ${suffix}` },
      session.csrfToken,
    );
    const inlinePageId = inlinePage.page.id;
    await apiPost(
      page.request,
      `/api/pages/${inlinePageId}/blocks`,
      {
        type: "child_database",
        content: {
          databaseId,
          dataSourceId,
          viewId: tableViewId,
          title: "Inline Files Place",
        },
      },
      session.csrfToken,
    );
    try {
      await page.goto(`/app/db/${databaseId}`);
      const row = page.getByLabel("Name of Project X").locator("xpath=ancestor::tr");

      // Files cell modal: upload + URL link + save.
      await row.getByRole("button", { name: "Attachments of Project X" }).click();
      let dialog = page.getByRole("dialog", { name: "Files - Attachments" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("No files attached");
      await dialog.getByLabel("Upload files", { exact: true }).setInputFiles({
        name: "brief.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Project brief body"),
      });
      await expect(dialog.locator(".files-property-editor-row", { hasText: "brief.txt" })).toBeVisible();
      await dialog.getByLabel("File name", { exact: true }).fill("Reference");
      await dialog.getByLabel("File URL", { exact: true }).fill("https://example.com/ref.pdf");
      await dialog.getByRole("button", { name: "Add link", exact: true }).click();
      await expect(dialog.locator(".files-property-editor-row", { hasText: "Reference" })).toBeVisible();
      await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(page.getByText("Files updated.").last()).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(row.locator("a.file-property-pill", { hasText: "brief.txt" })).toBeVisible();
      await expect(row.locator('a.file-property-pill[href="https://example.com/ref.pdf"]')).toContainText("Reference");

      // Place cell modal: validation + save.
      await row.getByRole("button", { name: "Location of Project X" }).click();
      dialog = page.getByRole("dialog", { name: "Place - Location" });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("Place name").fill("Study café");
      await dialog.getByLabel("Latitude").fill("100");
      await dialog.getByLabel("Longitude").fill("-50.1633");
      await dialog.getByRole("button", { name: "Save place", exact: true }).click();
      await expect(dialog.getByText("Enter a latitude between -90 and 90.")).toBeVisible();
      await dialog.getByLabel("Latitude").fill("-25.0945");
      await expect(dialog.getByRole("link", { name: /Preview on OpenStreetMap/ })).toBeVisible();
      await dialog.getByRole("button", { name: "Save place", exact: true }).click();
      await expect(page.getByText("Place updated.").last()).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(row.locator(".place-property-trigger")).toContainText("Study café");

      const stored = (await (await page.request.get(`/api/records/${recordId}`)).json()) as {
        properties: {
          Attachments: Array<{ name: string; fileId?: string; url?: string }>;
          Location: { name: string; lat: number; lng: number };
        };
      };
      expect(stored.properties.Attachments.find((file) => file.name === "brief.txt")?.fileId).toBeTruthy();
      expect(stored.properties.Attachments.find((file) => file.name === "Reference")?.url).toBe(
        "https://example.com/ref.pdf",
      );
      expect(stored.properties.Location).toEqual({ name: "Study café", lat: -25.0945, lng: -50.1633 });

      // RecordPeek: edit existing files and place, with committed updates.
      await row.getByRole("button", { name: "Open", exact: true }).click();
      const peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek).toBeVisible();
      await peek.getByRole("button", { name: "Attachments", exact: true }).click();
      dialog = page.getByRole("dialog", { name: "Files - Attachments" });
      await dialog.getByRole("button", { name: "Remove Reference", exact: true }).click();
      await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(page.getByText("Files updated.").last()).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(peek.locator(".file-property-pill", { hasText: "brief.txt" })).toBeVisible();
      await expect(peek.locator(".file-property-pill", { hasText: "Reference" })).toHaveCount(0);
      await peek.getByRole("button", { name: "Location", exact: true }).click();
      dialog = page.getByRole("dialog", { name: "Place - Location" });
      await dialog.getByLabel("Place name").fill("Study hub");
      await dialog.getByRole("button", { name: "Save place", exact: true }).click();
      await expect(page.getByText("Place updated.").last()).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(peek.locator(".place-property-trigger")).toContainText("Study hub");
      await peek.getByRole("button", { name: "Close panel" }).click();
      await expect(peek).toBeHidden();

      // Inline database renders the same editable cells.
      await page.goto(`/app/page/${inlinePageId}`);
      await page.locator(".inline-database-table").waitFor({ state: "visible", timeout: 30000 });
      await page.getByRole("button", { name: /^Location row / }).click();
      dialog = page.getByRole("dialog", { name: "Place - Location" });
      await dialog.getByLabel("Place name").fill("Inline place");
      await dialog.getByRole("button", { name: "Save place", exact: true }).click();
      await expect(page.getByText("Place updated.").last()).toBeVisible();
      await expect(page.locator(".inline-database-table .place-property-trigger")).toContainText("Inline place");
      await expect
        .poll(async () => {
          const detail = (await (await page.request.get(`/api/records/${recordId}`)).json()) as {
            properties: { Location?: { name?: string } };
          };
          return detail.properties.Location?.name ?? "";
        })
        .toBe("Inline place");
    } finally {
      const detail = await page.request.get(`/api/records/${recordId}`);
      if (detail.ok()) {
        const body = (await detail.json()) as { properties?: { Attachments?: Array<{ fileId?: string } | null> } };
        for (const file of body.properties?.Attachments ?? []) {
          if (file?.fileId) {
            await page.request.delete(`/api/files/${file.fileId}`, {
              headers: { "x-csrf-token": session.csrfToken },
            });
          }
        }
      }
      await page.request.delete(`/api/pages/${inlinePageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      await page.request.delete(`/api/databases/${databaseId}`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
