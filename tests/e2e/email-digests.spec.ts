import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - scheduled email digests", () => {
  test("enables page update and workspace digest emails with a frequency", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("email-digests"), "Email Digests User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Email Digests Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/settings?tab=notifications");
      await expect(page.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();
      await expect(page.getByText("Page updates", { exact: true })).toBeVisible();
      await expect(page.getByText("Workspace digest", { exact: true })).toBeVisible();
      const pageUpdates = page.getByLabel("Page updates emails");
      const workspaceDigest = page.getByLabel("Workspace digest emails");
      await expect(pageUpdates).not.toBeChecked();
      await expect(workspaceDigest).not.toBeChecked();
      await expect(page.getByRole("combobox", { name: "Digest frequency" })).toHaveCount(0);

      await pageUpdates.check();
      await expect(page.getByRole("combobox", { name: "Digest frequency" })).toBeVisible();
      await chooseSelectMenu(page, page, "Digest frequency", "Daily");
      await expect(page.getByRole("combobox", { name: "Digest frequency" })).toContainText("Daily");
      await workspaceDigest.check();
      await page.getByRole("button", { name: "Save notification preferences", exact: true }).click();
      await expect(page.getByText("Notification preferences saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get("/api/auth/me");
          const body = (await response.json()) as {
            user: {
              notificationPreferences: {
                pageUpdatesEmail: boolean;
                workspaceDigestEmail: boolean;
                digestFrequency: string;
              };
            };
          };
          return body.user.notificationPreferences;
        })
        .toMatchObject({ pageUpdatesEmail: true, workspaceDigestEmail: true, digestFrequency: "daily" });

      await page.reload();
      await expect(page.getByLabel("Page updates emails")).toBeChecked();
      await expect(page.getByLabel("Workspace digest emails")).toBeChecked();
      await expect(page.getByRole("combobox", { name: "Digest frequency" })).toContainText("Daily");
      await page.getByLabel("Page updates emails").uncheck();
      await page.getByLabel("Workspace digest emails").uncheck();
      await expect(page.getByRole("combobox", { name: "Digest frequency" })).toHaveCount(0);
      await page.getByRole("button", { name: "Save notification preferences", exact: true }).click();
      await expect(page.getByText("Notification preferences saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get("/api/auth/me");
          const body = (await response.json()) as {
            user: { notificationPreferences: { pageUpdatesEmail: boolean; workspaceDigestEmail: boolean } };
          };
          return body.user.notificationPreferences;
        })
        .toMatchObject({ pageUpdatesEmail: false, workspaceDigestEmail: false });
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });

  test("workspace owners can disable digest emails for all members", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("email-digests-owner"), "Email Digests Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Email Digests Governance ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/settings?tab=workspace");
      await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();
      await expect(page.getByText("Email digests", { exact: true })).toBeVisible();
      const workspaceDigestToggle = page.getByLabel("Allow members to receive workspace digest emails");
      const pageUpdatesToggle = page.getByLabel("Allow members to receive page update emails");
      await expect(workspaceDigestToggle).toBeChecked();
      await expect(pageUpdatesToggle).toBeChecked();
      await workspaceDigestToggle.uncheck();
      await page.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("Workspace updated.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}`);
          const body = (await response.json()) as { workspace: { settings: Record<string, unknown> } };
          return body.workspace.settings;
        })
        .toMatchObject({ allowWorkspaceDigestEmails: false, allowPageUpdateEmails: true });

      await page.goto("/app/settings?tab=notifications");
      await expect(page.getByLabel("Workspace digest emails")).toBeDisabled();
      await expect(page.getByText("Disabled by your workspace settings.")).toBeVisible();
      await expect(page.getByLabel("Page updates emails")).toBeEnabled();
      await page.getByLabel("Page updates emails").check();
      await expect(page.getByRole("combobox", { name: "Digest frequency" })).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
