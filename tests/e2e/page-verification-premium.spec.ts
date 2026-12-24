import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - page verification outside wikis", () => {
  test("verifies a standalone page with expiration, shows the badge in page and search and unverifies", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const owner = await registerViaApi(page.request, uniqueEmail("page-verify-e2e"), "Page Verify E2E");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Page Verification E2E ${Date.now()}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const pageTitle = `Verified Runbook ${Date.now()}`;
    const createdPage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: pageTitle, text: "Trusted runbook content." },
      owner.csrfToken,
    );
    const pageId = createdPage.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue(pageTitle);
      await page.getByRole("button", { name: "Verify page", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: `Verification - ${pageTitle}` });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Verified", exact: true }).click();
      await dialog.getByRole("combobox", { name: "Verification expiration" }).click();
      await page
        .getByRole("listbox", { name: "Verification expiration" })
        .getByRole("option", { name: "90 days", exact: true })
        .click();
      await expect(dialog.getByRole("combobox", { name: "Verification expiration" })).toContainText("90 days");
      await dialog.getByRole("button", { name: "Save verification", exact: true }).click();
      await expect(page.getByText("Page verified.").first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Verified page", exact: true })).toBeVisible();

      await page.reload();
      const verifiedPill = page.getByRole("button", { name: "Verified page", exact: true });
      await expect(verifiedPill).toBeVisible();
      await expect(verifiedPill).toContainText("Verified");
      await expect(verifiedPill).toContainText("until");
      await verifiedPill.click();
      const reopened = page.getByRole("dialog", { name: `Verification - ${pageTitle}` });
      await expect(reopened).toBeVisible();
      await expect(reopened.getByText("Page Verify E2E", { exact: true })).toBeVisible();
      await reopened.getByRole("button", { name: "Cancel", exact: true }).click();

      await page.goto("/app/search");
      const searchInput = page.locator("#search-input");
      await searchInput.fill(pageTitle);
      const results = page.locator("section", {
        has: page.getByRole("heading", { name: "Results", exact: true }),
      });
      await expect(results.getByRole("link", { name: new RegExp(pageTitle) })).toBeVisible();
      await expect(results.getByText("Verified", { exact: true })).toBeVisible();

      await page.goto(`/app/page/${pageId}`);
      await page.getByRole("button", { name: "Verified page", exact: true }).click();
      const editDialog = page.getByRole("dialog", { name: `Verification - ${pageTitle}` });
      await editDialog.getByRole("button", { name: "Unverified", exact: true }).click();
      await editDialog.getByRole("button", { name: "Save verification", exact: true }).click();
      await expect(page.getByText("Verification removed.").first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Verify page", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Verified page", exact: true })).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole("button", { name: "Verify page", exact: true })).toBeVisible();

      await page.goto("/app/search");
      await page.locator("#search-input").fill(pageTitle);
      const resultsAfter = page.locator("section", {
        has: page.getByRole("heading", { name: "Results", exact: true }),
      });
      await expect(resultsAfter.getByRole("link", { name: new RegExp(pageTitle) })).toBeVisible();
      await expect(resultsAfter.getByText("Verified", { exact: true })).toHaveCount(0);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
    }
  });
});
