import { expect, test } from "@playwright/test";
import { apiPatch, apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - page updates and metrics", () => {
  test("shows page updates, views chart, viewers, editors and persists the viewing-history choice", async ({
    page,
  }) => {
    const session = await registerViaApi(page.request, uniqueEmail("page-insights"), "Page Insights User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Page Insights E2E ${Date.now()}` },
      session.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Insights E2E", text: "Page insights content." },
      session.csrfToken,
    );
    const pageId = created.page.id;
    await apiPatch(page.request, `/api/pages/${pageId}`, { title: "Insights E2E Updated" }, session.csrfToken);
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Insights E2E Updated");
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Updates and metrics" }).click();
      const insights = page.getByRole("dialog", { name: "Updates and metrics" });
      await expect(insights).toBeVisible();
      await expect(insights.getByRole("tab", { name: "Updates" })).toHaveAttribute("aria-selected", "true");
      await expect(insights.getByText("updated the page title")).toBeVisible();
      await expect(insights.getByText("created the page")).toBeVisible();

      await insights.getByRole("tab", { name: "Metrics" }).click();
      await expect(insights.getByText("Total views")).toBeVisible();
      await expect(insights.locator(".insights-stat-value").first()).toHaveText("1");
      const chart = insights.getByRole("img", { name: /Daily views for the last 28 days:/ });
      await expect(chart).toBeVisible();
      expect(await chart.getAttribute("aria-label")).toContain("1");
      await expect(insights.getByText("You", { exact: true })).toBeVisible();
      await expect(insights.getByText(/1 view\b/)).toBeVisible();
      await expect(insights.getByText("Created by")).toBeVisible();
      await expect(insights.getByText("Last edited by")).toBeVisible();
      const editorsList = insights.getByRole("list", { name: "Page editors" });
      await expect(editorsList).toBeVisible();
      await expect(editorsList.getByText(/1 edit\b/)).toBeVisible();

      const shareSwitch = insights.getByRole("switch", { name: "Share my viewing history with page editors" });
      await expect(shareSwitch).toHaveAttribute("aria-checked", "true");
      await shareSwitch.click();
      await expect(page.getByText("Viewing history hidden from page editors.")).toBeVisible();
      await expect(shareSwitch).toHaveAttribute("aria-checked", "false");
      await page.keyboard.press("Escape");
      await expect(insights).toBeHidden();

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Updates and metrics" }).click();
      const reopened = page.getByRole("dialog", { name: "Updates and metrics" });
      await reopened.getByRole("tab", { name: "Metrics" }).click();
      const reopenedSwitch = reopened.getByRole("switch", { name: "Share my viewing history with page editors" });
      await expect(reopenedSwitch).toHaveAttribute("aria-checked", "false");
      await reopenedSwitch.click();
      await expect(page.getByText("Viewing history shared with page editors.")).toBeVisible();
      await expect(reopenedSwitch).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Escape");
      await expect(reopened).toBeHidden();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": session.csrfToken } })
        .catch(() => undefined);
    }
  });
});
