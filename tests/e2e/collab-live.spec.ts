import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

async function addMemberWithEdit(
  ownerPage: import("@playwright/test").Page,
  memberPage: import("@playwright/test").Page,
  workspaceId: string,
  pageId: string,
  owner: { csrfToken: string },
  memberEmail: string,
  memberName: string,
) {
  const invitation = await apiPost<{ inviteToken: string }>(
    ownerPage.request,
    `/api/workspaces/${workspaceId}/invitations`,
    { email: memberEmail, role: "member" },
    owner.csrfToken,
  );
  const member = await registerViaApi(memberPage.request, memberEmail, memberName);
  const accept = await memberPage.request.post(`/api/invitations/${invitation.inviteToken}/accept`, {
    data: {},
    headers: { "x-csrf-token": member.csrfToken },
  });
  expect(accept.ok(), await accept.text()).toBeTruthy();
  const share = await ownerPage.request.put(`/api/pages/${pageId}/access`, {
    data: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    headers: { "x-csrf-token": owner.csrfToken },
  });
  expect(share.ok(), await share.text()).toBeTruthy();
  return member;
}

test.describe("Notion parity - live collaboration, presence cursors, comments and history", () => {
  test("updates comments live, toggles reactions, edits own comment, jumps to anchor and shows peer cursors", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const memberContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();
    const stamp = Date.now();
    const owner = await registerViaApi(ownerPage.request, uniqueEmail("live-owner"), "Owner Live");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      ownerPage.request,
      "/api/workspaces",
      { name: `Live Comments ${stamp}` },
      owner.csrfToken,
    );
    const created = await apiPost<{ page: { id: string } }>(
      ownerPage.request,
      `/api/workspaces/${workspace.workspace.id}/pages`,
      { title: "Live Comments Page", text: "Anchored target line" },
      owner.csrfToken,
    );
    const pageId = created.page.id;
    await addMemberWithEdit(
      ownerPage,
      memberPage,
      workspace.workspace.id,
      pageId,
      owner,
      uniqueEmail("live-member"),
      "Member Live",
    );
    try {
      await Promise.all([ownerPage.goto(`/app/page/${pageId}`), memberPage.goto(`/app/page/${pageId}`)]);
      await expect(ownerPage.locator(".block-editable").first()).toContainText("Anchored target line");
      await expect(memberPage.locator(".block-editable").first()).toContainText("Anchored target line");
      const blockId = await memberPage.request
        .get(`/api/pages/${pageId}`)
        .then(async (response) => ((await response.json()) as { blocks: Array<{ id: string }> }).blocks[0]!.id);
      const ownerRow = ownerPage.locator(`.block-row[data-block-id="${blockId}"]`);
      const memberRow = memberPage.locator(`.block-row[data-block-id="${blockId}"]`);
      await expect(ownerPage.getByLabel("People editing now")).toBeVisible();
      await expect(memberPage.getByLabel("People editing now")).toBeVisible();

      // Peer cursor labels follow the focused block and clear on blur.
      await ownerPage.locator(".block-editable").first().click();
      await expect(memberRow.getByRole("group", { name: /People editing this block: Owner Live/ })).toBeVisible({
        timeout: 10_000,
      });
      await memberPage.locator(".block-editable").first().click();
      await expect(ownerRow.getByRole("group", { name: /People editing this block: Member Live/ })).toBeVisible({
        timeout: 10_000,
      });
      await ownerPage.getByLabel("Page title").click();
      await expect(memberRow.getByRole("group", { name: /People editing this block/ })).toHaveCount(0, {
        timeout: 10_000,
      });
      await memberPage.getByLabel("Page title").click();
      await expect(ownerRow.getByRole("group", { name: /People editing this block/ })).toHaveCount(0, {
        timeout: 10_000,
      });

      // Live comments and reactions between two open panels.
      await ownerPage.getByRole("button", { name: "Comments", exact: true }).click();
      const ownerComments = ownerPage.getByRole("dialog", { name: "Comments" });
      await expect(ownerComments).toBeVisible();
      await memberPage.getByRole("button", { name: "Comments", exact: true }).click();
      const memberComments = memberPage.getByRole("dialog", { name: "Comments" });
      await expect(memberComments).toBeVisible();

      await memberComments.getByLabel("New comment").fill("Live review note");
      await memberComments.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(memberComments.getByText("Live review note")).toBeVisible();
      await expect(ownerComments.getByText("Live review note")).toBeVisible({ timeout: 10_000 });

      await ownerComments.getByRole("button", { name: "React with 👍" }).first().click();
      await expect(ownerComments.getByRole("button", { name: "👍 1" })).toBeVisible();
      await expect(memberComments.getByRole("button", { name: "👍 1" })).toBeVisible({ timeout: 10_000 });
      await ownerComments.getByRole("button", { name: "👍 1" }).click();
      await expect(ownerComments.getByRole("button", { name: "👍 1" })).toHaveCount(0);
      await expect(memberComments.getByRole("button", { name: "👍 1" })).toHaveCount(0, { timeout: 10_000 });

      // Comment author edits inline and both panels update live.
      const memberThread = memberComments.locator(".comment-thread", { hasText: "Live review note" }).first();
      await memberThread.getByRole("button", { name: "Edit", exact: true }).click();
      await memberThread.getByLabel("Edit comment").fill("Live review note edited");
      await memberThread.getByRole("button", { name: "Save comment" }).click();
      await expect(memberPage.getByText("Comment updated.")).toBeVisible();
      await expect(memberComments.locator(".comment-thread").first()).toContainText("Live review note edited");
      await expect(memberComments.locator(".comment-edited").first()).toBeVisible();
      await expect(ownerComments.getByText("Live review note edited")).toBeVisible({ timeout: 10_000 });
      await expect(
        ownerComments.locator(".comment-thread", { hasText: "Live review note edited" }).locator(".comment-edited"),
      ).toBeVisible();
      await expect(ownerComments.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);

      // Anchored comments appear live and jump back to their block.
      await apiPost(
        ownerPage.request,
        `/api/pages/${pageId}/comments`,
        { content: "Anchored live note", blockId },
        owner.csrfToken,
      );
      const anchoredThread = ownerComments.locator(".comment-thread", { hasText: "Anchored live note" });
      await expect(anchoredThread).toBeVisible({ timeout: 10_000 });
      const anchorChip = anchoredThread.locator(".comment-anchor-chip");
      await expect(anchorChip).toContainText("Anchored target line");
      await anchorChip.click();
      await expect(ownerComments).toBeHidden();
      await expect(ownerRow).toHaveClass(/block-row-flash/);

      // Reopen owner panel, then verify delete confirmation cancels and confirms live.
      await ownerPage.getByRole("button", { name: "Comments", exact: true }).click();
      const ownerCommentsAgain = ownerPage.getByRole("dialog", { name: "Comments" });
      await expect(ownerCommentsAgain.getByText("Live review note edited")).toBeVisible();
      const memberThreadAgain = memberComments
        .locator(".comment-thread", { hasText: "Live review note edited" })
        .first();
      await memberThreadAgain.getByRole("button", { name: "Delete", exact: true }).click();
      const deleteDialog = memberPage.getByRole("dialog", { name: "Delete comment" });
      await expect(deleteDialog).toBeVisible();
      await deleteDialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(deleteDialog).toBeHidden();
      await expect(memberComments.getByText("Live review note edited")).toBeVisible();
      await memberThreadAgain.getByRole("button", { name: "Delete", exact: true }).click();
      const deleteDialogAgain = memberPage.getByRole("dialog", { name: "Delete comment" });
      await deleteDialogAgain.getByRole("button", { name: "Delete comment", exact: true }).click();
      await expect(deleteDialogAgain).toBeHidden();
      await expect(memberPage.getByText("Comment deleted.")).toBeVisible();
      await expect(memberComments.getByText("Live review note edited")).toHaveCount(0);
      await expect(ownerCommentsAgain.getByText("Live review note edited")).toHaveCount(0, { timeout: 10_000 });
      await expect(ownerCommentsAgain.getByText("Anchored live note")).toBeVisible();
    } finally {
      await ownerPage.request
        .delete(`/api/pages/${pageId}/permanent`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
      await ownerContext.close();
      await memberContext.close();
    }
  });

  test("shows peer cursor labels and live text in the public collaborative editor", async ({ browser }) => {
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const owner = await registerViaApi(ownerPage.request, uniqueEmail("public-live-owner"), "Public Live Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      ownerPage.request,
      "/api/workspaces",
      { name: `Public Live ${Date.now()}` },
      owner.csrfToken,
    );
    const created = await apiPost<{ page: { id: string } }>(
      ownerPage.request,
      `/api/workspaces/${workspace.workspace.id}/pages`,
      { title: "Public Live Page", text: "Guests type together" },
      owner.csrfToken,
    );
    const pageId = created.page.id;
    const access = await ownerPage.request.put(`/api/pages/${pageId}/access`, {
      data: { generalAccess: "public", publicLevel: "edit" },
      headers: { "x-csrf-token": owner.csrfToken },
    });
    expect(access.ok(), await access.text()).toBeTruthy();
    const slug = ((await access.json()) as { generalAccess: { slug: string } }).generalAccess.slug;
    const guestContext1 = await browser.newContext();
    const guestContext2 = await browser.newContext();
    const guestPage1 = await guestContext1.newPage();
    const guestPage2 = await guestContext2.newPage();
    try {
      await Promise.all([guestPage1.goto(`/p/${slug}`), guestPage2.goto(`/p/${slug}`)]);
      await expect(guestPage1.locator(".public-collab-editable").first()).toContainText("Guests type together");
      await expect(guestPage2.locator(".public-collab-editable").first()).toContainText("Guests type together");
      await expect(guestPage1.getByLabel("People editing now")).toBeVisible();
      await expect(guestPage2.getByLabel("People editing now")).toBeVisible();
      const firstBlock = guestPage2.locator(".public-collab-block").first();

      await guestPage1.locator(".public-collab-editable").first().click();
      await expect(firstBlock.getByRole("group", { name: /People editing this block: Guest/ })).toBeVisible({
        timeout: 10_000,
      });
      await expect(firstBlock.locator(".block-collaborator-tag")).toContainText(/Guest/);
      await guestPage1.keyboard.press("End");
      await guestPage1.keyboard.type(" + guest live");
      await expect(guestPage2.locator(".public-collab-editable").first()).toContainText("guest live", {
        timeout: 10_000,
      });
      await guestPage1.getByRole("button", { name: "Copy link" }).click();
      await expect(guestPage2.locator(".block-collaborators")).toHaveCount(0, { timeout: 10_000 });

      await guestPage2.locator(".public-collab-editable").first().click();
      await expect(
        guestPage1
          .locator(".public-collab-block")
          .first()
          .getByRole("group", { name: /People editing this block: Guest/ }),
      ).toBeVisible({ timeout: 10_000 });
    } finally {
      await ownerPage.request
        .delete(`/api/pages/${pageId}/permanent`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
      await guestContext1.close();
      await guestContext2.close();
      await ownerContext.close();
    }
  });

  test("previews saved version content and compares title and block diffs", async ({ page }) => {
    const owner = await registerViaApi(page.request, uniqueEmail("history-preview"), "History Preview");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `History Preview ${Date.now()}` },
      owner.csrfToken,
    );
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspace.workspace.id}/pages`,
      { title: "History Preview Page", text: "Original version line" },
      owner.csrfToken,
    );
    const pageId = created.page.id;
    await apiPost(
      page.request,
      `/api/pages/${pageId}/blocks`,
      { type: "heading_2", richText: [{ text: "Preview heading" }] },
      owner.csrfToken,
    );
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("History Preview Page");
      await expect(page.locator(".block-editable").first()).toContainText("Original version line");

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "History" }).click();
      const history = page.getByRole("dialog", { name: "Version history" });
      await expect(history).toBeVisible();
      await history.getByPlaceholder("Version label (e.g. before review)").fill("First checkpoint");
      await history.getByRole("button", { name: "Save version" }).click();
      await expect(page.getByText("Version saved.")).toBeVisible();
      await expect(history.locator(".version-row", { hasText: "First checkpoint" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(history).toBeHidden();

      const titleInput = page.getByLabel("Page title");
      await titleInput.fill("History Preview Page Renamed");
      await titleInput.blur();
      const firstBlock = page.locator(".block-editable").first();
      await firstBlock.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" plus new edits");
      await page.getByLabel("Page title").click();
      await expect
        .poll(async () => {
          const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
            page: { title: string };
            blocks: Array<{ richText?: Array<{ text: string }> }>;
          };
          return {
            title: detail.page.title,
            text: (detail.blocks[0]?.richText ?? []).map((span) => span.text).join(""),
          };
        })
        .toEqual({ title: "History Preview Page Renamed", text: "Original version line plus new edits" });
      await apiPost(
        page.request,
        `/api/pages/${pageId}/blocks`,
        { type: "bulleted_list_item", richText: [{ text: "Fresh block after version" }] },
        owner.csrfToken,
      );
      await page.reload();
      await expect(page.locator(".block-editable").first()).toContainText("Original version line plus new edits");
      await expect(page.locator(".block-editable").last()).toContainText("Fresh block after version");

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "History" }).click();
      const historyAgain = page.getByRole("dialog", { name: "Version history" });
      const savedRow = historyAgain.locator(".version-row", { hasText: "First checkpoint" });
      await expect(savedRow).toBeVisible();
      await savedRow.getByRole("button", { name: "Preview", exact: true }).click();
      const previewRegion = historyAgain.getByRole("region", { name: /Preview version/ });
      await expect(previewRegion).toBeVisible();
      await expect(previewRegion).toContainText("Previewing version");
      await expect(previewRegion).toContainText("History Preview Page");
      await expect(previewRegion).toContainText("Original version line");
      await expect(previewRegion).toContainText("Preview heading");
      await expect(previewRegion).not.toContainText("plus new edits");
      await expect(previewRegion).not.toContainText("Fresh block after version");
      await previewRegion.getByRole("button", { name: "Close preview" }).click();
      await expect(previewRegion).toBeHidden();

      await savedRow.getByRole("button", { name: "View diff", exact: true }).click();
      const diffPanel = historyAgain.locator(".version-diff-panel");
      await expect(diffPanel).toBeVisible();
      await expect(diffPanel).toContainText(/Comparing version \d+ with the current page/);
      await expect(diffPanel).toContainText("1 added");
      await expect(diffPanel).toContainText("0 removed");
      await expect(diffPanel).toContainText("1 changed");
      await expect(diffPanel).toContainText("Title");
      await expect(diffPanel).toContainText("History Preview Page");
      await expect(diffPanel).toContainText("History Preview Page Renamed");
      await expect(diffPanel).toContainText("Text");
      await expect(diffPanel).toContainText("Original version line");
      await expect(diffPanel).toContainText("Original version line plus new edits");
      await expect(diffPanel).toContainText("Bulleted list");
      await expect(diffPanel).toContainText("Fresh block after version");
      await savedRow.getByRole("button", { name: "Restore", exact: true }).click();
      const restoreDialog = page.getByRole("dialog", { name: "Restore version" });
      await expect(restoreDialog).toContainText("History Preview Page");
      await expect(restoreDialog).toContainText("saved automatically");
      await restoreDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    } finally {
      await page.request
        .delete(`/api/pages/${pageId}/permanent`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
    }
  });
});
