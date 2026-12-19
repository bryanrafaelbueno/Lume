import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - wiki mode", () => {
  test("turns a page into a wiki, manages pages with owner and verification, filters owned pages and undoes losslessly", async ({
    page,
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
      { title: "Wiki E2E Home", text: "Welcome to wiki E2E." },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const existingChild = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Existing Wiki Guide", parentType: "page", parentId: pageId },
      session.csrfToken,
    );
    const existingChildId = existingChild.page.id;
    let newPageId = "";
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Wiki E2E Home");
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Turn into wiki" }).click();
      await expect(page.getByText("Page turned into a wiki. 1 subpage(s) added.")).toBeVisible();
      await expect(page.locator(".wiki-badge")).toContainText("Wiki");
      const wikiTabs = page.getByRole("tablist", { name: "Wiki views" });
      await expect(wikiTabs).toBeVisible();
      await expect(wikiTabs.getByRole("tab", { name: "Home" })).toHaveAttribute("aria-selected", "true");
      await expect(page.locator(".block-editable").first()).toContainText("Welcome to wiki E2E.");

      await wikiTabs.getByRole("tab", { name: "All pages" }).click();
      await expect(wikiTabs.getByRole("tab", { name: "All pages" })).toHaveAttribute("aria-selected", "true");
      const allPages = page.getByRole("region", { name: "All pages" });
      await expect(allPages).toBeVisible();
      await expect(allPages.getByRole("link", { name: "Existing Wiki Guide" })).toBeVisible();
      await expect(allPages.getByRole("button", { name: "Edit Owner for Existing Wiki Guide" })).toBeVisible();
      await expect(allPages.getByRole("button", { name: "Verification for Existing Wiki Guide" })).toBeVisible();
      await expect(allPages.getByRole("button", { name: "Verification for Existing Wiki Guide" })).toHaveText(
        /Unverified/,
      );

      await wikiTabs.getByRole("tab", { name: "Pages I own" }).click();
      const ownedPages = page.getByRole("region", { name: "Pages I own" });
      await expect(ownedPages.getByRole("link", { name: "Existing Wiki Guide" })).toBeVisible();
      await ownedPages.getByRole("button", { name: "New wiki page" }).click();
      await page.waitForURL((url) => url.pathname.startsWith("/app/page/") && !url.pathname.endsWith(pageId));
      newPageId = page.url().split("/app/page/")[1]!.split(/[?#]/)[0]!;
      const titleInput = page.getByLabel("Page title");
      await expect(titleInput).toHaveValue("Untitled");
      await titleInput.fill("Policy Home");
      await titleInput.press("Tab");
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/pages/${newPageId}`);
          const body = (await response.json()) as { page?: { title?: string } };
          return body.page?.title ?? "";
        })
        .toBe("Policy Home");

      await page.goto(`/app/page/${pageId}`);
      const tabsAgain = page.getByRole("tablist", { name: "Wiki views" });
      await tabsAgain.getByRole("tab", { name: "All pages" }).click();
      const allPagesAgain = page.getByRole("region", { name: "All pages" });
      await expect(allPagesAgain.getByRole("link", { name: "Policy Home" })).toBeVisible();
      await expect(allPagesAgain.getByRole("link", { name: "Existing Wiki Guide" })).toBeVisible();

      await allPagesAgain.getByRole("button", { name: "Verification for Policy Home" }).click();
      const verificationDialog = page.getByRole("dialog", { name: "Verification - Verification" });
      await expect(verificationDialog).toBeVisible();
      await verificationDialog.getByRole("button", { name: "Verified", exact: true }).click();
      await verificationDialog.getByRole("button", { name: "Save verification" }).click();
      await expect(verificationDialog).toBeHidden();
      await expect(allPagesAgain.getByRole("button", { name: "Verification for Policy Home" })).toContainText(
        "Verified",
      );

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Undo wiki" }).click();
      const undoDialog = page.getByRole("dialog", { name: "Undo wiki" });
      await expect(undoDialog).toBeVisible();
      await undoDialog.getByRole("button", { name: "Undo wiki" }).click();
      await expect(page.getByText("Wiki removed. Pages were kept.")).toBeVisible();
      await expect(page.getByRole("tablist", { name: "Wiki views" })).toHaveCount(0);
      await expect(page.locator(".wiki-badge")).toHaveCount(0);
      await expect(page.locator(".block-editable").first()).toContainText("Welcome to wiki E2E.");

      await page.goto(`/app/page/${newPageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Policy Home");
    } finally {
      const detail = await page.request.get(`/api/pages/${pageId}`);
      if (detail.ok()) {
        const body = (await detail.json()) as { page?: { layout?: { wiki?: unknown } } };
        if (body.page?.layout?.wiki) {
          await page.request
            .delete(`/api/pages/${pageId}/wiki`, { headers: { "x-csrf-token": session.csrfToken } })
            .catch(() => undefined);
        }
      }
      for (const id of [newPageId, existingChildId, pageId]) {
        if (!id) continue;
        await page.request
          .delete(`/api/pages/${id}/permanent`, { headers: { "x-csrf-token": session.csrfToken } })
          .catch(() => undefined);
      }
    }
  });
});
