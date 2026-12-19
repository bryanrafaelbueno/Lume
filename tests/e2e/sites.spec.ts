import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - public pages and sites", () => {
  test("publishes a page as a site, edits the address, unpublishes, republishes and removes it", async ({ page }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const workspaces = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = workspaces.workspaces[0]!.id;
    const stamp = Date.now();
    const pageTitle = `Site Page ${stamp}`;
    const slug = `launch-${stamp}`;
    const updatedSlug = `launch-updated-${stamp}`;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: pageTitle, text: `Site body for ${pageTitle}.` },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto("/app/settings?tab=public-pages");
      await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Public pages", exact: true })).toBeVisible();
      const sitesSection = page.getByRole("region", { name: "Sites" });
      await expect(sitesSection).toContainText("No sites yet");
      await sitesSection.getByRole("button", { name: "Publish a page as site" }).first().click();
      const createDialog = page.getByRole("dialog", { name: "Publish a page as site" });
      await expect(createDialog).toBeVisible();
      await createDialog.getByLabel("Search pages").fill(pageTitle);
      await createDialog.getByRole("button", { name: pageTitle, exact: true }).click();
      await expect(createDialog.getByLabel("Site address")).toHaveValue(/site-page-/);
      await createDialog.getByLabel("Site address").fill(slug);
      await expect(createDialog.getByRole("button", { name: "Publish site" })).toBeEnabled();
      await createDialog.getByRole("button", { name: "Publish site" }).click();
      await expect(page.getByText("Site published. The page is now public.")).toBeVisible();
      const siteRow = page.getByRole("article", { name: `Site ${slug}` });
      await expect(siteRow).toBeVisible();
      await expect(siteRow).toContainText(pageTitle);
      await expect(siteRow).toContainText(`/p/${slug}`);
      await expect(siteRow).toContainText("Published");
      await expect(siteRow.getByRole("link", { name: "Open site" })).toHaveAttribute("href", `/p/${slug}`);
      const publicPagesSection = page.getByRole("region", { name: "Public page links" });
      await expect(publicPagesSection).toContainText(pageTitle);
      await expect(publicPagesSection.getByRole("button", { name: `Copy public link for ${pageTitle}` })).toBeVisible();

      await page.goto(`/p/${slug}`);
      await expect(page.getByRole("heading", { name: pageTitle, exact: true })).toBeVisible();
      await expect(page.getByText(`Site body for ${pageTitle}.`)).toBeVisible();
      await expect(page.getByText("Published with Lume")).toBeVisible();

      await page.goto("/app/settings?tab=public-pages");
      await expect(page.getByRole("heading", { name: "Public pages", exact: true })).toBeVisible();
      await siteRow.getByRole("button", { name: "Edit address" }).click();
      const editDialog = page.getByRole("dialog", { name: "Edit site" });
      await expect(editDialog).toBeVisible();
      await expect(editDialog.getByLabel("Site address")).toHaveValue(slug);
      await editDialog.getByLabel("Site address").fill(updatedSlug);
      await editDialog.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Site updated.")).toBeVisible();
      const updatedRow = page.getByRole("article", { name: `Site ${updatedSlug}` });
      await expect(updatedRow).toBeVisible();
      await expect(updatedRow).toContainText(`/p/${updatedSlug}`);
      expect((await page.request.get(`/api/public/pages/${updatedSlug}`)).ok()).toBe(true);
      expect((await page.request.get(`/api/public/pages/${slug}`)).status()).toBe(404);

      await updatedRow.getByRole("button", { name: "Unpublish" }).click();
      await expect(page.getByText("Site unpublished.")).toBeVisible();
      await expect(updatedRow).toContainText("Draft");
      await expect(updatedRow.getByRole("link", { name: "Open site" })).toHaveCount(0);
      expect((await page.request.get(`/api/public/pages/${updatedSlug}`)).status()).toBe(404);
      await updatedRow.getByRole("button", { name: "Publish", exact: true }).click();
      await expect(page.getByText("Site published.")).toBeVisible();
      await expect(updatedRow).toContainText("Published");
      expect((await page.request.get(`/api/public/pages/${updatedSlug}`)).ok()).toBe(true);

      await updatedRow.getByRole("button", { name: "Remove" }).click();
      const removeDialog = page.getByRole("dialog", { name: "Remove site" });
      await expect(removeDialog).toBeVisible();
      await removeDialog.getByRole("button", { name: "Remove site" }).click();
      await expect(page.getByText("Site removed.")).toBeVisible();
      await expect(page.getByRole("article", { name: `Site ${updatedSlug}` })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "No sites yet" })).toBeVisible();
      expect((await page.request.get(`/api/public/pages/${updatedSlug}`)).status()).toBe(404);
      const pagesResponse = (await (await page.request.get(`/api/workspaces/${workspaceId}/pages`)).json()) as {
        pages: Array<{ id: string; publicSlug?: string | null }>;
      };
      const publicSlug = pagesResponse.pages.find((item) => item.id === pageId)?.publicSlug;
      expect(publicSlug).toBeTruthy();
      expect((await page.request.get(`/api/public/pages/${publicSlug}`)).ok()).toBe(true);
    } finally {
      const sitesResponse = await page.request.get(`/api/workspaces/${workspaceId}/sites`).catch(() => null);
      if (sitesResponse?.ok()) {
        const sites = (await sitesResponse.json()) as { sites: Array<{ id: string; pageId: string }> };
        for (const site of sites.sites.filter((item) => item.pageId === pageId)) {
          await page.request
            .delete(`/api/sites/${site.id}`, { headers: { "x-csrf-token": session.csrfToken } })
            .catch(() => undefined);
        }
      }
      await page.request
        .delete(`/api/pages/${pageId}/permanent`, { headers: { "x-csrf-token": session.csrfToken } })
        .catch(() => undefined);
    }
  });
});
