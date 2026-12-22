import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - email notification preferences", () => {
  test("opts in and out of email notifications in settings", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("notification-email"), "Notification Email User");
    await apiPost(
      page.request,
      "/api/workspaces",
      { name: `Notification Email Workspace ${Date.now()}` },
      user.csrfToken,
    );
    await page.goto("/app/settings?tab=notifications");
    await expect(page.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Email notifications", exact: true })).toBeVisible();
    const emailToggle = page.getByLabel("Email notifications");
    await expect(emailToggle).toBeVisible();
    await expect(emailToggle).not.toBeChecked();
    await emailToggle.check();
    await page.getByRole("button", { name: "Save notification preferences", exact: true }).click();
    await expect(page.getByText("Notification preferences saved.").first()).toBeVisible();
    await expect
      .poll(async () => {
        const response = await page.request.get("/api/auth/me");
        const body = (await response.json()) as { user: { notificationPreferences: { email: boolean } } };
        return body.user.notificationPreferences.email;
      })
      .toBe(true);
    await page.reload();
    await expect(page.getByLabel("Email notifications")).toBeChecked();
    await page.getByLabel("Email notifications").uncheck();
    await page.getByRole("button", { name: "Save notification preferences", exact: true }).click();
    await expect(page.getByText("Notification preferences saved.").first()).toBeVisible();
    await expect
      .poll(async () => {
        const response = await page.request.get("/api/auth/me");
        const body = (await response.json()) as { user: { notificationPreferences: { email: boolean } } };
        return body.user.notificationPreferences.email;
      })
      .toBe(false);
  });
});
