import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import type { FetchedImapMessage } from "../src/services/mailTransport";

const transport = vi.hoisted(() => ({
  verifyImapConnection: vi.fn(async () => undefined),
  verifySmtpConnection: vi.fn(async () => undefined),
  fetchImapInbox: vi.fn(async () => [] as FetchedImapMessage[]),
  sendImapMessage: vi.fn(async () => ({ messageId: "<sent@example.test>" })),
}));
vi.mock("../src/services/mailTransport", () => transport);

const SAMPLE_MESSAGES: FetchedImapMessage[] = [
  {
    uid: 1,
    messageId: "<welcome@example.test>",
    fromName: "Lume Team",
    fromEmail: "team@example.test",
    to: ["mail-owner@example.com"],
    cc: [],
    bcc: [],
    subject: "Welcome to Lume Mail",
    body: "Your IMAP mailbox is connected and syncing.",
    htmlBody:
      '<p>Your IMAP mailbox is <strong>connected</strong> and <a href="https://example.test/start" onclick="alert(1)">start here</a>.</p><script>alert("xss")</script>',
    snippet: "Your IMAP mailbox is connected and syncing.",
    sentAt: "2026-12-16T10:00:00.000Z",
    labels: ["inbox"],
    isRead: false,
    isStarred: false,
  },
  {
    uid: 2,
    messageId: "<roadmap@example.test>",
    fromName: "Product",
    fromEmail: "product@example.test",
    to: ["mail-owner@example.com"],
    cc: [],
    bcc: [],
    subject: "Quarterly roadmap review",
    body: "Can we review the roadmap on Friday at 2 PM?",
    snippet: "Can we review the roadmap on Friday at 2 PM?",
    sentAt: "2026-12-15T10:00:00.000Z",
    labels: ["inbox", "flagged"],
    isRead: false,
    isStarred: true,
  },
  {
    uid: 3,
    messageId: "<finance@example.test>",
    fromName: "Finance",
    fromEmail: "finance@example.test",
    to: ["mail-owner@example.com"],
    cc: [],
    bcc: [],
    subject: "Monthly team summary",
    body: "Here is the monthly summary for the team review.",
    snippet: "Here is the monthly summary for the team review.",
    sentAt: "2026-12-14T10:00:00.000Z",
    labels: ["inbox"],
    isRead: false,
    isStarred: false,
  },
];

let built: BuiltApp;
interface Session {
  cookie: string;
  csrf: string;
}
async function register(email: string): Promise<Session> {
  const r = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Mail User", password: "StrongPassword123" },
  });
  expect(r.statusCode, r.body).toBe(201);
  const sc = r.headers["set-cookie"];
  return {
    cookie: (Array.isArray(sc) ? sc[0]! : String(sc)).split(";")[0]!,
    csrf: (r.json() as { csrfToken: string }).csrfToken,
  };
}
const headers = (s: Session) => ({ cookie: s.cookie, "x-csrf-token": s.csrf });
const IMAP_PASSWORD = "app-password-secret-123";

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "mail-test-secret" }, memoryDb: true });
});
beforeEach(() => {
  transport.verifyImapConnection.mockReset().mockResolvedValue(undefined);
  transport.verifySmtpConnection.mockReset().mockResolvedValue(undefined);
  transport.fetchImapInbox.mockReset().mockResolvedValue(SAMPLE_MESSAGES);
  transport.sendImapMessage.mockReset().mockResolvedValue({ messageId: "<sent@example.test>" });
});
afterAll(async () => {
  await built.close();
});

describe("Lume Mail - IMAP/SMTP accounts, sync, folders, send, draft and trash", () => {
  it("connects a real IMAP/SMTP account, syncs inbox, searches, sends, saves draft, archives, deletes and restores", async () => {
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
      payload: {
        provider: "imap",
        email: "mail-owner@example.com",
        displayName: "Mail Owner",
        imapHost: "imap.example.test",
        imapPort: 993,
        imapSecure: true,
        smtpHost: "smtp.example.test",
        smtpPort: 465,
        smtpSecure: true,
        username: "mail-owner@example.com",
        password: IMAP_PASSWORD,
      },
    });
    expect(connect.statusCode, connect.body).toBe(201);
    expect(connect.body).not.toContain(IMAP_PASSWORD);
    expect(connect.body).not.toContain("passwordEnc");
    const account = (connect.json() as { account: { id: string; status: string; settings: Record<string, unknown> } })
      .account;
    expect(account.status).toBe("connected");
    expect(account.settings.imapHost).toBe("imap.example.test");
    expect(transport.verifyImapConnection).toHaveBeenCalledWith(
      expect.objectContaining({ host: "imap.example.test", port: 993, username: "mail-owner@example.com" }),
    );
    expect(transport.verifySmtpConnection).toHaveBeenCalledWith(
      expect.objectContaining({ host: "smtp.example.test", port: 465 }),
    );
    const stored = await built.ctx.db.query<{ settings: { passwordEnc: string } }>(
      "SELECT settings FROM mail_accounts WHERE id = $1",
      [account.id],
    );
    expect(stored.rows[0]!.settings.passwordEnc).not.toContain(IMAP_PASSWORD);
    expect(stored.rows[0]!.settings.passwordEnc.startsWith("enc:v1:")).toBe(true);

    const accountId = account.id;
    const sync = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/mail/accounts/${accountId}/sync`,
      headers: headers(owner),
      payload: {},
    });
    expect(sync.statusCode, sync.body).toBe(200);
    expect(sync.json()).toMatchObject({ synced: 3, provider: "imap" });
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
      messages: Array<{
        id: string;
        subject: string;
        body: string;
        bodyHtml?: string | null;
        isRead: boolean;
        isStarred: boolean;
      }>;
      folders: Record<string, { total: number; unread: number }>;
    };
    expect(inboxBody.messages).toHaveLength(3);
    expect(inboxBody.folders.inbox!.unread).toBe(3);
    const roadmap = inboxBody.messages.find((message) => message.subject === "Quarterly roadmap review");
    expect(roadmap?.isStarred).toBe(true);
    const first = inboxBody.messages.find((message) => message.subject === "Welcome to Lume Mail")!;
    expect(first.body).toBe("Your IMAP mailbox is connected and syncing.");
    expect(first.bodyHtml).toContain('href="https://example.test/start"');
    expect(first.bodyHtml).toContain("<strong>connected</strong>");
    expect(first.bodyHtml).not.toContain("<script");
    expect(first.bodyHtml).not.toContain("onclick");
    const search = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/mail/messages?folder=inbox&q=roadmap`,
      headers: { cookie: owner.cookie },
    });
    expect(search.statusCode, search.body).toBe(200);
    expect((search.json() as { messages: unknown[] }).messages).toHaveLength(1);

    const read = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspace.id}/mail/messages/${first.id}`,
      headers: headers(owner),
      payload: { isRead: true, isStarred: true, addLabels: ["important"] },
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
        cc: ["copy@example.com"],
        subject: "Send test",
        body: "Sent through SMTP",
        folder: "sent",
      },
    });
    expect(send.statusCode, send.body).toBe(201);
    expect(transport.sendImapMessage).toHaveBeenCalledTimes(1);
    expect(transport.sendImapMessage).toHaveBeenCalledWith(
      expect.objectContaining({ host: "smtp.example.test", port: 465, username: "mail-owner@example.com" }),
      expect.objectContaining({
        to: ["dest@example.com"],
        cc: ["copy@example.com"],
        subject: "Send test",
        body: "Sent through SMTP",
      }),
    );
    const sentId = (send.json() as { message: { id: string } }).message.id;
    const draft = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/mail/messages`,
      headers: headers(owner),
      payload: { accountId, to: ["dest@example.com"], subject: "Draft", body: "Saved draft", folder: "drafts" },
    });
    expect(draft.statusCode, draft.body).toBe(201);
    expect(transport.sendImapMessage).toHaveBeenCalledTimes(1);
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

    // Another user/tenant cannot see the messages or accounts.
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
    const deniedSync = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${iws.id}/mail/accounts/${accountId}/sync`,
      headers: headers(intruder),
      payload: {},
    });
    expect(deniedSync.statusCode).toBe(404);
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

  it("sends email from a button action through the connected IMAP/SMTP account", async () => {
    const owner = await register(`mail-button-${Date.now()}@example.com`);
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Mail Button" },
    });
    const workspace = (ws.json() as { workspace: { id: string } }).workspace;
    const connect = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/mail/accounts`,
      headers: headers(owner),
      payload: {
        provider: "imap",
        email: "sender@example.test",
        displayName: "Sender Name",
        imapHost: "imap.example.test",
        imapPort: 993,
        imapSecure: true,
        smtpHost: "smtp.example.test",
        smtpPort: 465,
        smtpSecure: true,
        username: "sender@example.test",
        password: IMAP_PASSWORD,
      },
    });
    expect(connect.statusCode, connect.body).toBe(201);
    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Mail button page" },
    });
    const pageId = (page.json() as { page: { id: string } }).page.id;
    const block = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: headers(owner),
      payload: {
        type: "button",
        richText: [{ text: "Send proposal" }],
        content: {
          actions: [
            {
              type: "define_variables",
              config: { variables: [{ name: "greeting", value: "Hi {{user.name}}" }] },
            },
            {
              type: "send_mail",
              config: {
                to: "client@example.com",
                cc: "copy@example.com",
                subject: "Proposal for {{page.title}}",
                message: "{{greeting}}, please review the proposal.",
                displayName: "Lume Team",
              },
            },
          ],
        },
      },
    });
    const blockId = (block.json() as { block: { id: string } }).block.id;
    const execute = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/buttons/${blockId}/execute`,
      headers: headers(owner),
      payload: {},
    });
    expect(execute.statusCode, execute.body).toBe(200);
    expect(transport.sendImapMessage).toHaveBeenCalledWith(
      expect.objectContaining({ host: "smtp.example.test", username: "sender@example.test" }),
      expect.objectContaining({
        fromName: "Lume Team",
        fromEmail: "sender@example.test",
        to: ["client@example.com"],
        cc: ["copy@example.com"],
        subject: "Proposal for Mail button page",
        body: "Hi Mail User, please review the proposal.",
      }),
    );
  });

  it("rejects invalid credentials without leaking the password and requires real server details", async () => {
    const owner = await register(`mail-invalid-${Date.now()}@example.com`);
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Invalid" },
    });
    const workspace = (ws.json() as { workspace: { id: string } }).workspace;
    transport.verifyImapConnection.mockRejectedValueOnce(new Error(`LOGIN failed for ${IMAP_PASSWORD}`));
    const failed = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/mail/accounts`,
      headers: headers(owner),
      payload: {
        provider: "imap",
        email: "mail-owner@example.com",
        imapHost: "imap.example.test",
        imapPort: 993,
        imapSecure: true,
        smtpHost: "smtp.example.test",
        smtpPort: 465,
        smtpSecure: true,
        password: IMAP_PASSWORD,
      },
    });
    expect(failed.statusCode, failed.body).toBe(400);
    expect(failed.body).toContain("Could not connect to the mail server");
    expect(failed.body).not.toContain(IMAP_PASSWORD);
    const accounts = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/mail/accounts`,
      headers: { cookie: owner.cookie },
    });
    expect((accounts.json() as { accounts: unknown[] }).accounts).toHaveLength(0);
  });
});
