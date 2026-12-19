import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - private page access requests", () => {
  test("requests access, approves with chosen permission, rejects and applies the decision", async ({ browser }) => {
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const memberContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();
    const stamp = Date.now();
    const owner = await registerViaApi(ownerPage.request, uniqueEmail("access-owner"), "Access Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      ownerPage.request,
      "/api/workspaces",
      { name: `Access Requests ${stamp}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const memberEmail = uniqueEmail("access-member");
    const invitation = await apiPost<{ inviteToken: string }>(
      ownerPage.request,
      `/api/workspaces/${workspaceId}/invitations`,
      { email: memberEmail, role: "member" },
      owner.csrfToken,
    );
    const member = await registerViaApi(memberPage.request, memberEmail, "Access Member");
    const accept = await memberPage.request.post(`/api/invitations/${invitation.inviteToken}/accept`, {
      data: {},
      headers: { "x-csrf-token": member.csrfToken },
    });
    expect(accept.ok(), await accept.text()).toBeTruthy();
    const privatePage = await apiPost<{ page: { id: string } }>(
      ownerPage.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Private Brief", text: "Confidential launch plan for July." },
      owner.csrfToken,
    );
    const pageId = privatePage.page.id;
    try {
      await memberPage.goto(`/app/page/${pageId}`);
      const requestCard = memberPage.getByRole("region", { name: "Request page access" });
      await expect(requestCard).toBeVisible();
      await expect(memberPage.getByRole("heading", { name: "This page is private" })).toBeVisible();
      await requestCard.getByLabel("Message (optional)").fill("I need this for the launch review.");
      await requestCard.getByRole("button", { name: "Request access" }).click();
      await expect(memberPage.getByText("Access requested. A workspace admin will review your request.")).toBeVisible();

      await ownerPage.goto("/app/settings?tab=requests");
      await expect(ownerPage.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
      const pendingTab = ownerPage.getByRole("tab", { name: /^Pending/ });
      await expect(pendingTab).toContainText("1");
      const pendingCard = ownerPage.getByRole("article", { name: "Access request from Access Member" });
      await expect(pendingCard).toContainText("Private Brief");
      await expect(pendingCard).toContainText("I need this for the launch review.");
      await expect(pendingCard).toContainText("Pending");
      await chooseSelectMenu(ownerPage, pendingCard, "Access level for Access Member", "Can comment");
      await pendingCard.getByRole("button", { name: "Approve" }).click();
      await expect(ownerPage.getByText("Access granted to Access Member.")).toBeVisible();
      await expect(ownerPage.getByText("No pending access requests")).toBeVisible();
      await ownerPage.getByRole("tab", { name: /^History/ }).click();
      const historyCard = ownerPage.getByRole("article", { name: "Access request from Access Member" });
      await expect(historyCard).toContainText("Approved");
      await expect(historyCard).toContainText("Resolved");

      await memberPage.reload();
      await expect(memberPage.getByLabel("Page title")).toHaveValue("Private Brief");
      await expect(memberPage.locator(".block-editable").first()).toContainText("Confidential launch plan for July.");

      const secondPage = await apiPost<{ page: { id: string } }>(
        ownerPage.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Rejected Brief", text: "Another private page." },
        owner.csrfToken,
      );
      const rejectedPageId = secondPage.page.id;
      await apiPost(
        memberPage.request,
        `/api/pages/${rejectedPageId}/access-requests`,
        { message: "Please share this too." },
        member.csrfToken,
      );
      await ownerPage.goto("/app/settings?tab=requests");
      await expect(ownerPage.getByRole("tab", { name: /^Pending/ })).toContainText("1");
      const secondCard = ownerPage.getByRole("article", { name: "Access request from Access Member" });
      await expect(secondCard).toContainText("Rejected Brief");
      await secondCard.getByRole("button", { name: "Reject" }).click();
      const rejectDialog = ownerPage.getByRole("dialog", { name: "Reject access request" });
      await expect(rejectDialog).toBeVisible();
      await rejectDialog.getByRole("button", { name: "Reject request" }).click();
      await expect(ownerPage.getByText("Access request rejected.")).toBeVisible();
      await expect(ownerPage.getByText("No pending access requests")).toBeVisible();

      await memberPage.goto(`/app/page/${rejectedPageId}`);
      await expect(memberPage.getByRole("heading", { name: "This page is private" })).toBeVisible();
    } finally {
      await ownerPage.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
      await ownerContext.close();
      await memberContext.close();
    }
  });
});
