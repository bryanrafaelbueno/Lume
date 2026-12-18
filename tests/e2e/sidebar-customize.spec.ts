import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

const DEFAULT_PREFERENCES = {
  appOrder: ["inbox", "calendar", "ai", "mail"],
  hiddenApps: [],
  shortcuts: [],
  sectionOrder: ["private", "productivity", "administration"],
  hiddenSections: [],
  hiddenLinks: [],
  customSections: [],
};

test.describe("Notion parity - customizing the sidebar", () => {
  test("reorders/hides apps and links, adds shortcuts and custom sections, persists and resets", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    try {
      await page.getByRole("button", { name: "Customize sidebar", exact: true }).click();
      await expect(page.getByText("Customize sidebar", { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Done", exact: true })).toBeVisible();

      const calendarSwitch = page.getByRole("switch", { name: "Show Calendar in sidebar" });
      await expect(calendarSwitch).toHaveAttribute("aria-checked", "true");
      await calendarSwitch.click();
      await expect(calendarSwitch).toHaveAttribute("aria-checked", "false");
      await page.getByRole("button", { name: "Move Lume AI up" }).click();
      await page.getByRole("button", { name: "Move Lume AI up" }).click();
      const templatesSwitch = page.getByRole("switch", { name: "Show Templates in sidebar" });
      await templatesSwitch.click();
      await expect(templatesSwitch).toHaveAttribute("aria-checked", "false");

      // Add a page shortcut.
      await page.getByRole("button", { name: "Add shortcut" }).click();
      let picker = page.getByRole("dialog", { name: "Add sidebar shortcut" });
      await expect(picker).toBeVisible();
      await picker.getByLabel("Search pages").fill("Projects");
      await picker
        .getByRole("button", { name: /Projects/ })
        .first()
        .click();
      await expect(picker).toBeHidden();
      await expect(page.getByRole("button", { name: "Remove shortcut Projects" })).toBeVisible();

      // Add a custom section with a page, then rename it.
      await page.getByRole("button", { name: "Add section" }).click();
      const sectionPrompt = page.getByRole("dialog", { name: "Add sidebar section" });
      await sectionPrompt.getByLabel("Section name").fill("Study");
      await sectionPrompt.getByRole("button", { name: "Add section", exact: true }).click();
      await expect(page.getByText("Sidebar section added.")).toBeVisible();
      await page.getByRole("button", { name: "Add pages", exact: true }).click();
      picker = page.getByRole("dialog", { name: "Add pages to Study" });
      await expect(picker).toBeVisible();
      await picker.getByLabel("Search pages").fill("Team notes");
      await picker
        .getByRole("button", { name: /Team notes/ })
        .first()
        .click();
      await expect(picker).toBeHidden();
      await page.getByRole("button", { name: "Rename section Study" }).click();
      const renamePrompt = page.getByRole("dialog", { name: "Rename sidebar section" });
      await renamePrompt.getByLabel("Section name").fill("Focus");
      await renamePrompt.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByRole("button", { name: "Delete section Focus" })).toBeVisible();
      await page.getByRole("button", { name: "Move section Focus up" }).click();

      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/sidebar`);
          const body = (await response.json()) as {
            preferences: {
              appOrder: string[];
              hiddenApps: string[];
              hiddenLinks: string[];
              shortcuts: Array<{ pageId: string }>;
              customSections: Array<{ name: string; pageIds: string[] }>;
              sectionOrder: string[];
            };
          };
          return {
            appOrder: body.preferences.appOrder,
            hiddenApps: body.preferences.hiddenApps,
            hiddenLinks: body.preferences.hiddenLinks,
            shortcutCount: body.preferences.shortcuts.length,
            sectionNames: body.preferences.customSections.map((section) => section.name),
            pageCount: body.preferences.customSections[0]?.pageIds.length ?? 0,
            focusBeforeAdministration:
              body.preferences.sectionOrder.indexOf(
                body.preferences.customSections[0]?.id ?? body.preferences.sectionOrder[0]!,
              ) < body.preferences.sectionOrder.indexOf("administration"),
          };
        })
        .toEqual({
          appOrder: ["ai", "inbox", "calendar", "mail"],
          hiddenApps: ["calendar"],
          hiddenLinks: ["templates"],
          shortcutCount: 1,
          sectionNames: ["Focus"],
          pageCount: 1,
          focusBeforeAdministration: true,
        });

      await page.getByRole("button", { name: "Done", exact: true }).click();
      await expect(page.getByText("Sidebar updated.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Customize sidebar", exact: true })).toBeVisible();
      const nav = page.locator(".sidebar-nav");
      await expect(nav.getByRole("link", { name: "Calendar", exact: true })).toHaveCount(0);
      await expect(nav.getByRole("link", { name: "Templates", exact: true })).toHaveCount(0);
      await expect(nav.locator(".sidebar-shortcut", { hasText: "Projects" })).toBeVisible();
      await expect(nav.locator(".sidebar-section", { hasText: "Focus" })).toBeVisible();
      await expect(nav.locator(".sidebar-link", { hasText: "Team notes" })).toBeVisible();
      const linkTexts = await nav.locator(".sidebar-link").allTextContents();
      const aiIndex = linkTexts.findIndex((text) => text.includes("Lume AI"));
      const inboxIndex = linkTexts.findIndex((text) => text.includes("Inbox"));
      expect(aiIndex).toBeGreaterThanOrEqual(0);
      expect(inboxIndex).toBeGreaterThanOrEqual(0);
      expect(aiIndex).toBeLessThan(inboxIndex);

      await page.reload();
      const reloadedNav = page.locator(".sidebar-nav");
      await expect(reloadedNav.getByRole("link", { name: "Calendar", exact: true })).toHaveCount(0);
      await expect(reloadedNav.getByRole("link", { name: "Templates", exact: true })).toHaveCount(0);
      await expect(reloadedNav.locator(".sidebar-shortcut", { hasText: "Projects" })).toBeVisible();
      await expect(reloadedNav.locator(".sidebar-section", { hasText: "Focus" })).toBeVisible();
      await expect(reloadedNav.locator(".sidebar-link", { hasText: "Team notes" })).toBeVisible();

      // Reset to defaults through the customizer.
      await page.getByRole("button", { name: "Customize sidebar", exact: true }).click();
      await page.getByRole("button", { name: "Reset", exact: true }).click();
      const resetDialog = page.getByRole("dialog", { name: "Reset sidebar" });
      await resetDialog.getByRole("button", { name: "Reset", exact: true }).click();
      await expect(page.getByText("Sidebar reset to defaults.")).toBeVisible();
      await page.getByRole("button", { name: "Done", exact: true }).click();
      await expect(page.locator(".sidebar-nav").getByRole("link", { name: "Calendar", exact: true })).toBeVisible();
      await expect(page.locator(".sidebar-nav").getByRole("link", { name: "Templates", exact: true })).toBeVisible();
      await expect(page.locator(".sidebar-nav").locator(".sidebar-shortcut")).toHaveCount(0);
      await expect(page.locator(".sidebar-nav .sidebar-section", { hasText: "Focus" })).toHaveCount(0);
    } finally {
      await page.request.put(`/api/workspaces/${workspaceId}/sidebar`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: DEFAULT_PREFERENCES,
      });
    }
  });
});
