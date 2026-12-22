import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - connected notification channels", () => {
  test("adds, edits, toggles and deletes a workspace notification channel", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("notification-channels"), "Notification Channels User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Notification Channels Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/settings?tab=notifications");
      await expect(page.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Connected notification channels", exact: true })).toBeVisible();
      await expect(page.getByText(/Slack is not supported in Lume/)).toBeVisible();
      await expect(page.getByText("No notification channels connected")).toBeVisible();

      await page.getByRole("button", { name: "New channel", exact: true }).first().click();
      const form = page.getByRole("form", { name: "Notification channel form" });
      await expect(form).toBeVisible();
      await form.getByLabel("Channel name").fill("Release alerts");
      await chooseSelectMenu(page, form, "Channel provider", "Custom webhook");
      await form.getByLabel("Webhook URL").fill("https://hooks.example.com/services/lume-e2e");
      await form.getByLabel("Page sharing and access").uncheck();
      await form.getByRole("button", { name: "Add channel", exact: true }).click();
      await expect(page.getByText("Notification channel added.").first()).toBeVisible();

      await expect(page.getByText("Release alerts", { exact: true })).toBeVisible();
      await expect(page.getByText("Custom webhook", { exact: true })).toBeVisible();
      await expect(page.getByText("hooks.example.com", { exact: false })).toBeVisible();
      await expect(page.getByText(/Comments and mentions, Reminders and automations, Invitations/)).toBeVisible();

      const apiList = await page.request.get(`/api/workspaces/${workspaceId}/notification-channels`);
      expect(apiList.ok()).toBeTruthy();
      const listText = await apiList.text();
      expect(listText).not.toContain("lume-e2e");
      const listBody = JSON.parse(listText) as {
        channels: Array<{ id: string; name: string; provider: string; categories: string[]; active: boolean }>;
      };
      expect(listBody.channels).toHaveLength(1);
      expect(listBody.channels[0]).toMatchObject({
        name: "Release alerts",
        provider: "generic",
        categories: ["comments", "reminders", "invitations"],
        active: true,
      });
      const channelId = listBody.channels[0]!.id;

      await page.reload();
      await expect(page.getByText("Release alerts", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Edit Release alerts", exact: true }).click();
      const editForm = page.getByRole("form", { name: "Notification channel form" });
      await expect(editForm.getByText("Edit notification channel")).toBeVisible();
      await expect(editForm.getByLabel("Channel name")).toHaveValue("Release alerts");
      await editForm.getByLabel("Channel name").fill("Release alerts updated");
      await editForm.getByLabel("Page sharing and access").check();
      await editForm.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(page.getByText("Notification channel updated.").first()).toBeVisible();
      await expect(page.getByText("Release alerts updated", { exact: true })).toBeVisible();

      await page.getByRole("button", { name: "Disable Release alerts updated", exact: true }).click();
      await expect(page.getByText("Notification channel disabled.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/notification-channels`);
          const body = (await response.json()) as { channels: Array<{ active: boolean; categories: string[] }> };
          return body.channels[0];
        })
        .toMatchObject({ active: false, categories: ["comments", "sharing", "reminders", "invitations"] });
      await page.getByRole("button", { name: "Enable Release alerts updated", exact: true }).click();
      await expect(page.getByText("Notification channel enabled.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/notification-channels`);
          const body = (await response.json()) as { channels: Array<{ active: boolean }> };
          return body.channels[0]?.active;
        })
        .toBe(true);

      await page.getByRole("button", { name: "Delete Release alerts updated", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Delete notification channel?" })).toBeVisible();
      await page.getByRole("button", { name: "Delete channel", exact: true }).click();
      await expect(page.getByText("Notification channel deleted.").first()).toBeVisible();
      await expect(page.getByText("No notification channels connected")).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/notification-channels`);
          const body = (await response.json()) as { channels: unknown[] };
          return body.channels.length;
        })
        .toBe(0);
      expect(channelId).toBeTruthy();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
