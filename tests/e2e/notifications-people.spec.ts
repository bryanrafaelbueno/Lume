import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - in-app notification preferences and people directory", () => {
  test("mutes and re-enables comment notifications in-app from account settings", async ({ browser }) => {
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const memberContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();
    const stamp = Date.now();
    const owner = await registerViaApi(ownerPage.request, uniqueEmail("notif-owner"), "Notif Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      ownerPage.request,
      "/api/workspaces",
      { name: `Notifications ${stamp}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const pageId = (
      await apiPost<{ page: { id: string } }>(
        ownerPage.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Notification Page", text: "Comment target." },
        owner.csrfToken,
      )
    ).page.id;
    const memberEmail = uniqueEmail("notif-member");
    const invitation = await apiPost<{ inviteToken: string }>(
      ownerPage.request,
      `/api/workspaces/${workspaceId}/invitations`,
      { email: memberEmail, role: "member" },
      owner.csrfToken,
    );
    const member = await registerViaApi(memberPage.request, memberEmail, "Notif Member");
    const accepted = await memberPage.request.post(`/api/invitations/${invitation.inviteToken}/accept`, {
      data: {},
      headers: { "x-csrf-token": member.csrfToken },
    });
    expect(accepted.ok(), await accepted.text()).toBeTruthy();
    const share = await ownerPage.request.put(`/api/pages/${pageId}/access`, {
      headers: { "x-csrf-token": owner.csrfToken },
      data: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    });
    expect(share.ok(), await share.text()).toBeTruthy();
    try {
      await ownerPage.goto("/app/settings?tab=notifications");
      await expect(ownerPage.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();
      const commentsToggle = ownerPage.getByRole("checkbox", { name: /Comments and mentions/ });
      await expect(commentsToggle).toBeChecked();
      await commentsToggle.uncheck();
      await ownerPage.getByRole("button", { name: "Save notification preferences" }).click();
      await expect(ownerPage.getByText("Notification preferences saved.")).toBeVisible();
      await expect
        .poll(async () => {
          const me = (await (await ownerPage.request.get("/api/auth/me")).json()) as {
            user: { notificationPreferences: { comments: boolean } };
          };
          return me.user.notificationPreferences.comments;
        })
        .toBe(false);

      const mutedComment = await memberPage.request.post(`/api/pages/${pageId}/comments`, {
        headers: { "x-csrf-token": member.csrfToken },
        data: { content: "Muted comment" },
      });
      expect(mutedComment.ok(), await mutedComment.text()).toBeTruthy();
      const mutedNotifications = (await (
        await ownerPage.request.get(`/api/workspaces/${workspaceId}/notifications`)
      ).json()) as {
        notifications: Array<{ type: string; body: string }>;
      };
      expect(mutedNotifications.notifications.some((item) => item.type === "comment")).toBe(false);

      await commentsToggle.check();
      await ownerPage.getByRole("button", { name: "Save notification preferences" }).click();
      await expect
        .poll(async () => {
          const me = (await (await ownerPage.request.get("/api/auth/me")).json()) as {
            user: { notificationPreferences: { comments: boolean } };
          };
          return me.user.notificationPreferences.comments;
        })
        .toBe(true);
      const enabledComment = await memberPage.request.post(`/api/pages/${pageId}/comments`, {
        headers: { "x-csrf-token": member.csrfToken },
        data: { content: "Enabled comment" },
      });
      expect(enabledComment.ok(), await enabledComment.text()).toBeTruthy();
      const enabledNotifications = (await (
        await ownerPage.request.get(`/api/workspaces/${workspaceId}/notifications`)
      ).json()) as { notifications: Array<{ type: string; body: string }> };
      expect(enabledNotifications.notifications.some((item) => item.type === "comment")).toBe(true);
      await ownerPage.goto("/app/inbox");
      await expect(ownerPage.getByRole("link", { name: "Notification settings" })).toBeVisible();
      await expect(ownerPage.getByText("Enabled comment")).toBeVisible();
      await ownerPage.getByRole("link", { name: "Notification settings" }).click();
      await expect(ownerPage).toHaveURL(/\/app\/settings\?tab=notifications$/);
    } finally {
      await ownerPage.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
      await Promise.all([ownerContext.close(), memberContext.close()]);
    }
  });

  test("shows people directory cards, profiles and hover cards and respects workspace people settings", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const memberContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();
    const stamp = Date.now();
    const owner = await registerViaApi(ownerPage.request, uniqueEmail("people-owner"), "People Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      ownerPage.request,
      "/api/workspaces",
      { name: `People Directory ${stamp}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const memberEmail = uniqueEmail("people-member");
    const invitation = await apiPost<{ inviteToken: string }>(
      ownerPage.request,
      `/api/workspaces/${workspaceId}/invitations`,
      { email: memberEmail, role: "member" },
      owner.csrfToken,
    );
    const member = await registerViaApi(memberPage.request, memberEmail, "People Member");
    const accepted = await memberPage.request.post(`/api/invitations/${invitation.inviteToken}/accept`, {
      data: {},
      headers: { "x-csrf-token": member.csrfToken },
    });
    expect(accepted.ok(), await accepted.text()).toBeTruthy();
    const memberPageId = (
      await apiPost<{ page: { id: string } }>(
        memberPage.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "People Work Page", text: "Work by the member." },
        member.csrfToken,
      )
    ).page.id;
    const comment = await memberPage.request.post(`/api/pages/${memberPageId}/comments`, {
      headers: { "x-csrf-token": member.csrfToken },
      data: { content: "Member recent comment" },
    });
    expect(comment.ok(), await comment.text()).toBeTruthy();
    const share = await memberPage.request.put(`/api/pages/${memberPageId}/access`, {
      headers: { "x-csrf-token": member.csrfToken },
      data: { generalAccess: "workspace" },
    });
    expect(share.ok(), await share.text()).toBeTruthy();
    try {
      const sidebar = ownerPage.locator(".sidebar-nav");
      await ownerPage.goto("/app");
      await sidebar.getByRole("link", { name: "People", exact: true }).click();
      await expect(ownerPage).toHaveURL(/\/app\/people$/);
      await expect(ownerPage.getByRole("heading", { name: "People", exact: true })).toBeVisible();
      const memberCard = ownerPage.getByRole("article", { name: "Person People Member" });
      await expect(memberCard).toBeVisible();
      await expect(memberCard).toContainText("Member");
      await expect(memberCard).toContainText(memberEmail);
      await expect(memberCard.getByRole("link", { name: "People Work Page" })).toBeVisible();
      await expect(memberCard).toContainText("Member recent comment");
      await ownerPage.getByLabel("Search people").fill("Member");
      await expect(memberCard).toBeVisible();
      await expect(ownerPage.getByRole("article", { name: "Person People Owner" })).toHaveCount(0);
      await memberCard.getByRole("button", { name: "View profile" }).click();
      const profileModal = ownerPage.getByRole("dialog", { name: "Profile: People Member" });
      await expect(profileModal).toBeVisible();
      await expect(profileModal).toContainText(memberEmail);
      await expect(profileModal).toContainText("People Work Page");
      await profileModal.locator(".modal-footer").getByRole("button", { name: "Close", exact: true }).click();

      await ownerPage.goto("/app/settings?tab=members");
      await expect(ownerPage.getByRole("heading", { name: /Members/ })).toBeVisible();
      await expect(ownerPage.getByRole("link", { name: "People directory" })).toBeVisible();
      const memberHoverButton = ownerPage.getByRole("button", { name: "People Member", exact: true });
      await memberHoverButton.focus();
      const tooltip = ownerPage.getByRole("tooltip");
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toContainText("People Member");
      await expect(tooltip).toContainText("Member");
      await expect(tooltip).toContainText(memberEmail);
      await expect(tooltip).toContainText("People Work Page");

      await ownerPage.goto("/app/settings?tab=workspace");
      const hoverToggle = ownerPage.getByLabel("Show profile cards when hovering over people's names");
      await expect(hoverToggle).toBeChecked();
      await hoverToggle.uncheck();
      await ownerPage.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(ownerPage.getByText("Workspace updated.")).toBeVisible();
      await expect
        .poll(async () => {
          const result = (await (await ownerPage.request.get("/api/workspaces")).json()) as {
            workspaces: Array<{ id: string; settings: { showPeopleHoverCards?: boolean } }>;
          };
          return result.workspaces.find((item) => item.id === workspaceId)?.settings.showPeopleHoverCards;
        })
        .toBe(false);
      await ownerPage.goto("/app/settings?tab=members");
      await ownerPage.getByRole("button", { name: "People Member", exact: true }).focus();
      await expect(ownerPage.getByRole("tooltip")).toHaveCount(0);

      await ownerPage.goto("/app/settings?tab=workspace");
      const directoryToggle = ownerPage.getByLabel("Enable people directory and profile pages");
      await expect(directoryToggle).toBeChecked();
      await directoryToggle.uncheck();
      await ownerPage.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect
        .poll(async () => {
          const result = (await (await ownerPage.request.get("/api/workspaces")).json()) as {
            workspaces: Array<{ id: string; settings: { showPeopleDirectory?: boolean } }>;
          };
          return result.workspaces.find((item) => item.id === workspaceId)?.settings.showPeopleDirectory;
        })
        .toBe(false);
      await ownerPage.goto("/app/people");
      await expect(ownerPage.getByRole("heading", { name: "People directory is off" })).toBeVisible();
    } finally {
      await ownerPage.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
      await Promise.all([ownerContext.close(), memberContext.close()]);
    }
  });
});
