import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";

interface AccountRow {
  id: string;
  workspace_id: string;
  user_id: string;
  provider: string;
  email: string;
  display_name: string;
  status: string;
  sandbox: boolean;
  settings: Record<string, unknown>;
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

const accountJson = (row: AccountRow) => ({
  id: row.id,
  workspaceId: row.workspace_id,
  provider: row.provider,
  email: row.email,
  displayName: row.display_name,
  status: row.status,
  sandbox: row.sandbox,
  settings: row.settings,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const messageJson = (row: MessageRow) => ({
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
  body: row.body,
  snippet: row.snippet,
  isRead: row.is_read,
  isStarred: row.is_starred,
  labels: row.labels,
  hasAttachments: row.has_attachments,
  sentAt: row.sent_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export function registerMailRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  const accountForUser = async (wid: string, accountId: string, userId: string): Promise<AccountRow> => {
    const row = await db.query<AccountRow>(
      "SELECT * FROM mail_accounts WHERE id = $1 AND workspace_id = $2 AND user_id = $3",
      [accountId, wid, userId],
    );
    if (!row.rows[0]) throw errors.notFound("Conta de e-mail não encontrada");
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
        provider: z.enum(["gmail", "microsoft", "imap"]),
        email: z.string().email().max(200),
        displayName: z.string().trim().max(120).default(""),
        sandbox: z.boolean().default(true),
        settings: z.record(z.string(), z.unknown()).default({}),
      })
      .parse(request.body);
    const existing = await db.query<AccountRow>(
      "SELECT * FROM mail_accounts WHERE workspace_id = $1 AND user_id = $2 AND provider = $3 AND email = $4",
      [wid, auth.userId, input.provider, input.email.toLowerCase()],
    );
    if (existing.rows[0]) {
      return { account: accountJson(existing.rows[0]) };
    }
    const id = newId("mal");
    const inserted = await db.query<AccountRow>(
      `INSERT INTO mail_accounts (id, workspace_id, user_id, provider, email, display_name, status, sandbox, settings)
       VALUES ($1,$2,$3,$4,$5,$6,'connected',$7,$8::jsonb) RETURNING *`,
      [
        id,
        wid,
        auth.userId,
        input.provider,
        input.email.toLowerCase(),
        input.displayName || input.email.split("@")[0]!,
        input.sandbox,
        JSON.stringify(input.settings),
      ],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "mail.account_connected",
      resourceType: "mail_account",
      resourceId: id,
      metadata: { provider: input.provider, sandbox: input.sandbox },
    });
    reply.code(201);
    return { account: accountJson(inserted.rows[0]!) };
  });

  app.delete("/api/workspaces/:wid/mail/accounts/:accountId", async (request) => {
    const { wid, accountId } = z.object({ wid: z.string(), accountId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    await accountForUser(wid, accountId, auth.userId);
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
    });
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/mail/accounts/:accountId/sync", async (request) => {
    const { wid, accountId } = z.object({ wid: z.string(), accountId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const account = await accountForUser(wid, accountId, auth.userId);
    if (!account.sandbox) {
      throw errors.conflict(
        "Conta em modo live sem provedor externo configurado; use modo sandbox ou configure credenciais IMAP/OAuth no servidor.",
      );
    }
    const existing = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM mail_messages WHERE account_id = $1 AND folder = 'inbox'",
      [accountId],
    );
    let inserted = 0;
    if (Number(existing.rows[0]?.count ?? 0) === 0) {
      const fixtures = [
        {
          from: "Equipe Lume",
          email: "equipe@lume.local",
          subject: "Bem-vindo ao Lume Mail",
          body: "Este é seu cliente de e-mail standalone do Lume. Conecte Gmail, Microsoft 365 ou IMAP em modo sandbox ou com suas credenciais para sincronizar, responder, arquivar e organizar mensagens.",
          labels: ["boas-vindas"],
        },
        {
          from: "Produto",
          email: "produto@lume.local",
          subject: "Revisão do roadmap do trimestre",
          body: "Olá! Podemos revisar o roadmap na sexta-feira às 14h? Traga os itens de colaboração em tempo real, Yjs e IA opcional configurada pelo usuário.",
          labels: ["trabalho"],
        },
        {
          from: "Financeiro",
          email: "financeiro@lume.local",
          subject: "Resumo mensal da equipe",
          body: "Segue o resumo mensal para revisão da equipe. Esta é uma mensagem de demonstração do modo sandbox do Lume Mail.",
          labels: ["financeiro"],
        },
      ];
      for (const item of fixtures) {
        const id = newId("msg");
        await db.query(
          `INSERT INTO mail_messages (id, workspace_id, account_id, user_id, thread_id, folder, direction, from_email, from_name, to_emails, subject, body, snippet, labels, sent_at)
           VALUES ($1,$2,$3,$4,$5,'inbox','inbound',$6,$7,$8::jsonb,$9,$10,$11,$12::jsonb, now())`,
          [
            id,
            wid,
            accountId,
            auth.userId,
            id,
            item.email,
            item.from,
            JSON.stringify([account.email]),
            item.subject,
            item.body,
            item.body.slice(0, 120),
            JSON.stringify(item.labels),
          ],
        );
        inserted += 1;
      }
    }
    await db.query("UPDATE mail_accounts SET status = 'connected', updated_at = now() WHERE id = $1", [accountId]);
    return { synced: inserted, sandbox: true };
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
    const id = newId("msg");
    const inserted = await db.query<MessageRow>(
      `INSERT INTO mail_messages (id, workspace_id, account_id, user_id, thread_id, folder, direction, from_email, from_name, to_emails, cc_emails, bcc_emails, subject, body, snippet, labels, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,'outbound',$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12,$13,$14,$15::jsonb,$16)
       RETURNING *`,
      [
        id,
        wid,
        input.accountId,
        auth.userId,
        input.threadId ?? id,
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
      metadata: { accountId: input.accountId, folder: input.folder, to: input.to.length },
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
    if (!current.rows[0]) throw errors.notFound("Mensagem não encontrada");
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
    if (!current.rows[0]) throw errors.notFound("Mensagem não encontrada");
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
    if (!updated.rows[0]) throw errors.notFound("Mensagem não encontrada");
    return { message: messageJson(updated.rows[0]) };
  });
}
