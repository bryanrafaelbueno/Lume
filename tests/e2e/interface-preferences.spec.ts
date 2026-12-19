import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - interface preferences", () => {
  test("theme, Enter behavior, date format and automatic timezone apply and persist", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("interface-prefs"), "Interface Prefs");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Interface Prefs ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Interface Preferences Page", text: "Plan for " },
      user.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto("/app/settings?tab=profile");
      await expect(page.getByRole("heading", { name: "Preferences", exact: true })).toBeVisible();
      await page.emulateMedia({ colorScheme: "light" });
      await chooseSelectMenu(page, page, "Theme", "High contrast");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.locator("html")).toHaveAttribute("data-contrast", "high");
      await expect.poll(() => page.evaluate(() => window.localStorage.getItem("lume_theme"))).toBe("high");

      await chooseSelectMenu(page, page, "Theme", "Use system setting");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await expect(page.locator("html")).not.toHaveAttribute("data-contrast", "high");
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.locator("html")).not.toHaveAttribute("data-contrast", "high");
      await page.emulateMedia({ colorScheme: "light" });
      await chooseSelectMenu(page, page, "Theme", "Light");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

      const autoTimezone = page.getByLabel("Detect timezone automatically");
      await expect(autoTimezone).not.toBeChecked();
      await autoTimezone.check();
      await expect(page.locator("#profile-tz")).toHaveValue("America/Sao_Paulo");
      await expect(page.locator("#profile-tz")).toBeDisabled();

      const enterPreference = page.getByLabel("Press Enter to add a new line");
      await expect(enterPreference).not.toBeChecked();
      await enterPreference.check();
      await chooseSelectMenu(page, page, "Date format", "Day month, year (25 Dec 2026)");
      await page.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("Profile updated.")).toBeVisible();
      const me = (await (await page.request.get("/api/auth/me")).json()) as {
        user: { enterForNewLine: boolean; dateFormat: string; autoTimezone: boolean; timezone: string };
      };
      expect(me.user).toMatchObject({
        enterForNewLine: true,
        dateFormat: "dmy",
        autoTimezone: true,
        timezone: "America/Sao_Paulo",
      });
      expect(await page.evaluate(() => window.localStorage.getItem("lume_theme"))).toBe("light");

      await page.goto(`/app/page/${pageId}`);
      const editable = page.locator(".block-editable").first();
      await expect(editable).toContainText("Plan for");
      const target = new Date();
      target.setDate(target.getDate() + 1);
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const expectedDmy = `${target.getDate()} ${months[target.getMonth()]} ${target.getFullYear()}`;
      await editable.click();
      await page.keyboard.press("End");
      await page.keyboard.type("@Tomorrow");
      const mentionMenu = page.getByRole("listbox", { name: "Page mentions" });
      await expect(mentionMenu).toBeVisible();
      const tomorrowOption = mentionMenu.getByRole("option", { name: new RegExp(`^${expectedDmy}`) });
      await expect(tomorrowOption).toBeVisible();
      await tomorrowOption.click();
      await expect(editable.locator(".inline-date-mention")).toHaveText(expectedDmy);
      await page.getByLabel("Page title").click();
      await expect
        .poll(async () => {
          const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
            blocks?: Array<{ richText?: Array<{ mention?: { type?: string; date?: string } }> }>;
          };
          return detail.blocks?.[0]?.richText?.some(
            (span) => span.mention?.type === "date" && span.mention.date === "tomorrow",
          );
        })
        .toBe(true);
      await page.reload();
      await expect(page.locator(".block-editable").first().locator(".inline-date-mention")).toHaveText(expectedDmy);

      await page.getByRole("button", { name: "Comments" }).click();
      const comments = page.getByRole("dialog", { name: "Comments" });
      await expect(comments).toBeVisible();
      const composer = comments.getByLabel("New comment");
      await composer.fill("Line one");
      await composer.press("Enter");
      await expect(composer).toHaveValue("Line one\n");
      const postedComment = comments.locator(".comment", { hasText: "Line one" });
      await expect(postedComment).toHaveCount(0);
      await composer.press("Control+Enter");
      await expect(postedComment).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(comments).toBeHidden();

      await page.goto("/app/ai");
      const chatInput = page.getByLabel("Message to Lume AI");
      await expect(chatInput).toHaveAttribute("placeholder", /Ctrl\/Cmd\+Enter sends, Enter adds a line break/);
      await chatInput.fill("Chat line");
      await chatInput.press("Enter");
      await expect(chatInput).toHaveValue("Chat line\n");

      const resetTimezone = await page.request.patch("/api/users/me", {
        headers: { "x-csrf-token": user.csrfToken },
        data: { timezone: "UTC" },
      });
      expect(resetTimezone.ok(), await resetTimezone.text()).toBeTruthy();
      await page.goto("/app");
      await expect
        .poll(async () => {
          const current = (await (await page.request.get("/api/auth/me")).json()) as {
            user: { timezone: string };
          };
          return current.user.timezone;
        })
        .toBe("America/Sao_Paulo");
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
