import { expect, test } from "@playwright/test";
import { apiPatch, apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("VFY-TC-052/137/138/140/143/154 — Colaboração, presença, comentários e offline", () => {
  test("dois usuários editam a mesma página, veem presença, comentam e sincronizam fila offline", async ({
    browser,
  }) => {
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
      { title: "Página Colaborativa", text: "Texto inicial" },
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
    await expect(pageMember.getByLabel("Título da página")).toHaveValue("Página Colaborativa");
    await expect(pageOwner.locator(".block-editable").first()).toContainText("Texto inicial");

    // Presença via WebSocket
    await expect(pageOwner.getByLabel("Pessoas editando agora")).toBeVisible();
    await expect(pageMember.getByLabel("Pessoas editando agora")).toBeVisible();

    // Edição em tempo real
    const ownerBlock = pageOwner.locator(".block-editable").first();
    await ownerBlock.click();
    await pageOwner.keyboard.press("End");
    await pageOwner.keyboard.type(" + edição colaborativa");
    await pageOwner.locator(".page-title-input").click();
    await expect(pageMember.locator(".block-editable").first()).toContainText("edição colaborativa", {
      timeout: 10_000,
    });

    // Comentários e reações
    await pageOwner.getByRole("button", { name: /Comentários/ }).click();
    const commentsOwner = pageOwner.getByRole("dialog", { name: "Comentários" });
    await commentsOwner.getByLabel("Novo comentário").fill("Comentário da equipe E2E");
    await commentsOwner.getByRole("button", { name: "Comentar" }).click();
    await expect(commentsOwner.getByText("Comentário da equipe E2E")).toBeVisible();
    await commentsOwner.getByRole("button", { name: "Reagir com 👍" }).first().click();
    await expect(commentsOwner.getByRole("button", { name: /👍 1/ })).toBeVisible();
    await commentsOwner.getByRole("button", { name: "Fechar" }).click();

    await pageMember.getByRole("button", { name: /Comentários/ }).click();
    const commentsMember = pageMember.getByRole("dialog", { name: "Comentários" });
    await expect(commentsMember.getByText("Comentário da equipe E2E")).toBeVisible();
    await commentsMember.getByRole("button", { name: "Fechar" }).click();

    // Fila offline: editar sem rede, reconectar e sincronizar
    await contextOwner.setOffline(true);
    const offlineBlock = pageOwner.locator(".block-editable").first();
    await offlineBlock.click();
    await pageOwner.keyboard.press("End");
    await pageOwner.keyboard.type(" [offline]");
    await pageOwner.locator(".page-title-input").click();
    await expect(pageOwner.getByText(/Você está offline|alteração\(ões\) pendente/)).toBeVisible();
    await contextOwner.setOffline(false);
    await pageOwner.getByRole("button", { name: /Sincronizar/ }).click();
    await expect(pageOwner.getByText("Fila sincronizada com sucesso.")).toBeVisible({ timeout: 10_000 });
    await expect(pageMember.locator(".block-editable").first()).toContainText("[offline]", { timeout: 10_000 });

    // Atualização de comentário resolvido aparece ao reabrir
    await pageOwner.getByRole("button", { name: /Comentários/ }).click();
    const commentsOwnerAgain = pageOwner.getByRole("dialog", { name: "Comentários" });
    await commentsOwnerAgain.getByRole("button", { name: "Resolver" }).click();
    await expect(commentsOwnerAgain.getByText("Nenhum comentário")).toBeVisible();
    await commentsOwnerAgain.getByRole("button", { name: "Fechar" }).click();

    await contextOwner.close();
    await contextMember.close();
    void apiPatch;
  });
});
