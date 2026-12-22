import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - workspace invite links", () => {
  test("shares and rotates an invite link and lets a new user join the workspace", async ({ browser }) => {
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const joinerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const joinerPage = await joinerContext.newPage();
    const stamp = Date.now();
    const owner = await registerViaApi(ownerPage.request, uniqueEmail("invite-link-owner"), "Invite Link Owner");
    const workspaceName = `Invite Link E2E ${stamp}`;
    const workspace = await apiPost<{ workspace: { id: string } }>(
      ownerPage.request,
      "/api/workspaces",
      { name: workspaceName },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await ownerPage.goto("/app/settings?tab=members");
      await expect(ownerPage.getByRole("heading", { name: /Members/ })).toBeVisible();
      await expect(ownerPage.getByRole("heading", { name: "Invite link", exact: true })).toBeVisible();
      const inviteCard = ownerPage.locator("section.card", {
        has: ownerPage.getByRole("heading", { name: "Invite link", exact: true }),
      });
      const code = inviteCard.locator("code");
      await expect(code).toContainText("/join/lume_join_");
      const firstLink = (await code.innerText()).trim();
      const firstPath = new URL(firstLink).pathname;

      await inviteCard.getByRole("button", { name: "New link", exact: true }).click();
      const rotateDialog = ownerPage.getByRole("dialog", { name: "Generate a new invite link?" });
      await expect(rotateDialog).toBeVisible();
      await rotateDialog.getByRole("button", { name: "Generate new link", exact: true }).click();
      await expect(ownerPage.getByText("New invite link generated.").first()).toBeVisible();
      await expect.poll(async () => (await code.innerText()).trim()).not.toBe(firstLink);
      const secondLink = (await code.innerText()).trim();
      const secondPath = new URL(secondLink).pathname;
      expect(secondPath).not.toBe(firstPath);

      const origin = new URL(ownerPage.url()).origin;
      const oldPreview = await ownerPage.request.get(`${origin}/api${firstPath}`);
      expect(oldPreview.status()).toBe(404);
      const preview = await ownerPage.request.get(`${origin}/api${secondPath}`);
      expect(preview.status()).toBe(200);
      expect((await preview.json()) as unknown).toMatchObject({ workspaceName, role: "member" });

      await joinerPage.goto(secondLink);
      await expect(joinerPage.getByText(/joining a workspace through an invite link/)).toBeVisible();
      await joinerPage.getByRole("button", { name: "Create an account", exact: true }).click();
      const joinerEmail = uniqueEmail("invite-link-joiner");
      await joinerPage.locator("#auth-email").fill(joinerEmail);
      await joinerPage.locator("#auth-name").fill("Invite Link Joiner");
      await joinerPage.locator("#auth-password").fill("StrongPassword123");
      await joinerPage.getByRole("button", { name: "Create account", exact: true }).click();
      await expect(joinerPage.getByRole("heading", { name: `Join ${workspaceName}`, exact: true })).toBeVisible();
      await joinerPage.getByRole("button", { name: "Join workspace", exact: true }).click();
      await expect(joinerPage).toHaveURL(/\/app(?:\/|$)/);
      await expect(joinerPage.getByText(workspaceName).first()).toBeVisible();

      await expect
        .poll(async () => {
          const response = await joinerPage.request.get(`${origin}/api/workspaces`);
          const body = (await response.json()) as { workspaces: Array<{ id: string }> };
          return body.workspaces.some((item) => item.id === workspaceId);
        })
        .toBe(true);
      const forbiddenLink = await joinerPage.request.get(`${origin}/api/workspaces/${workspaceId}/invite-link`);
      expect(forbiddenLink.status()).toBe(403);
      const loginAgain = await joinerPage.request.post(`${origin}/api/auth/login`, {
        data: { email: joinerEmail, password: "StrongPassword123" },
      });
      expect(loginAgain.ok(), await loginAgain.text()).toBeTruthy();
      const joinerCsrf = ((await loginAgain.json()) as { csrfToken: string }).csrfToken;
      const joinAgain = await joinerPage.request.post(`${origin}/api${secondPath}/accept`, {
        data: {},
        headers: { "x-csrf-token": joinerCsrf },
      });
      expect(joinAgain.status()).toBe(200);
      expect((await joinAgain.json()) as unknown).toMatchObject({ workspaceId, role: "member", alreadyMember: true });
    } finally {
      await ownerPage.request
        .delete(`${new URL(ownerPage.url()).origin}/api/workspaces/${workspaceId}`, {
          headers: { "x-csrf-token": owner.csrfToken },
        })
        .catch(() => undefined);
      await ownerContext.close();
      await joinerContext.close();
    }
  });
});
