import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - workspace member CSV export", () => {
  test("exports the member directory as CSV from Settings", async ({ page }) => {
    test.setTimeout(120_000);
    const email = uniqueEmail("member-export-e2e");
    const owner = await registerViaApi(page.request, email, "Member Export E2E");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Member Export E2E ${Date.now()}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/settings?tab=members");
      const exportLink = page.getByRole("link", { name: "Export members CSV", exact: true });
      await expect(exportLink).toBeVisible();
      await expect(exportLink).toHaveAttribute("href", `/api/workspaces/${workspaceId}/members/export`);
      const response = await page.request.get(`/api/workspaces/${workspaceId}/members/export`);
      expect(response.ok(), await response.text()).toBeTruthy();
      expect(response.headers()["content-type"]).toContain("text/csv");
      const csv = await response.text();
      expect(csv.split(/\r?\n/)[0]).toBe("Name,Email,Role,Status,Groups,User ID,Joined at");
      expect(csv).toContain(`Member Export E2E,${email},owner,active`);
      expect(csv).toContain(owner.userId);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
    }
  });
});
