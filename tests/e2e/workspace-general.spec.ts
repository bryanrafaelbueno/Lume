import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - workspace general settings", () => {
  test("sets a default page for new members, disables page view metrics and lets members leave the workspace", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const memberContext = await browser.newContext();
    const freshContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();
    const freshPage = await freshContext.newPage();
    const stamp = Date.now();
    const ownerEmail = uniqueEmail("ws-general-owner");
    const owner = await registerViaApi(ownerPage.request, ownerEmail, "General Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      ownerPage.request,
      "/api/workspaces",
      { name: `General Settings ${stamp}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const createPage = async (title: string) =>
      (
        await apiPost<{ page: { id: string } }>(
          ownerPage.request,
          `/api/workspaces/${workspaceId}/pages`,
          { title, text: `${title} content.` },
          owner.csrfToken,
        )
      ).page.id;
    const firstPageId = await createPage("Default First Page");
    const secondPageTitle = `Default Second Page ${stamp}`;
    const secondPageId = await createPage(secondPageTitle);
    const memberEmail = uniqueEmail("ws-general-member");
    const invitation = await apiPost<{ inviteToken: string }>(
      ownerPage.request,
      `/api/workspaces/${workspaceId}/invitations`,
      { email: memberEmail, role: "member" },
      owner.csrfToken,
    );
    const member = await registerViaApi(memberPage.request, memberEmail, "General Member");
    const accepted = await memberPage.request.post(`/api/invitations/${invitation.inviteToken}/accept`, {
      data: {},
      headers: { "x-csrf-token": member.csrfToken },
    });
    expect(accepted.ok(), await accepted.text()).toBeTruthy();
    try {
      await ownerPage.goto("/app/settings?tab=workspace");
      await expect(ownerPage.getByRole("heading", { name: "General", exact: true })).toBeVisible();
      const defaultPageCombo = ownerPage.getByRole("combobox", { name: "Default page for new members" });
      await defaultPageCombo.click();
      const defaultPageList = ownerPage.getByRole("listbox", { name: "Default page for new members" });
      await defaultPageList.getByRole("option", { name: secondPageTitle, exact: true }).click();
      const metricsToggle = ownerPage.getByLabel("Collect and show page view metrics");
      await expect(metricsToggle).toBeChecked();
      await metricsToggle.uncheck();
      await ownerPage.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(ownerPage.getByText("Workspace updated.")).toBeVisible();

      const workspaces = (await (await ownerPage.request.get("/api/workspaces")).json()) as {
        workspaces: Array<{ id: string; settings: Record<string, unknown> }>;
      };
      const savedWorkspace = workspaces.workspaces.find((item) => item.id === workspaceId);
      expect(savedWorkspace?.settings.defaultPageId).toBe(secondPageId);
      expect(savedWorkspace?.settings.collectPageViews).toBe(false);

      const login = await freshPage.request.post("/api/auth/login", {
        data: { email: ownerEmail, password: "StrongPass123" },
      });
      expect(login.ok(), await login.text()).toBeTruthy();
      await freshPage.goto("/app");
      await expect(freshPage).toHaveURL(new RegExp(`/app/page/${secondPageId}$`));
      await expect(freshPage.getByLabel("Page title")).toHaveValue(secondPageTitle);
      await freshPage.getByText(`${secondPageTitle} content.`).waitFor({ state: "visible", timeout: 15000 });
      const insights = (await (await freshPage.request.get(`/api/pages/${secondPageId}/insights`)).json()) as {
        metrics: { totalViews: number };
      };
      expect(insights.metrics.totalViews).toBe(0);
      expect(firstPageId).toBeTruthy();

      await memberPage.goto("/app/settings?tab=workspace");
      await expect(memberPage.getByRole("heading", { name: "General", exact: true })).toBeVisible();
      await memberPage.getByRole("button", { name: "Leave workspace", exact: true }).click();
      const leaveDialog = memberPage.getByRole("dialog", { name: "Leave workspace" });
      await expect(leaveDialog).toBeVisible();
      await leaveDialog.getByRole("button", { name: "Leave workspace", exact: true }).click();
      await expect(memberPage).toHaveURL(/\/app$/);
      await expect(memberPage.getByRole("heading", { name: "Create your first workspace" })).toBeVisible();
      const memberWorkspaces = (await (await memberPage.request.get("/api/workspaces")).json()) as {
        workspaces: Array<{ id: string }>;
      };
      expect(memberWorkspaces.workspaces).toHaveLength(0);
      const ownerWorkspaces = (await (await ownerPage.request.get("/api/workspaces")).json()) as {
        workspaces: Array<{ id: string }>;
      };
      expect(ownerWorkspaces.workspaces.some((item) => item.id === workspaceId)).toBe(true);
    } finally {
      await ownerPage.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
      await Promise.all([ownerContext.close(), memberContext.close(), freshContext.close()]);
    }
  });
});
