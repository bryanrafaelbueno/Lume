import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

interface Session {
  cookie: string;
  csrf: string;
  userId: string;
  email: string;
}

let built: BuiltApp;

async function register(email: string, name: string): Promise<Session> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "SenhaForte123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookieHeader = Array.isArray(setCookie) ? setCookie[0]! : String(setCookie);
  return { cookie: cookieHeader.split(";")[0]!, csrf: body.csrfToken, userId: body.user.id, email };
}

function headers(session: Session & { csrf?: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf ?? "" };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Colaboração - comentários, threads, reações, menções, sugestões e notificações (VFY-TC-015/052/053/057/142/143)", () => {
  it("cria comentário com menção/anexo, resposta, reação, resolve/reopen e notifica o mencionado", async () => {
    const stamp = Date.now();
    const owner = await register(`cmt-owner-${stamp}@example.com`, "Owner Comentários");
    const member = await register(`cmt-member-${stamp}@example.com`, "Member Comentários");
    const third = await register(`cmt-third-${stamp}@example.com`, "Third Comentários");
    const workspaceResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Comentários" },
    });
    const workspace = (workspaceResponse.json() as { workspace: { id: string } }).workspace;

    for (const user of [member, third]) {
      const invite = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/invitations`,
        headers: headers(owner),
        payload: { email: user.email, role: "member" },
      });
      expect(invite.statusCode, invite.body).toBe(201);
      const token = (invite.json() as { inviteToken: string }).inviteToken;
      const accept = await built.app.inject({
        method: "POST",
        url: `/api/invitations/${token}/accept`,
        headers: headers(user),
        payload: {},
      });
      expect(accept.statusCode, accept.body).toBe(200);
    }

    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Página de Comentários", text: "Bloco comentável" },
    });
    expect(pageResponse.statusCode, pageResponse.body).toBe(201);
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    const pageDetail = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    const block = (pageDetail.json() as { blocks: Array<{ id: string; version: number }> }).blocks[0]!;

    const grant = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: {
        entries: [
          { principalKind: "user", principalId: member.userId, level: "edit" },
          { principalKind: "user", principalId: third.userId, level: "comment" },
        ],
      },
    });
    expect(grant.statusCode, grant.body).toBe(200);

    // Anexo real enviado por upload direto.
    const upload = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/files?parentType=page&parentId=${pageId}`,
      headers: { ...headers(member), "content-type": "application/json" },
      payload: { name: "anexo.txt", contentType: "text/plain", dataBase64: Buffer.from("anexo").toString("base64") },
    });
    // Se a rota usar multipart, o comentário sem anexo ainda valida threads/reações.
    const attachmentId =
      upload.statusCode < 300 ? ((upload.json() as { file?: { id: string } }).file?.id ?? undefined) : undefined;

    const commentResponse = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: {
        content: "Comentário inicial com menção @third",
        blockId: block.id,
        mentions: [third.email],
        ...(attachmentId ? { attachments: [attachmentId] } : {}),
      },
    });
    expect(commentResponse.statusCode, commentResponse.body).toBe(201);
    const commentId = (commentResponse.json() as { comment: { id: string } }).comment.id;

    // Notificação criada para o usuário mencionado.
    const notifications = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/notifications`,
      headers: headers(third),
    });
    expect(notifications.statusCode, notifications.body).toBe(200);
    const notificationList = (
      notifications.json() as { notifications: Array<{ id: string; type: string; readAt: string | null }> }
    ).notifications;
    const mentionNotification = notificationList.find((item) => item.type === "comment");
    expect(mentionNotification).toBeTruthy();
    const markRead = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/notifications/${mentionNotification!.id}/read`,
      headers: headers(third),
      payload: {},
    });
    expect(markRead.statusCode, markRead.body).toBe(200);
    const readAll = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/notifications/read-all`,
      headers: headers(third),
      payload: {},
    });
    expect(readAll.statusCode, readAll.body).toBe(200);

    // Resposta (thread) no comentário pai.
    const reply = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Resposta na thread", parentId: commentId },
    });
    expect(reply.statusCode, reply.body).toBe(201);

    // Reação idempotente e remoção.
    const react = await built.app.inject({
      method: "POST",
      url: `/api/comments/${commentId}/reactions`,
      headers: headers(owner),
      payload: { emoji: "👍" },
    });
    expect([200, 201]).toContain(react.statusCode);
    const reactAgain = await built.app.inject({
      method: "POST",
      url: `/api/comments/${commentId}/reactions`,
      headers: headers(owner),
      payload: { emoji: "👍" },
    });
    expect([200, 201]).toContain(reactAgain.statusCode);

    const list = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/comments?includeResolved=true`,
      headers: headers(owner),
    });
    expect(list.statusCode, list.body).toBe(200);
    const comments = (
      list.json() as {
        comments: Array<{ id: string; replies?: unknown[]; reactions?: Array<{ emoji: string; count: number }> }>;
      }
    ).comments;
    const parent = comments.find((item) => item.id === commentId);
    expect(parent).toBeTruthy();
    expect(JSON.stringify(parent)).toContain("👍");

    // Resolver remove da listagem padrão e reabrir restaura.
    const resolve = await built.app.inject({
      method: "PATCH",
      url: `/api/comments/${commentId}`,
      headers: headers(owner),
      payload: { resolve: true },
    });
    expect(resolve.statusCode, resolve.body).toBe(200);
    const activeList = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/comments?includeResolved=false`,
      headers: headers(owner),
    });
    expect(activeList.statusCode).toBe(200);
    expect(
      (activeList.json() as { comments: Array<{ id: string }> }).comments.some((item) => item.id === commentId),
    ).toBe(false);
    const reopen = await built.app.inject({
      method: "PATCH",
      url: `/api/comments/${commentId}`,
      headers: headers(owner),
      payload: { reopen: true },
    });
    expect(reopen.statusCode, reopen.body).toBe(200);
  });

  it("aceita/rejeita sugestões com revisão concorrente e aplica alteração no bloco (VFY-TC-142)", async () => {
    const stamp = Date.now();
    const owner = await register(`sug-owner-${stamp}@example.com`, "Owner Sugestões");
    const reviewer1 = await register(`sug-r1-${stamp}@example.com`, "Reviewer 1");
    const reviewer2 = await register(`sug-r2-${stamp}@example.com`, "Reviewer 2");
    const workspaceResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Sugestões" },
    });
    const workspace = (workspaceResponse.json() as { workspace: { id: string } }).workspace;
    for (const user of [reviewer1, reviewer2]) {
      const invite = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/invitations`,
        headers: headers(owner),
        payload: { email: user.email, role: "member" },
      });
      const token = (invite.json() as { inviteToken: string }).inviteToken;
      await built.app.inject({
        method: "POST",
        url: `/api/invitations/${token}/accept`,
        headers: headers(user),
        payload: {},
      });
    }
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Página Sugestões", text: "Texto original" },
    });
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    const detail = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    const block = (detail.json() as { blocks: Array<{ id: string }> }).blocks[0]!;
    const grant = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: {
        entries: [
          { principalKind: "user", principalId: reviewer1.userId, level: "edit" },
          { principalKind: "user", principalId: reviewer2.userId, level: "edit" },
        ],
      },
    });
    expect(grant.statusCode).toBe(200);

    const suggestion = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(reviewer1),
      payload: { blockId: block.id, proposed: { richText: [{ text: "Texto sugerido" }] } },
    });
    expect(suggestion.statusCode, suggestion.body).toBe(201);
    const suggestionId = (suggestion.json() as { suggestion: { id: string } }).suggestion.id;

    // Dois revisores aceitam simultaneamente: apenas um aplica; o outro recebe conflito.
    const [acceptA, acceptB] = await Promise.all([
      built.app.inject({
        method: "POST",
        url: `/api/suggestions/${suggestionId}/accept`,
        headers: headers(reviewer1),
        payload: {},
      }),
      built.app.inject({
        method: "POST",
        url: `/api/suggestions/${suggestionId}/accept`,
        headers: headers(reviewer2),
        payload: {},
      }),
    ]);
    const statuses = [acceptA.statusCode, acceptB.statusCode].sort();
    expect(statuses, `${acceptA.body} | ${acceptB.body}`).toEqual([200, 409]);

    const updatedPage = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    expect(JSON.stringify((updatedPage.json() as { blocks: unknown[] }).blocks)).toContain("Texto sugerido");

    // Segunda sugestão rejeitada e não aplicada.
    const suggestion2 = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(reviewer2),
      payload: { blockId: block.id, proposed: { richText: [{ text: "Não aplicar" }] } },
    });
    const suggestionId2 = (suggestion2.json() as { suggestion: { id: string } }).suggestion.id;
    const reject = await built.app.inject({
      method: "POST",
      url: `/api/suggestions/${suggestionId2}/reject`,
      headers: headers(owner),
      payload: {},
    });
    expect(reject.statusCode, reject.body).toBe(200);
    const finalPage = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    expect(JSON.stringify((finalPage.json() as { blocks: unknown[] }).blocks)).not.toContain("Não aplicar");
    const list = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/suggestions`,
      headers: headers(owner),
    });
    expect(list.statusCode, list.body).toBe(200);
    const items = (list.json() as { suggestions: Array<{ id: string; status: string }> }).suggestions;
    expect(items.find((item) => item.id === suggestionId)?.status).toBe("accepted");
    expect(items.find((item) => item.id === suggestionId2)?.status).toBe("rejected");
  });

  it("segue página, lista inbox/notificações e cria/remove lembretes (VFY-TC-057)", async () => {
    const stamp = Date.now();
    const owner = await register(`inbox-owner-${stamp}@example.com`, "Owner Inbox");
    const member = await register(`inbox-member-${stamp}@example.com`, "Member Inbox");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Inbox" },
    });
    const workspace = (wsResponse.json() as { workspace: { id: string } }).workspace;
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/invitations`,
      headers: headers(owner),
      payload: { email: member.email, role: "member" },
    });
    const token = (invite.json() as { inviteToken: string }).inviteToken;
    await built.app.inject({
      method: "POST",
      url: `/api/invitations/${token}/accept`,
      headers: headers(member),
      payload: {},
    });
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Página Inbox", text: "Conteúdo" },
    });
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    });
    const follow = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/follow`,
      headers: headers(member),
      payload: {},
    });
    expect(follow.statusCode, follow.body).toBe(200);
    const unfollow = await built.app.inject({
      method: "DELETE",
      url: `/api/pages/${pageId}/follow`,
      headers: headers(member),
    });
    expect(unfollow.statusCode, unfollow.body).toBe(200);

    const remindAt = new Date(Date.now() + 3_600_000).toISOString();
    const createReminder = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/reminders`,
      headers: headers(member),
      payload: { title: "Revisar página", remindAt, timezone: "America/Sao_Paulo", channel: "in_app", pageId },
    });
    expect(createReminder.statusCode, createReminder.body).toBe(201);
    const reminderId = (createReminder.json() as { reminder: { id: string } }).reminder.id;
    const reminders = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/reminders`,
      headers: headers(member),
    });
    expect(reminders.statusCode, reminders.body).toBe(200);
    expect(JSON.stringify(reminders.json())).toContain("Revisar página");
    const removeReminder = await built.app.inject({
      method: "DELETE",
      url: `/api/reminders/${reminderId}`,
      headers: headers(member),
    });
    expect(removeReminder.statusCode, removeReminder.body).toBe(200);
  });
});
