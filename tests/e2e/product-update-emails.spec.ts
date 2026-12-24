import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - product update emails", () => {
  test("opts in to product updates and shows the admin product update panel", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("product-update-e2e"), "Product Update E2E");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Product Updates E2E ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/settings?tab=notifications");
      await expect(page.getByRole("heading", { name: "Email notifications", exact: true })).toBeVisible();
      const updatesToggle = page.getByLabel("Product updates emails");
      await expect(updatesToggle).toBeVisible();
      await expect(updatesToggle).not.toBeChecked();
      await updatesToggle.check();
      await page.getByRole("button", { name: "Save notification preferences", exact: true }).click();
      await expect(page.getByText("Notification preferences saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get("/api/auth/me");
          const body = (await response.json()) as {
            user: { notificationPreferences: { productUpdateEmails: boolean } };
          };
          return body.user.notificationPreferences.productUpdateEmails;
        })
        .toBe(true);
      await page.reload();
      await expect(page.getByLabel("Product updates emails")).toBeChecked();

      await page.goto("/app/admin");
      await page.getByRole("tab", { name: "Product updates", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Send product update", exact: true })).toBeVisible();
      await expect(page.getByLabel("Product update subject")).toBeVisible();
      await expect(page.getByLabel("Product update message")).toBeVisible();
      await page.getByRole("button", { name: /^Schedule for:/ }).click();
      await expect(page.getByRole("dialog", { name: "Schedule for calendar" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Schedule for calendar" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Send product update", exact: true })).toBeDisabled();
      await expect(page.getByRole("heading", { name: "Sent updates", exact: true })).toBeVisible();
      await expect(page.getByText("No product updates sent yet", { exact: true })).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
