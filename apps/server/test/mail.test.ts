import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
interface Session {
  cookie: string;
  csrf: string;
}
async function register(email: string): Promise<Session> {
  const r = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Mail User", password: "SenhaForte123" },
  });
  expect(r.statusCode, r.body).toBe(201);
  const sc = r.headers["set-cookie"];
  return {
    cookie: (Array.isArray(sc) ? sc[0]! : String(sc)).split(";")[0]!,
    csrf: (r.json() as { csrfToken: string }).csrfToken,
  };
}
const headers = (s: Session) => ({ cookie: s.cookie, "x-csrf-token": s.csrf });
beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "mail-test-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Lume Mail standalone (FUN-095) — conta, sync sandbox, pastas, envio, rascunho e lixeira", () => {
  it("conecta Gmail sandbox, sincroniza caixa, busca, envia, salva rascunho, arquiva, exclui e restaura", async () => {
    const owner = await register(`mail-${Date.now()}@example.com`);
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Mail" },
    });
    const workspace = (ws.json() as { workspace: { id: string } }).workspace;

    const empty = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/mail/accounts`,
      headers: { cookie: owner.cookie },
    });
    expect(empty.statusCode, empty.body).toBe(200);
    expect((empty.json() as { accounts: unknown[]; standalone: boolean }).accounts).toHaveLength(0);
    expect((empty.json() as { standalone: boolean }).standalone).toBe(true);

    const connect = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/mail/accounts`,
      headers: headers(owner),
      payload: { provider: "gmail", email: "mail-owner@example.com", displayName: "Mail Owner", sandbox: true },
    });
    expect(connect.statusCode, connect.body).toBe(201);
    const accountId = (connect.json() as { account: { id: string } }).account.id;

    const sync = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/mail/accounts/${accountId}/sync`,
      headers: headers(owner),
      payload: {},
    });
    expect(sync.statusCode, sync.body).toBe(200);
    expect((sync.json() as { synced: number }).synced).toBeGreaterThanOrEqual(3);
    const syncAgain = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/mail/accounts/${accountId}/sync`,
      headers: headers(owner),
      payload: {},
    });
    expect((syncAgain.json() as { synced: number }).synced).toBe(0);

    const inbox = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/mail/messages?folder=inbox`,
      headers: { cookie: owner.cookie },
    });
    expect(inbox.statusCode, inbox.body).toBe(200);
    const inboxBody = inbox.json() as {
      messages: Array<{ id: string; subject: string; isRead: boolean }>;
      folders: Record<string, { total: number; unread: number }>;
    };
    expect(inboxBody.messages.length).toBeGreaterThanOrEqual(3);
    expect(inboxBody.folders.inbox!.unread).toBeGreaterThanOrEqual(3);
    const first = inboxBody.messages[0]!;
    const search = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/mail/messages?folder=inbox&q=roadmap`,
      headers: { cookie: owner.cookie },
    });
    expect((search.json() as { messages: unknown[] }).messages.length).toBe(1);

    const read = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspace.id}/mail/messages/${first.id}`,
      headers: headers(owner),
      payload: { isRead: true, isStarred: true, addLabels: ["importante"] },
    });
    expect(read.statusCode, read.body).toBe(200);
    expect((read.json() as { message: { isRead: boolean; isStarred: boolean } }).message).toMatchObject({
      isRead: true,
      isStarred: true,
    });

    const send = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/mail/messages`,
      headers: headers(owner),
      payload: {
        accountId,
        to: ["dest@example.com"],
        subject: "Teste envio",
        body: "Corpo do e-mail standalone",
        folder: "sent",
      },
    });
    expect(send.statusCode, send.body).toBe(201);
    const sentId = (send.json() as { message: { id: string } }).message.id;
    const draft = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/mail/messages`,
      headers: headers(owner),
      payload: { accountId, to: ["dest@example.com"], subject: "Rascunho", body: "Rascunho salvo", folder: "drafts" },
    });
    expect(draft.statusCode, draft.body).toBe(201);
    const sentList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/mail/messages?folder=sent`,
      headers: { cookie: owner.cookie },
    });
    expect((sentList.json() as { messages: Array<{ id: string }> }).messages.some((m) => m.id === sentId)).toBe(true);

    const archive = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspace.id}/mail/messages/${first.id}`,
      headers: headers(owner),
      payload: { folder: "archive" },
    });
    expect(archive.statusCode).toBe(200);
    const deleteTrash = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspace.id}/mail/messages/${first.id}`,
      headers: headers(owner),
    });
    expect(deleteTrash.statusCode).toBe(200);
    expect((deleteTrash.json() as { permanent: boolean }).permanent).toBe(false);
    const restore = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/mail/messages/${first.id}/restore`,
      headers: headers(owner),
      payload: {},
    });
    expect(restore.statusCode, restore.body).toBe(200);
    const deleteTrashAgain = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspace.id}/mail/messages/${first.id}`,
      headers: headers(owner),
    });
    expect((deleteTrashAgain.json() as { permanent: boolean }).permanent).toBe(false);
    const purge = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspace.id}/mail/messages/${first.id}`,
      headers: headers(owner),
    });
    expect(purge.statusCode, purge.body).toBe(200);
    expect((purge.json() as { permanent: boolean }).permanent).toBe(true);

    // Outro usuário/tenant não enxerga as mensagens nem contas.
    const intruder = await register(`mail-intruder-${Date.now()}@example.com`);
    const intruderWs = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(intruder),
      payload: { name: "WS Intruder" },
    });
    const iws = (intruderWs.json() as { workspace: { id: string } }).workspace;
    const denied = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${iws.id}/mail/messages?folder=inbox`,
      headers: { cookie: intruder.cookie },
    });
    expect(denied.statusCode).toBe(200);
    expect((denied.json() as { messages: unknown[] }).messages).toHaveLength(0);
    const deniedPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${iws.id}/mail/messages/${sentId}`,
      headers: headers(intruder),
      payload: { isRead: true },
    });
    expect(deniedPatch.statusCode).toBe(404);

    const disconnect = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspace.id}/mail/accounts/${accountId}`,
      headers: headers(owner),
    });
    expect(disconnect.statusCode, disconnect.body).toBe(200);
    const afterDisconnect = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/mail/messages?folder=inbox`,
      headers: { cookie: owner.cookie },
    });
    expect((afterDisconnect.json() as { messages: unknown[] }).messages).toHaveLength(0);
  });
});
