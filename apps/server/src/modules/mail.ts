import { lookup } from "node:dns/promises";
import net from "node:net";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId, sha256 } from "../lib/ids";
import { decodeMailBody, encodeMailBody, htmlToText } from "../lib/mailBody";
import { decryptSecret, encryptSecret } from "../lib/secrets";
import { googleAccessTokenForUser, revokeGoogleTokens } from "../services/googleOAuth";
import {
  fetchImapInbox,
  type MailServerConfig,
  sendImapMessage,
  verifyImapConnection,
  verifySmtpConnection,
} from "../services/mailTransport";

interface MailSettings {
  oauth?: boolean;
  imapHost?: string;
  imapPort?: number;
  imapSecure?: boolean;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  username?: string;
  passwordEnc?: string;
}

interface AccountRow {
  id: string;
  workspace_id: string;
  user_id: string;
  provider: string;
  email: string;
  display_name: string;
  status: string;
  settings: MailSettings;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  workspace_id: string;
  account_id: string;
  user_id: string;
  thread_id: string;
  folder: string;
  direction: string;
  from_email: string;
  from_name: string;
  to_emails: string[];
  cc_emails: string[];
  bcc_emails: string[];
  subject: string;
  body: string;
  snippet: string;
  is_read: boolean;
  is_starred: boolean;
  labels: string[];
  has_attachments: boolean;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const accountJson = (row: AccountRow) => {
  const settings = row.settings ?? {};
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    provider: row.provider,
    email: row.email,
    displayName: row.display_name,
    status: row.status,
    settings:
      row.provider === "imap"
        ? {
            imapHost: settings.imapHost,
            imapPort: settings.imapPort,
            imapSecure: settings.imapSecure,
            smtpHost: settings.smtpHost,
            smtpPort: settings.smtpPort,
            smtpSecure: settings.smtpSecure,
            username: settings.username,
          }
        : { oauth: Boolean(settings.oauth) },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const messageJson = (row: MessageRow) => {
  const body = decodeMailBody(row.body);
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    accountId: row.account_id,
    threadId: row.thread_id,
    folder: row.folder,
    direction: row.direction,
    from: { email: row.from_email, name: row.from_name },
    to: row.to_emails,
    cc: row.cc_emails,
    bcc: row.bcc_emails,
    subject: row.subject,
    body: body.text,
    bodyHtml: body.html,
    snippet: row.snippet,
    isRead: row.is_read,
    isStarred: row.is_starred,
    labels: row.labels,
    hasAttachments: row.has_attachments,
    sentAt: row.sent_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

function cleanTransportError(error: unknown, password?: string): string {
  let message = error instanceof Error ? error.message : String(error);
  if (password) message = message.split(password).join("[redacted]");
  return message.replace(/\s+/g, " ").trim().slice(0, 300);
}

function imapServerConfigs(
  settings: MailSettings,
  password: string,
): { imap: MailServerConfig; smtp: MailServerConfig } {
  if (!settings.imapHost || !settings.imapPort || !settings.smtpHost || !settings.smtpPort || !settings.username) {
    throw errors.validation("IMAP account settings are incomplete. Disconnect and connect the account again.");
  }
  return {
    imap: {
      host: settings.imapHost,
      port: settings.imapPort,
      secure: settings.imapSecure !== false,
      username: settings.username,
      password,
    },
    smtp: {
      host: settings.smtpHost,
      port: settings.smtpPort,
      secure: settings.smtpSecure !== false,
      username: settings.username,
      password,
    },
  };
}

function decodeGmailPayload(payload: unknown): { text: string; html: string } {
  let text = "";
  let html = "";
  const walk = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const node = value as {
      mimeType?: string;
      body?: { data?: string };
      parts?: unknown[];
    };
    const mime = String(node.mimeType ?? "").toLowerCase();
    if (mime === "text/plain" && node.body?.data && !text) {
      text = Buffer.from(node.body.data, "base64url").toString("utf8");
    }
    if (mime === "text/html" && node.body?.data && !html) {
      html = Buffer.from(node.body.data, "base64url").toString("utf8");
    }
    for (const part of node.parts ?? []) walk(part);
  };
  walk(payload);
  if (!text && html) text = htmlToText(html);
  return { text: text.trim(), html: html.trim() };
}

function parseAddressHeader(value: string): { name: string; email: string } {
  const match = /^(.*)<([^>]+)>$/.exec(value.trim());
  if (match) return { name: (match[1] ?? "").trim().replace(/^"|"$/g, ""), email: (match[2] ?? "").trim() };
  return { name: "", email: value.trim() };
}

function isPrivateAddress(address: string): boolean {
  if (address === "::1" || address === "::") return true;
  const lower = address.toLowerCase();
  if (
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("fe8") ||
    lower.startsWith("fe9") ||
    lower.startsWith("fea") ||
    lower.startsWith("feb")
  ) {
    return true;
  }
  if (lower.startsWith("::ffff:")) return isPrivateAddress(lower.slice(7));
  if (net.isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number);
    if (a === undefined || b === undefined) return false;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  return false;
}

async function assertAllowedMailHost(host: string, allowPrivate: boolean): Promise<void> {
  if (allowPrivate) return;
  const name = host.trim().toLowerCase().replace(/\.$/, "");
  if (name === "localhost" || name.endsWith(".localhost") || name.endsWith(".local") || name.endsWith(".internal")) {
    throw errors.validation("Mail servers on private or local networks are not allowed.");
  }
  if (net.isIP(name)) {
    if (isPrivateAddress(name)) {
      throw errors.validation("Mail servers on private or local networks are not allowed.");
    }
    return;
  }
  try {
    const resolved = await lookup(name, { all: true, verbatim: true });
    if (resolved.some((entry) => isPrivateAddress(entry.address))) {
      throw errors.validation("Mail servers on private or local networks are not allowed.");
    }
  } catch (caught) {
    if (caught instanceof Error && caught.name === "AppError") throw caught;
    // Unresolvable hosts fail during the real connection check below.
  }
}

export function registerMailRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  const accountForUser = async (wid: string, accountId: string, userId: string): Promise<AccountRow> => {
    const row = await db.query<AccountRow>(
      "SELECT * FROM mail_accounts WHERE id = $1 AND workspace_id = $2 AND user_id = $3",
      [accountId, wid, userId],
    );
    if (!row.rows[0]) throw errors.notFound("Email account not found");
    return row.rows[0];
  };

  app.get("/api/workspaces/:wid/mail/accounts", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<AccountRow>(
      "SELECT * FROM mail_accounts WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at ASC",
      [wid, auth.userId],
    );
    return { accounts: rows.rows.map(accountJson), standalone: true };
  });

  app.post("/api/workspaces/:wid/mail/accounts", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const input = z
      .object({
        provider: z.enum(["gmail", "imap"]).default("imap"),
        email: z.string().email().max(200),
        displayName: z.string().trim().max(120).default(""),
        imapHost: z.string().trim().min(1).max(255),
        imapPort: z.coerce.number().int().min(1).max(65535).default(993),
        imapSecure: z.boolean().default(true),
        smtpHost: z.string().trim().min(1).max(255),
        smtpPort: z.coerce.number().int().min(1).max(65535).default(465),
        smtpSecure: z.boolean().default(true),
        username: z.string().trim().max(200).optional(),
        password: z.string().min(1).max(500),
      })
      .parse(request.body);
    if (input.provider === "gmail") {
      throw errors.validation("Gmail accounts connect through Google OAuth, not with a password.");
    }
    const email = input.email.toLowerCase();
    const username = input.username?.trim() || email;
    await Promise.all([
      assertAllowedMailHost(input.imapHost, config.allowPrivateWebhooks),
      assertAllowedMailHost(input.smtpHost, config.allowPrivateWebhooks),
    ]);
    const imapServer = {
      host: input.imapHost,
      port: input.imapPort,
      secure: input.imapSecure,
      username,
      password: input.password,
    };
    const smtpServer = {
      host: input.smtpHost,
      port: input.smtpPort,
      secure: input.smtpSecure,
      username,
      password: input.password,
    };
    try {
      await Promise.all([verifyImapConnection(imapServer), verifySmtpConnection(smtpServer)]);
    } catch (caught) {
      throw errors.validation(`Could not connect to the mail server: ${cleanTransportError(caught, input.password)}`);
    }
    const settings: MailSettings = {
      imapHost: input.imapHost,
      imapPort: input.imapPort,
      imapSecure: input.imapSecure,
      smtpHost: input.smtpHost,
      smtpPort: input.smtpPort,
      smtpSecure: input.smtpSecure,
      username,
      passwordEnc: encryptSecret(config.signingSecret, input.password),
    };
    const existing = await db.query<AccountRow>(
      "SELECT * FROM mail_accounts WHERE workspace_id = $1 AND user_id = $2 AND provider = 'imap' AND email = $3",
      [wid, auth.userId, email],
    );
    let account: AccountRow;
    if (existing.rows[0]) {
      const updated = await db.query<AccountRow>(
        `UPDATE mail_accounts
         SET display_name = $2, status = 'connected', settings = $3::jsonb, updated_at = now()
         WHERE id = $1 RETURNING *`,
        [existing.rows[0].id, input.displayName || email.split("@")[0]!, JSON.stringify(settings)],
      );
      account = updated.rows[0]!;
    } else {
      const id = newId("mal");
      const inserted = await db.query<AccountRow>(
        `INSERT INTO mail_accounts (id, workspace_id, user_id, provider, email, display_name, status, settings)
         VALUES ($1,$2,$3,'imap',$4,$5,'connected',$6::jsonb) RETURNING *`,
        [id, wid, auth.userId, email, input.displayName || email.split("@")[0]!, JSON.stringify(settings)],
      );
      account = inserted.rows[0]!;
    }
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "mail.account_connected",
      resourceType: "mail_account",
      resourceId: account.id,
      metadata: { provider: "imap", host: input.imapHost },
    });
    reply.code(existing.rows[0] ? 200 : 201);
    return { account: accountJson(account) };
  });

  app.delete("/api/workspaces/:wid/mail/accounts/:accountId", async (request) => {
    const { wid, accountId } = z.object({ wid: z.string(), accountId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const account = await accountForUser(wid, accountId, auth.userId);
    let oauthRevoked = false;
    if (account.provider === "gmail") {
      const connections = await db.query<{
        id: string;
        access_token_enc: string | null;
        refresh_token_enc: string | null;
      }>(
        "SELECT id, access_token_enc, refresh_token_enc FROM oauth_connections WHERE workspace_id = $1 AND user_id = $2 AND provider = 'google'",
        [wid, auth.userId],
      );
      for (const connection of connections.rows) {
        await revokeGoogleTokens(config, {
          accessTokenEnc: connection.access_token_enc,
          refreshTokenEnc: connection.refresh_token_enc,
        });
        await db.query("DELETE FROM oauth_connections WHERE id = $1", [connection.id]);
        oauthRevoked = true;
      }
    }
    await db.query("DELETE FROM mail_accounts WHERE id = $1 AND workspace_id = $2 AND user_id = $3", [
      accountId,
      wid,
      auth.userId,
    ]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "mail.account_disconnected",
      resourceType: "mail_account",
      resourceId: accountId,
      metadata: { provider: account.provider, oauthRevoked },
    });
    return { ok: true, oauthRevoked };
  });

  app.post("/api/workspaces/:wid/mail/accounts/:accountId/sync", async (request) => {
    const { wid, accountId } = z.object({ wid: z.string(), accountId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const account = await accountForUser(wid, accountId, auth.userId);
    if (account.provider === "gmail") {
      const token = await googleAccessTokenForUser(db, config, wid, auth.userId).catch(() => null);
      if (!token) {
        await db.query("UPDATE mail_accounts SET status = 'error', updated_at = now() WHERE id = $1", [accountId]);
        throw errors.conflict("Connect your Google account first to sync Gmail.");
      }
      try {
        const base = config.googleGmailApiUrl.replace(/\/+$/, "");
        const listResponse = await fetch(
          `${base}/users/me/messages?maxResults=20&q=${encodeURIComponent("in:inbox")}`,
          {
            headers: { authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (!listResponse.ok) throw new Error(`Gmail API returned HTTP ${listResponse.status}`);
        const list = (await listResponse.json()) as { messages?: Array<{ id?: string }> };
        let insertedLive = 0;
        for (const item of (list.messages ?? []).slice(0, 20)) {
          if (!item.id) continue;
          const messageResponse = await fetch(`${base}/users/me/messages/${encodeURIComponent(item.id)}?format=full`, {
            headers: { authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(15_000),
          });
          if (!messageResponse.ok) continue;
          const message = (await messageResponse.json()) as {
            id?: string;
            threadId?: string;
            snippet?: string;
            labelIds?: string[];
            payload?: { headers?: Array<{ name?: string; value?: string }>; body?: { data?: string } };
          };
          if (!message.id) continue;
          const headers = new Map(
            (message.payload?.headers ?? []).map((header) => [
              String(header.name ?? "").toLowerCase(),
              String(header.value ?? ""),
            ]),
          );
          const from = parseAddressHeader(headers.get("from") ?? "");
          const to = (headers.get("to") ?? account.email)
            .split(",")
            .map((value) => parseAddressHeader(value).email)
            .filter(Boolean);
          const subject = headers.get("subject") ?? "(no subject)";
          const decoded = decodeGmailPayload(message.payload);
          const bodyText = (decoded.text || message.snippet || "").trim();
          const storedBody = encodeMailBody(bodyText, decoded.html || undefined);
          const snippet = (bodyText || message.snippet || "").replace(/\s+/g, " ").slice(0, 180);
          const sentAt = headers.get("date") ? new Date(headers.get("date")!) : null;
          const result = await db.query(
            `INSERT INTO mail_messages (id, workspace_id, account_id, user_id, thread_id, folder, direction, from_email, from_name, to_emails, subject, body, snippet, labels, sent_at)
             VALUES ($1,$2,$3,$4,$5,'inbox','inbound',$6,$7,$8::jsonb,$9,$10,$11,$12::jsonb,$13)
             ON CONFLICT (id) DO UPDATE SET
               body = EXCLUDED.body, snippet = EXCLUDED.snippet, subject = EXCLUDED.subject,
               from_email = EXCLUDED.from_email, from_name = EXCLUDED.from_name, to_emails = EXCLUDED.to_emails,
               labels = EXCLUDED.labels, sent_at = COALESCE(EXCLUDED.sent_at, mail_messages.sent_at), updated_at = now()
             WHERE mail_messages.body IS DISTINCT FROM EXCLUDED.body
                OR mail_messages.subject IS DISTINCT FROM EXCLUDED.subject
                OR mail_messages.snippet IS DISTINCT FROM EXCLUDED.snippet`,
            [
              `gml_${message.id}`,
              wid,
              accountId,
              auth.userId,
              message.threadId ?? message.id,
              from.email,
              from.name,
              JSON.stringify(to),
              subject,
              storedBody,
              snippet,
              JSON.stringify((message.labelIds ?? []).map((label) => label.toLowerCase())),
              sentAt && !Number.isNaN(sentAt.getTime()) ? sentAt.toISOString() : null,
            ],
          );
          if (result.rowCount) insertedLive += 1;
        }
        await db.query("UPDATE mail_accounts SET status = 'connected', updated_at = now() WHERE id = $1", [accountId]);
        return { synced: insertedLive, provider: "gmail" };
      } catch (caught) {
        await db.query("UPDATE mail_accounts SET status = 'error', updated_at = now() WHERE id = $1", [accountId]);
        throw errors.validation(`Gmail sync failed: ${cleanTransportError(caught)}`);
      }
    }
    if (account.provider !== "imap") throw errors.validation("Unsupported mail provider.");
    const settings = account.settings ?? {};
    if (!settings.passwordEnc) {
      throw errors.validation("IMAP credentials are missing. Disconnect and connect the account again.");
    }
    let password = "";
    let inserted = 0;
    try {
      password = decryptSecret(config.signingSecret, settings.passwordEnc);
      const servers = imapServerConfigs(settings, password);
      await assertAllowedMailHost(servers.imap.host, config.allowPrivateWebhooks);
      const fetched = await fetchImapInbox(servers.imap, 20);
      for (const item of fetched) {
        const stable = item.messageId ?? `uid:${item.uid}`;
        const id = `imap_${sha256(`${account.id}:${stable}`).slice(0, 32)}`;
        const storedBody = encodeMailBody(item.body, item.htmlBody);
        const result = await db.query(
          `INSERT INTO mail_messages
             (id, workspace_id, account_id, user_id, thread_id, folder, direction, from_email, from_name,
              to_emails, cc_emails, bcc_emails, subject, body, snippet, labels, is_read, is_starred, sent_at)
           VALUES ($1,$2,$3,$4,$5,'inbox','inbound',$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12,$13,$14::jsonb,$15,$16,$17)
           ON CONFLICT (id) DO UPDATE SET
             body = EXCLUDED.body, snippet = EXCLUDED.snippet, subject = EXCLUDED.subject,
             from_email = EXCLUDED.from_email, from_name = EXCLUDED.from_name,
             to_emails = EXCLUDED.to_emails, cc_emails = EXCLUDED.cc_emails, bcc_emails = EXCLUDED.bcc_emails,
             labels = EXCLUDED.labels, updated_at = now()
           WHERE mail_messages.body IS DISTINCT FROM EXCLUDED.body
              OR mail_messages.subject IS DISTINCT FROM EXCLUDED.subject
              OR mail_messages.snippet IS DISTINCT FROM EXCLUDED.snippet`,
          [
            id,
            wid,
            accountId,
            auth.userId,
            item.messageId ?? id,
            item.fromEmail,
            item.fromName,
            JSON.stringify(item.to),
            JSON.stringify(item.cc),
            JSON.stringify(item.bcc),
            item.subject,
            storedBody,
            item.snippet,
            JSON.stringify(item.labels),
            item.isRead,
            item.isStarred,
            item.sentAt,
          ],
        );
        if (result.rowCount) inserted += 1;
      }
      await db.query("UPDATE mail_accounts SET status = 'connected', updated_at = now() WHERE id = $1", [accountId]);
    } catch (caught) {
      await db.query("UPDATE mail_accounts SET status = 'error', updated_at = now() WHERE id = $1", [accountId]);
      if (caught instanceof Error && caught.name === "AppError") throw caught;
      throw errors.validation(`IMAP sync failed: ${cleanTransportError(caught, password)}`);
    }
    return { synced: inserted, provider: "imap" };
  });

  app.get("/api/workspaces/:wid/mail/messages", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const query = z
      .object({
        folder: z.enum(["inbox", "sent", "drafts", "archive", "trash"]).default("inbox"),
        q: z.string().max(200).optional(),
        label: z.string().max(60).optional(),
        accountId: z.string().optional(),
        starred: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query);
    const params: unknown[] = [wid, auth.userId, query.folder];
    let where = "workspace_id = $1 AND user_id = $2 AND folder = $3 AND deleted_at IS NULL";
    if (query.accountId) {
      params.push(query.accountId);
      where += ` AND account_id = $${params.length}`;
    }
    if (query.q?.trim()) {
      params.push(`%${query.q.trim()}%`);
      where += ` AND (subject ILIKE $${params.length} OR body ILIKE $${params.length} OR from_email ILIKE $${params.length} OR from_name ILIKE $${params.length})`;
    }
    if (query.label?.trim()) {
      params.push(JSON.stringify([query.label.trim()]));
      where += ` AND labels @> $${params.length}::jsonb`;
    }
    if (query.starred === "true" || query.starred === "1") where += " AND is_starred = true";
    params.push(query.limit);
    const rows = await db.query<MessageRow>(
      `SELECT * FROM mail_messages WHERE ${where} ORDER BY COALESCE(sent_at, updated_at) DESC LIMIT $${params.length}`,
      params,
    );
    const counts = await db.query<{ folder: string; count: string; unread: string }>(
      `SELECT folder, count(*)::text AS count, count(*) FILTER (WHERE NOT is_read)::text AS unread
       FROM mail_messages WHERE workspace_id = $1 AND user_id = $2 AND deleted_at IS NULL GROUP BY folder`,
      [wid, auth.userId],
    );
    const folders: Record<string, { total: number; unread: number }> = {
      inbox: { total: 0, unread: 0 },
      sent: { total: 0, unread: 0 },
      drafts: { total: 0, unread: 0 },
      archive: { total: 0, unread: 0 },
      trash: { total: 0, unread: 0 },
    };
    for (const row of counts.rows) {
      folders[row.folder] = { total: Number(row.count), unread: Number(row.unread) };
    }
    return { messages: rows.rows.map(messageJson), folders };
  });

  app.post("/api/workspaces/:wid/mail/messages/:messageId/refresh", async (request) => {
    const { wid, messageId } = z.object({ wid: z.string(), messageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const current = await db.query<MessageRow>(
      "SELECT * FROM mail_messages WHERE id = $1 AND workspace_id = $2 AND user_id = $3 AND deleted_at IS NULL",
      [messageId, wid, auth.userId],
    );
    const row = current.rows[0];
    if (!row) throw errors.notFound("Message not found");
    if (!row.id.startsWith("gml_")) return { message: messageJson(row) };
    const account = await accountForUser(wid, row.account_id, auth.userId);
    if (account.provider !== "gmail") return { message: messageJson(row) };
    const token = await googleAccessTokenForUser(db, config, wid, auth.userId).catch(() => null);
    if (!token) return { message: messageJson(row) };
    const base = config.googleGmailApiUrl.replace(/\/+$/, "");
    const gmailId = row.id.slice("gml_".length);
    try {
      const response = await fetch(`${base}/users/me/messages/${encodeURIComponent(gmailId)}?format=full`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) return { message: messageJson(row) };
      const gmailMessage = (await response.json()) as { payload?: unknown };
      const decoded = decodeGmailPayload(gmailMessage.payload);
      if (!decoded.html) return { message: messageJson(row) };
      const bodyText = (decoded.text || row.snippet || "").trim();
      const storedBody = encodeMailBody(bodyText, decoded.html);
      const updated = await db.query<MessageRow>(
        "UPDATE mail_messages SET body = $2, updated_at = now() WHERE id = $1 AND workspace_id = $3 AND user_id = $4 RETURNING *",
        [row.id, storedBody, wid, auth.userId],
      );
      return { message: messageJson(updated.rows[0] ?? row) };
    } catch {
      return { message: messageJson(row) };
    }
  });

  app.post("/api/workspaces/:wid/mail/messages", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const input = z
      .object({
        accountId: z.string(),
        to: z.array(z.string().email()).min(1).max(20),
        cc: z.array(z.string().email()).max(20).default([]),
        bcc: z.array(z.string().email()).max(20).default([]),
        subject: z.string().trim().max(300).default(""),
        body: z.string().max(50_000).default(""),
        folder: z.enum(["sent", "drafts"]).default("sent"),
        threadId: z.string().optional(),
        labels: z.array(z.string().max(60)).max(20).default([]),
      })
      .parse(request.body);
    const account = await accountForUser(wid, input.accountId, auth.userId);
    let threadId: string | null = input.threadId ?? null;
    let providerMessageId: string | null = null;
    if (input.folder === "sent" && account.provider === "gmail") {
      const token = await googleAccessTokenForUser(db, config, wid, auth.userId);
      if (!token) throw errors.conflict("Connect your Google account first to send Gmail messages.");
      const headers = [
        `From: ${account.display_name ? `${account.display_name} ` : ""}<${account.email}>`,
        `To: ${input.to.join(", ")}`,
        ...(input.cc.length > 0 ? [`Cc: ${input.cc.join(", ")}`] : []),
        ...(input.bcc.length > 0 ? [`Bcc: ${input.bcc.join(", ")}`] : []),
        `Subject: ${input.subject}`,
        "MIME-Version: 1.0",
        'Content-Type: text/plain; charset="UTF-8"',
        "",
        input.body,
      ].join("\r\n");
      const raw = Buffer.from(headers, "utf8").toString("base64url");
      const base = config.googleGmailApiUrl.replace(/\/+$/, "");
      const response = await fetch(`${base}/users/me/messages/send`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ raw }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw errors.validation(`Gmail send failed (${response.status}): ${detail.slice(0, 200)}`);
      }
      const sent = (await response.json()) as { id?: string; threadId?: string };
      threadId = sent.threadId ?? sent.id ?? threadId;
      providerMessageId = sent.id ?? null;
    }
    if (input.folder === "sent" && account.provider === "imap") {
      const settings = account.settings ?? {};
      if (!settings.passwordEnc) {
        throw errors.validation("IMAP credentials are missing. Disconnect and connect the account again.");
      }
      let password = "";
      try {
        password = decryptSecret(config.signingSecret, settings.passwordEnc);
        const servers = imapServerConfigs(settings, password);
        await assertAllowedMailHost(servers.smtp.host, config.allowPrivateWebhooks);
        const sent = await sendImapMessage(servers.smtp, {
          fromName: account.display_name,
          fromEmail: account.email,
          to: input.to,
          cc: input.cc,
          bcc: input.bcc,
          subject: input.subject,
          body: input.body,
        });
        providerMessageId = sent.messageId;
        threadId = input.threadId ?? sent.messageId ?? threadId;
      } catch (caught) {
        if (caught instanceof Error && caught.name === "AppError") throw caught;
        throw errors.validation(`SMTP send failed: ${cleanTransportError(caught, password)}`);
      }
    }
    const id = newId("msg");
    const rowThreadId = threadId ?? providerMessageId ?? id;
    const inserted = await db.query<MessageRow>(
      `INSERT INTO mail_messages (id, workspace_id, account_id, user_id, thread_id, folder, direction, from_email, from_name, to_emails, cc_emails, bcc_emails, subject, body, snippet, labels, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,'outbound',$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12,$13,$14,$15::jsonb,$16)
       RETURNING *`,
      [
        id,
        wid,
        input.accountId,
        auth.userId,
        rowThreadId,
        input.folder,
        account.email,
        account.display_name,
        JSON.stringify(input.to),
        JSON.stringify(input.cc),
        JSON.stringify(input.bcc),
        input.subject,
        input.body,
        input.body.slice(0, 120),
        JSON.stringify(input.labels),
        input.folder === "sent" ? new Date().toISOString() : null,
      ],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: input.folder === "sent" ? "mail.sent" : "mail.draft_saved",
      resourceType: "mail_message",
      resourceId: id,
      metadata: { accountId: input.accountId, folder: input.folder, to: input.to.length, provider: account.provider },
    });
    reply.code(201);
    return { message: messageJson(inserted.rows[0]!) };
  });

  app.patch("/api/workspaces/:wid/mail/messages/:messageId", async (request) => {
    const { wid, messageId } = z.object({ wid: z.string(), messageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const input = z
      .object({
        isRead: z.boolean().optional(),
        isStarred: z.boolean().optional(),
        folder: z.enum(["inbox", "sent", "drafts", "archive", "trash"]).optional(),
        addLabels: z.array(z.string().max(60)).max(20).optional(),
        removeLabels: z.array(z.string().max(60)).max(20).optional(),
      })
      .parse(request.body);
    const current = await db.query<MessageRow>(
      "SELECT * FROM mail_messages WHERE id = $1 AND workspace_id = $2 AND user_id = $3 AND deleted_at IS NULL",
      [messageId, wid, auth.userId],
    );
    if (!current.rows[0]) throw errors.notFound("Message not found");
    let labels = current.rows[0].labels ?? [];
    if (input.addLabels) labels = [...new Set([...labels, ...input.addLabels])];
    if (input.removeLabels) labels = labels.filter((label) => !input.removeLabels!.includes(label));
    const updated = await db.query<MessageRow>(
      `UPDATE mail_messages SET is_read = COALESCE($4, is_read), is_starred = COALESCE($5, is_starred),
         folder = COALESCE($6, folder), labels = $7::jsonb, updated_at = now()
       WHERE id = $1 AND workspace_id = $2 AND user_id = $3 RETURNING *`,
      [
        messageId,
        wid,
        auth.userId,
        input.isRead ?? null,
        input.isStarred ?? null,
        input.folder ?? null,
        JSON.stringify(labels),
      ],
    );
    return { message: messageJson(updated.rows[0]!) };
  });

  app.delete("/api/workspaces/:wid/mail/messages/:messageId", async (request) => {
    const { wid, messageId } = z.object({ wid: z.string(), messageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const current = await db.query<MessageRow>(
      "SELECT * FROM mail_messages WHERE id = $1 AND workspace_id = $2 AND user_id = $3 AND deleted_at IS NULL",
      [messageId, wid, auth.userId],
    );
    if (!current.rows[0]) throw errors.notFound("Message not found");
    if (current.rows[0].folder === "trash") {
      await db.query("UPDATE mail_messages SET deleted_at = now(), updated_at = now() WHERE id = $1", [messageId]);
      return { ok: true, permanent: true };
    }
    await db.query("UPDATE mail_messages SET folder = 'trash', updated_at = now() WHERE id = $1", [messageId]);
    return { ok: true, permanent: false };
  });

  app.post("/api/workspaces/:wid/mail/messages/:messageId/restore", async (request) => {
    const { wid, messageId } = z.object({ wid: z.string(), messageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const updated = await db.query<MessageRow>(
      `UPDATE mail_messages SET folder = CASE WHEN direction = 'outbound' THEN 'sent' ELSE 'inbox' END,
         deleted_at = NULL, updated_at = now()
       WHERE id = $1 AND workspace_id = $2 AND user_id = $3 RETURNING *`,
      [messageId, wid, auth.userId],
    );
    if (!updated.rows[0]) throw errors.notFound("Message not found");
    return { message: messageJson(updated.rows[0]) };
  });
}
