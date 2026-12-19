import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - page notification preferences", () => {
  test("chooses all comments, replies and mentions or off and persists the mode", async ({ browser }) => {
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const memberContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();
    const owner = await registerViaApi(ownerPage.request, uniqueEmail("notify-owner"), "Notify Owner");
    const memberEmail = uniqueEmail("notify-member");
    const member = await registerViaApi(memberPage.request, memberEmail, "Notify Member");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      ownerPage.request,
      "/api/workspaces",
      { name: `Notify Workspace ${Date.now()}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const invite = await apiPost<{ inviteToken: string }>(
      ownerPage.request,
      `/api/workspaces/${workspaceId}/invitations`,
      { email: memberEmail, role: "member" },
      owner.csrfToken,
    );
    await apiPost(memberPage.request, `/api/invitations/${invite.inviteToken}/accept`, {}, member.csrfToken);
    const created = await apiPost<{ page: { id: string } }>(
      ownerPage.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Notify Page", text: "Follow this page." },
      owner.csrfToken,
    );
    const pageId = created.page.id;
    const access = await ownerPage.request.put(`/api/pages/${pageId}/access`, {
      headers: { "x-csrf-token": owner.csrfToken },
      data: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    });
    expect(access.ok(), await access.text()).toBeTruthy();
    const commentNotifications = async () => {
      const response = await memberPage.request.get(`/api/workspaces/${workspaceId}/notifications`);
      expect(response.ok(), await response.text()).toBeTruthy();
      const body = (await response.json()) as {
        notifications: Array<{ type: string; body: string }>;
      };
      return body.notifications.filter((item) => item.type === "comment").map((item) => item.body);
    };
    try {
      await memberPage.goto(`/app/page/${pageId}`);
      await expect(memberPage.getByLabel("Page title")).toHaveValue("Notify Page");
      const openMenu = async () => {
        await memberPage.getByRole("button", { name: "More actions" }).click();
        const menu = memberPage.getByRole("menu", { name: "More page actions" });
        await expect(menu).toBeVisible();
        return menu;
      };

      let menu = await openMenu();
      await expect(menu.getByText("Page notifications", { exact: true })).toBeVisible();
      await expect(menu.getByRole("menuitemradio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
      await expect(menu.getByRole("menuitemradio", { name: "All comments" })).toHaveAttribute("aria-checked", "false");
      await menu.getByRole("menuitemradio", { name: "Replies and mentions" }).click();
      await expect(memberPage.getByText("You will be notified about replies and mentions on this page.")).toBeVisible();
      await expect(menu).toBeHidden();

      await memberPage.reload();
      menu = await openMenu();
      await expect(menu.getByRole("menuitemradio", { name: "Replies and mentions" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await expect(menu.getByRole("menuitemradio", { name: "Off" })).toHaveAttribute("aria-checked", "false");
      await memberPage.keyboard.press("Escape");

      await apiPost(
        ownerPage.request,
        `/api/pages/${pageId}/comments`,
        { content: "Owner general note" },
        owner.csrfToken,
      );
      await expect.poll(commentNotifications).not.toContain("Owner general note");
      await apiPost(
        ownerPage.request,
        `/api/pages/${pageId}/comments`,
        { content: "Owner mentions member", mentions: [member.userId] },
        owner.csrfToken,
      );
      await expect.poll(commentNotifications).toContain("Owner mentions member");

      menu = await openMenu();
      await menu.getByRole("menuitemradio", { name: "All comments" }).click();
      await expect(memberPage.getByText("You will be notified about all comments on this page.")).toBeVisible();
      await memberPage.reload();
      menu = await openMenu();
      await expect(menu.getByRole("menuitemradio", { name: "All comments" })).toHaveAttribute("aria-checked", "true");
      await memberPage.keyboard.press("Escape");
      await apiPost(
        ownerPage.request,
        `/api/pages/${pageId}/comments`,
        { content: "Owner note for all mode" },
        owner.csrfToken,
      );
      await expect.poll(commentNotifications).toContain("Owner note for all mode");

      menu = await openMenu();
      await menu.getByRole("menuitemradio", { name: "Off" }).click();
      await expect(memberPage.getByText("Page notifications turned off.")).toBeVisible();
      await memberPage.reload();
      menu = await openMenu();
      await expect(menu.getByRole("menuitemradio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
      await memberPage.keyboard.press("Escape");
      await apiPost(
        ownerPage.request,
        `/api/pages/${pageId}/comments`,
        { content: "Owner note after off" },
        owner.csrfToken,
      );
      await expect.poll(commentNotifications).not.toContain("Owner note after off");
    } finally {
      await ownerPage.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
      await ownerContext.close();
      await memberContext.close();
    }
  });
});
