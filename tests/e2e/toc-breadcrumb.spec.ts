import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - table of contents and breadcrumb blocks", () => {
  test("builds a live table of contents, navigates headings and shows accessible breadcrumbs", async ({
    page,
    context,
  }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const stamp = Date.now();
    const parentTitle = `TOC Parent ${stamp}`;
    const childTitle = `TOC Child ${stamp}`;
    const parent = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: parentTitle },
      session.csrfToken,
    );
    const parentId = parent.page.id;
    const child = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: childTitle, parentType: "page", parentId },
      session.csrfToken,
    );
    const pageId = child.page.id;
    const createBlock = async (payload: Record<string, unknown>) =>
      (
        await apiPost<{ block: { id: string } }>(
          page.request,
          `/api/pages/${pageId}/blocks`,
          payload,
          session.csrfToken,
        )
      ).block.id;
    const breadcrumbId = await createBlock({ type: "breadcrumb" });
    const tocId = await createBlock({ type: "table_of_contents" });
    const heading1Id = await createBlock({ type: "heading_1", richText: [{ text: "Overview" }] });
    await createBlock({ type: "paragraph", richText: [{ text: "Intro paragraph" }] });
    const heading2Id = await createBlock({ type: "heading_2", richText: [{ text: "Details" }] });
    const heading3Id = await createBlock({ type: "heading_3", richText: [{ text: "Deep Dive" }] });
    const heading4Id = await createBlock({ type: "heading_4", richText: [{ text: "Appendix" }] });
    expect(breadcrumbId && tocId && heading1Id && heading2Id && heading3Id && heading4Id).toBeTruthy();
    try {
      await page.goto(`/app/page/${pageId}`);
      const toc = page.locator(".block-toc");
      await expect(toc).toBeVisible();
      await expect(toc.getByRole("heading", { name: "Table of contents" })).toHaveCount(0);
      const links = toc.locator(".block-toc-list a");
      await expect(links).toHaveText(["Overview", "Details", "Deep Dive", "Appendix"]);
      await expect(toc.locator(".block-toc-item").nth(0)).toHaveClass(/block-toc-level-1/);
      await expect(toc.locator(".block-toc-item").nth(1)).toHaveClass(/block-toc-level-2/);
      await expect(toc.locator(".block-toc-item").nth(2)).toHaveClass(/block-toc-level-3/);
      await expect(toc.locator(".block-toc-item").nth(3)).toHaveClass(/block-toc-level-4/);

      const breadcrumb = page.locator(".block-breadcrumb");
      await expect(breadcrumb).toBeVisible();
      await expect(breadcrumb.getByRole("link", { name: parentTitle })).toHaveAttribute(
        "href",
        `/app/page/${parentId}`,
      );
      await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(childTitle);
      await expect(breadcrumb.getByRole("link", { name: "Workspace" })).toHaveAttribute("href", "/app");
      await expect(page.locator(`[id="heading-${heading3Id}"]`)).toHaveText("Deep Dive");

      await toc.getByRole("link", { name: "Deep Dive" }).click();
      await expect
        .poll(() => page.evaluate((anchorId) => document.activeElement?.id === anchorId, `heading-${heading3Id}`))
        .toBe(true);
      await expect(page.locator(`[id="heading-${heading3Id}"]`)).toBeInViewport();

      const firstHeading = page.locator(`[id="heading-${heading1Id}"]`);
      await firstHeading.click();
      await firstHeading.fill("Overview Updated");
      await page.getByLabel("Page title").click();
      await expect(toc.getByRole("link", { name: "Overview Updated" })).toBeVisible();
      await expect(toc.getByRole("link", { name: "Overview", exact: true })).toHaveCount(0);

      const childAccess = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "view" },
      });
      expect(childAccess.ok(), await childAccess.text()).toBeTruthy();
      const childSlug = ((await childAccess.json()) as { generalAccess: { slug: string } }).generalAccess.slug;
      const publicPage = await context.newPage();
      await publicPage.goto(`/p/${childSlug}`);
      await expect(publicPage.locator(".block-toc")).toBeVisible();
      await expect(publicPage.locator(".block-toc-list a")).toHaveText([
        "Overview Updated",
        "Details",
        "Deep Dive",
        "Appendix",
      ]);
      const hiddenParent = publicPage.locator(".block-breadcrumb");
      await expect(hiddenParent).toBeVisible();
      await expect(hiddenParent).not.toContainText(parentTitle);
      await expect(hiddenParent.getByRole("link", { name: parentTitle })).toHaveCount(0);
      await expect(hiddenParent.locator('[aria-current="page"]')).toHaveText(childTitle);
      await publicPage.locator(".block-toc").getByRole("link", { name: "Deep Dive" }).click();
      await expect
        .poll(() => publicPage.evaluate((anchorId) => document.activeElement?.id === anchorId, `heading-${heading3Id}`))
        .toBe(true);
      await publicPage.locator(`[id="heading-${heading3Id}"]`).waitFor({ state: "visible" });

      const parentAccess = await page.request.put(`/api/pages/${parentId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "view" },
      });
      expect(parentAccess.ok(), await parentAccess.text()).toBeTruthy();
      const parentSlug = ((await parentAccess.json()) as { generalAccess: { slug: string } }).generalAccess.slug;
      await publicPage.reload();
      const publicBreadcrumb = publicPage.locator(".block-breadcrumb");
      await expect(publicBreadcrumb.getByRole("link", { name: parentTitle })).toHaveAttribute(
        "href",
        `/p/${parentSlug}`,
      );
      await publicPage.close();
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      await page.request.delete(`/api/pages/${parentId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
