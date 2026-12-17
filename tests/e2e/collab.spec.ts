import { expect, test } from "@playwright/test";
import { apiPatch, apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("VFY-TC-052/137/138/140/143/154 - Collaboration, presence, comments and offline", () => {
  test("two users edit the same page, see presence, comment and sync the offline queue", async ({ browser }) => {
    const contextOwner = await browser.newContext();
    const contextMember = await browser.newContext();
    const pageOwner = await contextOwner.newPage();
    const pageMember = await contextMember.newPage();

    const ownerEmail = uniqueEmail("owner-collab");
    const memberEmail = uniqueEmail("member-collab");
    const owner = await registerViaApi(pageOwner.request, ownerEmail, "Owner Collab");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      pageOwner.request,
      "/api/workspaces",
      { name: "Collab WS" },
      owner.csrfToken,
    );
    const page = await apiPost<{ page: { id: string } }>(
      pageOwner.request,
      `/api/workspaces/${workspace.workspace.id}/pages`,
      { title: "Collaborative Page", text: "Initial text" },
      owner.csrfToken,
    );
    const pageId = page.page.id;
    const invitation = await apiPost<{ inviteToken: string }>(
      pageOwner.request,
      `/api/workspaces/${workspace.workspace.id}/invitations`,
      { email: memberEmail, role: "member" },
      owner.csrfToken,
    );
    const member = await registerViaApi(pageMember.request, memberEmail, "Member Collab");
    const accept = await pageMember.request.post(`/api/invitations/${invitation.inviteToken}/accept`, {
      data: {},
      headers: { "x-csrf-token": member.csrfToken },
    });
    expect(accept.ok(), await accept.text()).toBeTruthy();
    // Grant explicit edit on owner's private page to the member.
    const share = await pageOwner.request.put(`/api/pages/${pageId}/access`, {
      data: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
      headers: { "x-csrf-token": owner.csrfToken },
    });
    expect(share.ok(), await share.text()).toBeTruthy();

    await pageOwner.goto(`/app/page/${pageId}`);
    await pageMember.goto(`/app/page/${pageId}`);
    await expect(pageMember.getByLabel("Page title")).toHaveValue("Collaborative Page");
    await expect(pageOwner.locator(".block-editable").first()).toContainText("Initial text");

    // Presence via WebSocket
    await expect(pageOwner.getByLabel("People editing now")).toBeVisible();
    await expect(pageMember.getByLabel("People editing now")).toBeVisible();

    // Real-time editing
    const ownerBlock = pageOwner.locator(".block-editable").first();
    await ownerBlock.click();
    await pageOwner.keyboard.press("End");
    await pageOwner.keyboard.type(" + collaborative edit");
    await pageOwner.locator(".page-title-input").click();
    await expect(pageMember.locator(".block-editable").first()).toContainText("collaborative edit", {
      timeout: 10_000,
    });

    // Comments and reactions
    await pageOwner.getByRole("button", { name: /Comments/ }).click();
    const commentsOwner = pageOwner.getByRole("dialog", { name: "Comments" });
    await commentsOwner.getByLabel("New comment").fill("E2E team comment");
    await commentsOwner.getByRole("button", { name: "Comment" }).click();
    await expect(commentsOwner.getByText("E2E team comment")).toBeVisible();
    await commentsOwner.getByRole("button", { name: "React with 👍" }).first().click();
    await expect(commentsOwner.getByRole("button", { name: /👍 1/ })).toBeVisible();
    await commentsOwner.getByRole("button", { name: "Close" }).click();

    await pageMember.getByRole("button", { name: /Comments/ }).click();
    const commentsMember = pageMember.getByRole("dialog", { name: "Comments" });
    await expect(commentsMember.getByText("E2E team comment")).toBeVisible();
    await commentsMember.getByRole("button", { name: "Close" }).click();

    // Offline queue: edit without network, reconnect and sync
    await contextOwner.setOffline(true);
    const offlineBlock = pageOwner.locator(".block-editable").first();
    await offlineBlock.click();
    await pageOwner.keyboard.press("End");
    await pageOwner.keyboard.type(" [offline]");
    await pageOwner.locator(".page-title-input").click();
    await expect(pageOwner.getByText(/You are offline|pending change\(s\)/)).toBeVisible();
    await contextOwner.setOffline(false);
    await pageOwner.getByRole("button", { name: /Sync queue/ }).click();
    await expect(pageOwner.getByText("Queue synced successfully.")).toBeVisible({ timeout: 10_000 });
    await expect(pageMember.locator(".block-editable").first()).toContainText("[offline]", { timeout: 10_000 });

    // Resolved comment update appears when reopening
    await pageOwner.getByRole("button", { name: /Comments/ }).click();
    const commentsOwnerAgain = pageOwner.getByRole("dialog", { name: "Comments" });
    await commentsOwnerAgain.getByRole("button", { name: "Resolve" }).click();
    await expect(commentsOwnerAgain.getByText("No comments")).toBeVisible();
    await commentsOwnerAgain.getByRole("button", { name: "Close" }).click();

    await contextOwner.close();
    await contextMember.close();
    void apiPatch;
  });
});
