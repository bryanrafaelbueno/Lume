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

  test("public link guests edit together live with Yjs and changes persist", async ({ browser }) => {
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const owner = await registerViaApi(ownerPage.request, uniqueEmail("public-owner"), "Public Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      ownerPage.request,
      "/api/workspaces",
      { name: "Public Collab WS" },
      owner.csrfToken,
    );
    const page = await apiPost<{ page: { id: string } }>(
      ownerPage.request,
      `/api/workspaces/${workspace.workspace.id}/pages`,
      { title: "Public Collab Page", text: "Initial live text" },
      owner.csrfToken,
    );
    const access = await ownerPage.request.put(`/api/pages/${page.page.id}/access`, {
      data: { generalAccess: "public", publicLevel: "edit" },
      headers: { "x-csrf-token": owner.csrfToken },
    });
    expect(access.ok(), await access.text()).toBeTruthy();
    const accessBody = (await access.json()) as { generalAccess: { slug: string; level: string } };
    expect(accessBody.generalAccess.level).toBe("edit");
    const slug = accessBody.generalAccess.slug;

    const guestContext1 = await browser.newContext();
    const guestContext2 = await browser.newContext();
    const guestPage1 = await guestContext1.newPage();
    const guestPage2 = await guestContext2.newPage();
    await Promise.all([guestPage1.goto(`/p/${slug}`), guestPage2.goto(`/p/${slug}`)]);
    await expect(guestPage1.getByRole("heading", { level: 1 })).toContainText("Public Collab Page");
    await expect(guestPage1.getByText("Yjs live")).toBeVisible();
    await expect(guestPage1.getByRole("button", { name: "Copy link" })).toBeVisible();
    const guest1Block = guestPage1.locator(".public-collab-editable").first();
    const guest2Block = guestPage2.locator(".public-collab-editable").first();
    await expect(guest1Block).toContainText("Initial live text");
    await expect(guest2Block).toContainText("Initial live text");

    await guest1Block.click();
    await guestPage1.keyboard.press("End");
    await guestPage1.keyboard.type(" + guest collaboration");
    await expect(guest2Block).toContainText("guest collaboration", { timeout: 10_000 });
    await expect(guestPage2.getByText(/other editing/)).toBeVisible();

    await expect
      .poll(
        async () => {
          const response = await guestPage2.request.get(`/api/public/pages/${slug}`);
          return JSON.stringify((await response.json()).blocks);
        },
        { timeout: 10_000 },
      )
      .toContain("guest collaboration");

    // A different logged-in account can edit the public page live and open it inside Lume.
    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    const otherEmail = uniqueEmail("public-editor");
    const other = await registerViaApi(otherPage.request, otherEmail, "Other Editor");
    await apiPost(otherPage.request, "/api/workspaces", { name: "Other Team" }, other.csrfToken);
    await otherPage.goto(`/p/${slug}`);
    await expect(otherPage.getByText("Live collaborative editing")).toBeVisible();
    await expect(otherPage.getByText("Yjs live")).toBeVisible();
    const otherBlock = otherPage.locator(".public-collab-editable").first();
    await expect(otherBlock).toContainText("guest collaboration");
    await otherBlock.click();
    await otherPage.keyboard.press("End");
    await otherPage.keyboard.type(" + second account");
    await expect(guestPage1.locator(".public-collab-editable").first()).toContainText("second account", {
      timeout: 10_000,
    });
    await otherPage.getByRole("link", { name: "Open in Lume" }).click();
    await expect(otherPage).toHaveURL(new RegExp(`/app/page/${page.page.id}$`));
    await expect(otherPage.getByLabel("Page title")).toHaveValue("Public Collab Page");
    await expect(otherPage.locator(".block-editable").first()).toContainText("second account");
    await otherContext.close();

    const viewOnly = await ownerPage.request.put(`/api/pages/${page.page.id}/access`, {
      data: { generalAccess: "public", publicLevel: "view" },
      headers: { "x-csrf-token": owner.csrfToken },
    });
    expect(viewOnly.ok(), await viewOnly.text()).toBeTruthy();
    const forbiddenPatch = await guestPage2.request.patch(`/api/public/pages/${slug}/blocks/any`, {
      data: { text: "blocked" },
    });
    expect(forbiddenPatch.ok()).toBeFalsy();

    await guestContext1.close();
    await guestContext2.close();
    await ownerContext.close();
  });
});
