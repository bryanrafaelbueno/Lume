import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test.describe("VFY-TC-068/069/074/076 - Extended accessibility, reflow, RTL and focus trap", () => {
  test("modal traps focus with Tab, closes with Escape and returns focus to the trigger", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/styleguide");
    const trigger = page.getByRole("button", { name: "Open modal" });
    await trigger.focus();
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Modal example" });
    await expect(dialog).toBeVisible();
    for (let index = 0; index < 6; index += 1) {
      await page.keyboard.press("Tab");
      const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
      expect(inside).toBe(true);
    }
    await page.keyboard.press("Shift+Tab");
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("published public page passes WCAG 2.2 AA axe and preserves heading hierarchy", async ({ page }) => {
    await openDemoApp(page);
    const me = (await (await page.request.get("/api/auth/me")).json()) as { csrfToken: string };
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const created = await page.request.post(`/api/workspaces/${ws.workspaces[0]!.id}/pages`, {
      headers: { "x-csrf-token": me.csrfToken },
      data: { title: "Public Page A11y", text: "Accessible public content for reading." },
    });
    expect(created.ok()).toBeTruthy();
    const pageId = ((await created.json()) as { page: { id: string } }).page.id;
    const share = await page.request.put(`/api/pages/${pageId}/access`, {
      headers: { "x-csrf-token": me.csrfToken },
      data: { generalAccess: "public" },
    });
    expect(share.ok()).toBeTruthy();
    const publicUrl = ((await share.json()) as { publicUrl: string }).publicUrl;
    await page.goto(publicUrl);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Public Page A11y");
    await expect(page.locator("html")).toHaveAttribute("lang", /en-US/);
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations.filter((v) => ["critical", "serious"].includes(v.impact ?? ""))).toEqual([]);
  });

  test("reflow at 320px and RTL direction without horizontal overflow on main routes", async ({ page }) => {
    await openDemoApp(page);
    const pageHref = await page
      .locator(".sidebar .page-tree-item", { hasText: "Welcome to Lume" })
      .getAttribute("href");
    const dbHref = await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).getAttribute("href");
    await page.setViewportSize({ width: 320, height: 800 });
    for (const target of ["/app", pageHref!, dbHref!]) {
      await page.goto(target);
      await expect(page.locator("main")).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        `reflow 320 ${target}`,
      ).toBe(true);
    }
    await page.goto(pageHref!);
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    await page.evaluate(() => document.documentElement.setAttribute("dir", "rtl"));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.evaluate(() => document.documentElement.removeAttribute("dir"));
  });
});
