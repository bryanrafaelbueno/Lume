import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - cover position", () => {
  test("repositions the page cover with presets and slider, persists and renders publicly", async ({
    page,
    context,
  }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Cover Position E2E", text: "Covered page" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      const cover = "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=1200&q=80";
      const patched = await page.request.patch(`/api/pages/${pageId}`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { cover },
      });
      expect(patched.ok(), await patched.text()).toBeTruthy();
      await page.goto(`/app/page/${pageId}`);
      const coverBanner = page.locator(".editor-cover");
      await expect(coverBanner).toBeVisible();
      await expect
        .poll(() => coverBanner.evaluate((element) => getComputedStyle(element).backgroundPosition))
        .toBe("50% 50%");

      await page.locator(".editor-cover-wrap").hover();
      await page.getByRole("button", { name: "Reposition" }).click();
      const dialog = page.getByRole("dialog", { name: "Reposition cover" });
      await expect(dialog).toBeVisible();
      const preview = dialog.getByRole("img", { name: "Cover position preview" });
      await expect(preview).toHaveCSS("background-position", "50% 50%");
      await expect(dialog.getByRole("button", { name: "Center", exact: true })).toHaveAttribute("aria-pressed", "true");

      await dialog.getByRole("button", { name: "Bottom", exact: true }).click();
      await expect(preview).toHaveCSS("background-position", "50% 100%");
      const slider = dialog.getByLabel("Vertical position");
      await expect(slider).toHaveValue("100");
      await slider.focus();
      await page.keyboard.press("Home");
      await expect(preview).toHaveCSS("background-position", "50% 0%");
      await expect(dialog.getByText("0%", { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "Bottom", exact: true }).click();
      await expect(preview).toHaveCSS("background-position", "50% 100%");
      await dialog.getByRole("button", { name: "Save position" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText("Cover position updated.")).toBeVisible();
      await expect
        .poll(() => coverBanner.evaluate((element) => getComputedStyle(element).backgroundPosition))
        .toBe("50% 100%");
      await page.reload();
      await expect
        .poll(() => page.locator(".editor-cover").evaluate((element) => getComputedStyle(element).backgroundPosition))
        .toBe("50% 100%");
      const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
        page: { layout: { coverPosition?: number } };
      };
      expect(detail.page.layout.coverPosition).toBe(1);

      await page.getByRole("button", { name: /Page visibility/ }).click();
      await page.getByRole("menuitemradio", { name: /Public/ }).click();
      await expect(page.locator(".visibility-link")).toBeVisible();
      const publicPath = (await page.locator(".visibility-link a", { hasText: "Open" }).getAttribute("href"))!;
      const publicPage = await context.newPage();
      await publicPage.goto(publicPath);
      await expect(publicPage.locator(".editor-cover")).toBeVisible();
      await expect
        .poll(() =>
          publicPage.locator(".editor-cover").evaluate((element) => getComputedStyle(element).backgroundPosition),
        )
        .toBe("50% 100%");
      await publicPage.close();
    } finally {
      await page.request.patch(`/api/pages/${pageId}`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "private" },
      });
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
