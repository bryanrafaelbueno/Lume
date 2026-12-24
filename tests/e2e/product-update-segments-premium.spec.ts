import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - product update audience segments", () => {
  test("configures audience roles, groups and email domains in the admin product updates panel", async ({ page }) => {
    test.setTimeout(120_000);
    const owner = await registerViaApi(page.request, uniqueEmail("segment-e2e"), "Segment E2E Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Segment E2E ${Date.now()}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await apiPost(
        page.request,
        `/api/workspaces/${workspaceId}/groups`,
        { name: "Design Partners", memberIds: [owner.userId] },
        owner.csrfToken,
      );
      await page.goto("/app/admin");
      await page.getByRole("tab", { name: "Product updates", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Send product update", exact: true })).toBeVisible();

      const roles = page.getByRole("group", { name: "Audience roles" });
      await expect(roles).toBeVisible();
      await roles.getByLabel("Admin", { exact: true }).check();
      await roles.getByLabel("Member", { exact: true }).check();
      await expect(roles.getByLabel("Admin", { exact: true })).toBeChecked();
      await expect(roles.getByLabel("Member", { exact: true })).toBeChecked();
      await roles.getByLabel("Admin", { exact: true }).uncheck();
      await expect(roles.getByLabel("Admin", { exact: true })).not.toBeChecked();

      const groups = page.getByRole("group", { name: "Audience groups" });
      await expect(groups).toBeVisible();
      const designGroup = groups.getByLabel("Design Partners", { exact: true });
      await designGroup.check();
      await expect(designGroup).toBeChecked();

      const domains = page.getByLabel("Audience email domains");
      await expect(domains).toBeVisible();
      await domains.fill("example.com, partner.org");
      await expect(domains).toHaveValue("example.com, partner.org");

      await page.getByLabel("Product update subject").fill("Segmented announcement");
      await page.getByLabel("Product update message").fill("Body for segmented audience.");
      await expect(page.getByText("Selected filters combine with AND.")).toBeVisible();
      await expect(
        page.getByText("Only opted-in members whose email domain matches one of these values."),
      ).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
    }
  });
});
