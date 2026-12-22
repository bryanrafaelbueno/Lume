import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - Google Drive import", () => {
  test("shows the Google Drive import panel and requires a connected Google account", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("google-drive-import"), "Google Drive Import User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Google Drive Import Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/settings?tab=importexport");
      await expect(page.getByRole("heading", { name: "Import from Google Drive", exact: true })).toBeVisible();
      await expect(page.getByText(/Connect Google in Settings -> Connections first/)).toBeVisible();
      await page.getByLabel("Search Google Docs").fill("roadmap");
      await page.getByRole("button", { name: "Load Google Docs", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText("Connect your Google account first");
      const apiResponse = await page.request.get(`/api/workspaces/${workspaceId}/imports/google-drive`);
      expect(apiResponse.status()).toBe(400);
      expect(await apiResponse.text()).toContain("Connect your Google account first");
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
