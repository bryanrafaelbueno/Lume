import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, openDemoApp } from "./helpers";

interface DatabaseBundleResponse {
  database: {
    database: { id: string };
    dataSources: Array<{ id: string; properties: Array<{ id: string; name: string; type: string }> }>;
    views: Array<{ id: string; type: string }>;
  };
}

async function recordTrust(
  page: import("@playwright/test").Page,
  recordId: string,
): Promise<Record<string, unknown> | null> {
  const response = await page.request.get(`/api/records/${recordId}`);
  const body = (await response.json()) as {
    record?: { properties?: Record<string, unknown> };
    properties?: Record<string, unknown>;
  };
  return (body.record?.properties ?? body.properties ?? {}).Trust as Record<string, unknown> | null;
}

test.describe("Notion parity - verification property", () => {
  test("creates, edits and persists verification badges in table, peek and inline database", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    let pageId = "";
    let inlinePageId = "";
    let databaseId = "";
    try {
      const createdPage = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Verification E2E" },
        session.csrfToken,
      );
      pageId = createdPage.page.id;
      const created = await apiPost<DatabaseBundleResponse>(
        page.request,
        `/api/workspaces/${workspaceId}/databases`,
        {
          name: "Trust Lab",
          parentPageId: pageId,
          properties: [{ name: "Name", type: "title" }],
        },
        session.csrfToken,
      );
      const bundle = created.database;
      databaseId = bundle.database.id;
      const sourceId = bundle.dataSources[0]!.id;
      const tableView = bundle.views.find((view) => view.type === "table") ?? bundle.views[0]!;

      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();
      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "Properties", exact: true }).click();
      const properties = page.getByRole("dialog", { name: /Properties - / });
      await expect(properties).toBeVisible();
      await properties.getByLabel("New property name").fill("Trust");
      await chooseSelectMenu(page, properties, "Property type", "Verification");
      await properties.getByRole("button", { name: "Add property" }).click();
      await expect(properties.getByLabel("Rename Trust")).toBeVisible();
      await expect(properties).toContainText("Verification");
      await properties.getByRole("button", { name: "Close", exact: true }).click();
      await expect(properties).toBeHidden();

      const record = await apiPost<{ record: { id: string } }>(
        page.request,
        `/api/data-sources/${sourceId}/records`,
        { properties: { Name: "Alpha" } },
        session.csrfToken,
      );
      const recordId = record.record.id;
      await page.reload();
      const row = page.locator(".db-table tbody tr", { hasText: "Alpha" });
      const pill = page.getByRole("button", { name: "Trust of Alpha", exact: true });
      await expect(pill).toBeVisible();
      await expect(pill).toContainText("Unverified");
      await expect(pill.locator("svg")).toBeVisible();

      await pill.click();
      const modal = page.getByRole("dialog", { name: "Verification - Trust" });
      await expect(modal).toBeVisible();
      await expect(modal.getByRole("button", { name: "Unverified", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await modal.getByRole("button", { name: "Verified", exact: true }).click();
      await modal.getByRole("button", { name: /Expiration date/ }).click();
      const calendar = page.getByRole("dialog", { name: "Expiration date calendar" });
      await expect(calendar).toBeVisible();
      await calendar.getByRole("button", { name: "Today", exact: true }).click();
      await expect(calendar).toBeHidden();
      await modal.getByRole("button", { name: "Save verification" }).click();
      await expect(modal).toBeHidden();
      await expect.poll(async () => (await recordTrust(page, recordId))?.state).toBe("verified");
      const savedTrust = await recordTrust(page, recordId);
      expect(String(savedTrust?.date ?? "")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      await expect(pill).toContainText("Verified");
      await expect(pill).toContainText("until");
      await page.reload();
      await expect(page.getByRole("button", { name: "Trust of Alpha", exact: true })).toContainText("Verified");

      const invalid = await page.request.patch(`/api/records/${recordId}`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { properties: { Trust: { state: "maybe" } } },
      });
      expect(invalid.status()).toBe(400);

      await page
        .locator(".db-table tbody tr", { has: page.getByRole("button", { name: "Trust of Alpha", exact: true }) })
        .getByRole("button", { name: "Open", exact: true })
        .click();
      const peek = page.locator(".record-peek");
      await expect(peek).toBeVisible();
      await peek.getByRole("button", { name: "Trust", exact: true }).click();
      const peekModal = page.getByRole("dialog", { name: "Verification - Trust" });
      await expect(peekModal).toBeVisible();
      await peekModal.getByRole("button", { name: "Unverified", exact: true }).click();
      await peekModal.getByRole("button", { name: "Save verification" }).click();
      await expect(peekModal).toBeHidden();
      await expect.poll(async () => (await recordTrust(page, recordId))?.state).toBe("unverified");
      await expect(peek.locator(".verification-pill")).toContainText("Unverified");
      await peek.getByRole("button", { name: "Close panel" }).click();

      const inlinePage = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Verification Inline E2E" },
        session.csrfToken,
      );
      inlinePageId = inlinePage.page.id;
      await apiPost(
        page.request,
        `/api/pages/${inlinePageId}/blocks`,
        {
          type: "child_database",
          content: {
            databaseId,
            dataSourceId: sourceId,
            viewId: tableView.id,
            title: "Trust Lab",
          },
        },
        session.csrfToken,
      );
      await page.goto(`/app/page/${inlinePageId}`);
      await expect(page.locator(".inline-database-table")).toBeVisible();
      const inlinePill = page.locator(".inline-database-table .verification-pill").first();
      await expect(inlinePill).toContainText("Unverified");
      await inlinePill.click();
      const inlineModal = page.getByRole("dialog", { name: "Verification - Trust" });
      await inlineModal.getByRole("button", { name: "Verified", exact: true }).click();
      await inlineModal.getByRole("button", { name: "Save verification" }).click();
      await expect(inlineModal).toBeHidden();
      await expect.poll(async () => (await recordTrust(page, recordId))?.state).toBe("verified");
      await expect(inlinePill).toContainText("Verified");
    } finally {
      if (databaseId) {
        await page.request.delete(`/api/databases/${databaseId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      for (const id of [inlinePageId, pageId]) {
        if (!id) continue;
        await page.request.delete(`/api/pages/${id}/permanent`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });
});
