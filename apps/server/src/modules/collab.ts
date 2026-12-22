import { generateFractionalIndex, UPLOAD_LIMITS } from "@lume/core";
import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import * as Y from "yjs";
import { z } from "zod";
import type { AppContext } from "../context";
import { assertPageUnlocked, findEditablePublicPage, requirePageAccess, requirePageView } from "../lib/access";
import { requireAuth, resolveAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { createNotification, publishEvent, recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import type { RealtimeClient } from "../lib/realtime";
import { signFileAccess } from "../lib/storage";
import {
  type BlockRow,
  getPageRow,
  listBlocksFlat,
  nextPositionInSet,
  normalizeCodeAndEquationText,
  rebuildPageDerivedData,
  updateBlockRow,
  validateBlockPayload,
  validateRichText,
} from "../services/pageService";

export function registerCollabRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, realtime } = ctx;
  const yjsDocs = new Map<string, { doc: Y.Doc; revision: number }>();
  const encodeYjs = (update: Uint8Array): string => Buffer.from(update).toString("base64");
  const decodeYjs = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, "base64"));

  async function getYDoc(pageId: string, workspaceId: string): Promise<Y.Doc> {
    const existing = await db.query<{ state: string; revision: string }>(
      "SELECT state, revision FROM yjs_documents WHERE page_id = $1",
      [pageId],
    );
    const dbRevision = Number(existing.rows[0]?.revision ?? 0);
    const cached = yjsDocs.get(pageId);
    if (cached && cached.revision === dbRevision) return cached.doc;
    const doc = new Y.Doc();
    let hasDocumentState = false;
    if (existing.rows[0]?.state) {
      try {
        const decoded = decodeYjs(existing.rows[0].state);
        Y.applyUpdate(doc, decoded);
        hasDocumentState = decoded.byteLength > 2;
      } catch {
        // corrupted state is ignored and will be rewritten on the next update
      }
    }
    if (!hasDocumentState) {
      // Seed the shared document from the current block texts so every collaborator
      // (including public link guests) starts from the same Y.Text baseline.
      const blockRows = await db.query<{ id: string; rich_text: unknown }>(
        "SELECT id, rich_text FROM blocks WHERE page_id = $1 AND workspace_id = $2 AND archived = false ORDER BY position",
        [pageId, workspaceId],
      );
      doc.transact(() => {
        for (const row of blockRows.rows) {
          const spans = Array.isArray(row.rich_text) ? (row.rich_text as Array<{ text?: unknown }>) : [];
          const text = spans.map((span) => (typeof span?.text === "string" ? span.text : "")).join("");
          if (text) doc.getText(`block:${row.id}`).insert(0, text);
        }
      });
      await persistYDoc(pageId, workspaceId, doc);
    } else {
      yjsDocs.set(pageId, { doc, revision: dbRevision });
    }
    return doc;
  }

  async function persistYDoc(pageId: string, workspaceId: string, doc: Y.Doc): Promise<string> {
    const state = encodeYjs(Y.encodeStateAsUpdate(doc));
    await db.query(
      `INSERT INTO yjs_documents (page_id, workspace_id, state, revision, updated_at) VALUES ($1, $2, $3, 1, now())
       ON CONFLICT (page_id) DO UPDATE SET state = EXCLUDED.state, revision = yjs_documents.revision + 1, updated_at = now()`,
      [pageId, workspaceId, state],
    );
    yjsDocs.set(pageId, { doc, revision: await getYDocRevision(pageId) });
    return state;
  }

  async function getYDocRevision(pageId: string): Promise<number> {
    const row = await db.query<{ revision: string }>("SELECT revision FROM yjs_documents WHERE page_id = $1", [pageId]);
    return Number(row.rows[0]?.revision ?? 0);
  }

  // -------------------------------------------------------------------------
  // Comments & reactions (FUN-067, FUN-015 comments)
  // -------------------------------------------------------------------------
  app.get("/api/pages/:pageId/comments", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const query = z
      .object({
        includeResolved: z
          .preprocess(
            (value) => (typeof value === "string" ? ["true", "1"].includes(value.toLowerCase()) : value),
            z.boolean(),
          )
          .optional(),
      })
      .parse(request.query);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const rows = await db.query<{
      id: string;
      block_id: string | null;
      parent_id: string | null;
      author_id: string | null;
      content: string;
      resolved: boolean;
      resolved_by: string | null;
      created_at: string;
      updated_at: string;
      author_name: string | null;
      author_color: string | null;
      author_icon: string | null;
    }>(
      `SELECT c.id, c.block_id, c.parent_id, c.author_id, c.content, c.resolved, c.resolved_by, c.created_at, c.updated_at,
         u.name AS author_name, u.avatar_color AS author_color, u.avatar_icon AS author_icon
       FROM comments c LEFT JOIN users u ON u.id = c.author_id
       WHERE c.page_id = $1 AND c.workspace_id = $2 AND c.deleted_at IS NULL
         ${query.includeResolved ? "" : "AND c.resolved = false"}
       ORDER BY c.created_at ASC`,
      [pageId, page.workspace_id],
    );
    const commentIds = rows.rows.map((row) => row.id);
    const reactions =
      commentIds.length > 0
        ? await db.query<{ comment_id: string; emoji: string; user_id: string }>(
            "SELECT comment_id, emoji, user_id FROM comment_reactions WHERE comment_id = ANY($1::text[])",
            [commentIds],
          )
        : { rows: [] };
    const attachments =
      commentIds.length > 0
        ? await db.query<{
            comment_id: string;
            file_id: string;
            name: string;
            mime_type: string;
            size_bytes: string;
          }>(
            `SELECT ca.comment_id, ca.file_id, f.name, f.mime_type, f.size_bytes FROM comment_attachments ca JOIN files f ON f.id = ca.file_id WHERE ca.comment_id = ANY($1::text[])`,
            [commentIds],
          )
        : { rows: [] };
    return {
      comments: rows.rows.map((row) => ({
        id: row.id,
        pageId,
        blockId: row.block_id,
        parentId: row.parent_id,
        authorId: row.author_id,
        authorName: row.author_name ?? "User",
        authorColor: row.author_color ?? "#2352D8",
        authorIcon: row.author_icon ?? null,
        content: row.content,
        resolved: row.resolved,
        resolvedBy: row.resolved_by,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        reactions: reactions.rows
          .filter((reaction) => reaction.comment_id === row.id)
          .reduce<Record<string, string[]>>((acc, reaction) => {
            acc[reaction.emoji] = [...(acc[reaction.emoji] ?? []), reaction.user_id];
            return acc;
          }, {}),
        attachments: attachments.rows
          .filter((attachment) => attachment.comment_id === row.id)
          .map((attachment) => ({
            fileId: attachment.file_id,
            name: attachment.name,
            mimeType: attachment.mime_type,
            sizeBytes: Number(attachment.size_bytes),
            downloadUrl: (() => {
              const expiresAt = Date.now() + UPLOAD_LIMITS.signedUrlTtlMs;
              const signature = signFileAccess(ctx.config.signingSecret, attachment.file_id, expiresAt);
              return `/api/files/${encodeURIComponent(attachment.file_id)}/content?expires=${expiresAt}&signature=${signature}`;
            })(),
          })),
      })),
    };
  });

  app.post("/api/pages/:pageId/comments", async (request, reply) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    const access = await requirePageAccess(db, {
      workspaceId: page.workspace_id,
      auth,
      pageId,
      action: "comment",
    });
    const input = z
      .object({
        content: z.string().trim().min(1).max(10_000),
        blockId: z.string().nullable().optional(),
        parentId: z.string().nullable().optional(),
        attachments: z.array(z.string()).max(10).optional(),
        mentions: z.array(z.string()).optional(),
      })
      .parse(request.body);
    let parentAuthorId: string | null = null;
    let parentBlockId: string | null = null;
    if (input.parentId) {
      const parent = await db.query<{ page_id: string; author_id: string | null; block_id: string | null }>(
        "SELECT page_id, author_id, block_id FROM comments WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
        [input.parentId, page.workspace_id],
      );
      if (!parent.rows[0] || parent.rows[0].page_id !== pageId) throw errors.validation("Invalid parent comment");
      parentAuthorId = parent.rows[0].author_id;
      parentBlockId = parent.rows[0].block_id;
    }
    if ((input.blockId ?? parentBlockId ?? null) === null && page.layout?.pageDiscussions === false) {
      throw errors.forbidden("Page discussions are turned off for this page.");
    }
    const commentId = newId("cmt");
    await db.transaction(async (tx) => {
      await tx.query(
        "INSERT INTO comments (id, workspace_id, page_id, block_id, parent_id, author_id, content) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [
          commentId,
          page.workspace_id,
          pageId,
          input.blockId ?? null,
          input.parentId ?? null,
          auth.userId,
          input.content,
        ],
      );
      for (const fileId of input.attachments ?? []) {
        const file = await tx.query("SELECT 1 FROM files WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL", [
          fileId,
          page.workspace_id,
        ]);
        if (!file.rows[0]) throw errors.validation("Invalid attachment");
        await tx.query("INSERT INTO comment_attachments (comment_id, file_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
          commentId,
          fileId,
        ]);
      }
    });
    // Notify page creator, reply author, mentioned users and followers according to their mode.
    const recipients = new Set<string>();
    const mentioned = new Set<string>();
    if (page.created_by && page.created_by !== auth.userId) recipients.add(page.created_by);
    if (parentAuthorId && parentAuthorId !== auth.userId) recipients.add(parentAuthorId);
    for (const mention of input.mentions ?? []) {
      const user = await db.query<{ id: string }>("SELECT id FROM users WHERE id = $1 OR lower(email) = lower($2)", [
        mention,
        mention,
      ]);
      if (user.rows[0] && user.rows[0].id !== auth.userId) {
        mentioned.add(user.rows[0].id);
        recipients.add(user.rows[0].id);
      }
    }
    const followers = await db.query<{ user_id: string; mode: string }>(
      "SELECT user_id, mode FROM follows WHERE page_id = $1",
      [pageId],
    );
    for (const follower of followers.rows) {
      if (follower.user_id === auth.userId) continue;
      if (follower.mode === "mentions" && !mentioned.has(follower.user_id)) continue;
      recipients.add(follower.user_id);
    }
    for (const userId of recipients) {
      await createNotification(db, {
        workspaceId: page.workspace_id,
        userId,
        type: "comment",
        title: `New comment on "${page.title || "Untitled"}"`,
        body: input.content.slice(0, 160),
        pageId,
      });
    }
    await publishEvent(db, {
      workspaceId: page.workspace_id,
      type: "comment.created",
      aggregateType: "comment",
      aggregateId: commentId,
      payload: { id: commentId, pageId, blockId: input.blockId ?? null },
    });
    realtime.broadcastPage(pageId, { type: "comment.created", commentId, pageId });
    void access;
    reply.code(201);
    return {
      comment: {
        id: commentId,
        pageId,
        content: input.content,
        blockId: input.blockId ?? null,
        parentId: input.parentId ?? null,
        resolved: false,
      },
    };
  });

  app.patch("/api/comments/:commentId", async (request) => {
    const { commentId } = z.object({ commentId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const commentResult = await db.query<{
      id: string;
      workspace_id: string;
      page_id: string;
      author_id: string | null;
      resolved: boolean;
    }>("SELECT * FROM comments WHERE id = $1 AND deleted_at IS NULL", [commentId]);
    const comment = commentResult.rows[0];
    if (!comment) throw errors.notFound("Comment not found");
    const access = await requirePageAccess(db, {
      workspaceId: comment.workspace_id,
      auth,
      pageId: comment.page_id,
      action: "comment",
    });
    const input = z
      .object({
        content: z.string().trim().min(1).max(10_000).optional(),
        resolve: z.boolean().optional(),
        reopen: z.boolean().optional(),
      })
      .parse(request.body);
    if (input.content !== undefined && comment.author_id !== auth.userId && access.level !== "full") {
      throw errors.forbidden("Only the author or an editor with full access can edit the comment");
    }
    if ((input.resolve || input.reopen) && access.level === "view") throw errors.forbidden();
    const nextResolved = input.resolve ? true : input.reopen ? false : comment.resolved;
    await db.query(
      `UPDATE comments SET content = COALESCE($2, content), resolved = $3,
         resolved_by = CASE WHEN $3 THEN $4 WHEN NOT $3 THEN NULL ELSE resolved_by END,
         resolved_at = CASE WHEN $3 THEN now() WHEN NOT $3 THEN NULL ELSE resolved_at END, updated_at = now()
       WHERE id = $1`,
      [commentId, input.content ?? null, nextResolved, auth.userId],
    );
    await publishEvent(db, {
      workspaceId: comment.workspace_id,
      type: "comment.updated",
      aggregateType: "comment",
      aggregateId: commentId,
      payload: { id: commentId, pageId: comment.page_id, resolved: nextResolved },
    });
    realtime.broadcastPage(comment.page_id, {
      type: "comment.updated",
      commentId,
      pageId: comment.page_id,
      resolved: nextResolved,
    });
    return { ok: true, resolved: nextResolved };
  });

  app.delete("/api/comments/:commentId", async (request) => {
    const { commentId } = z.object({ commentId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const commentResult = await db.query<{
      id: string;
      workspace_id: string;
      page_id: string;
      author_id: string | null;
    }>("SELECT * FROM comments WHERE id = $1 AND deleted_at IS NULL", [commentId]);
    const comment = commentResult.rows[0];
    if (!comment) throw errors.notFound("Comment not found");
    const access = await requirePageAccess(db, {
      workspaceId: comment.workspace_id,
      auth,
      pageId: comment.page_id,
      action: "view",
    });
    if (comment.author_id !== auth.userId && access.level !== "full")
      throw errors.forbidden("Only the author or a page owner can delete the comment");
    await db.query("UPDATE comments SET deleted_at = now(), updated_at = now() WHERE id = $1", [commentId]);
    await publishEvent(db, {
      workspaceId: comment.workspace_id,
      type: "comment.deleted",
      aggregateType: "comment",
      aggregateId: commentId,
      payload: { id: commentId, pageId: comment.page_id },
    });
    realtime.broadcastPage(comment.page_id, {
      type: "comment.deleted",
      commentId,
      pageId: comment.page_id,
    });
    return { ok: true };
  });

  app.post("/api/comments/:commentId/reactions", async (request, reply) => {
    const { commentId } = z.object({ commentId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const input = z.object({ emoji: z.string().min(1).max(16) }).parse(request.body);
    const commentResult = await db.query<{ workspace_id: string; page_id: string }>(
      "SELECT workspace_id, page_id FROM comments WHERE id = $1 AND deleted_at IS NULL",
      [commentId],
    );
    const comment = commentResult.rows[0];
    if (!comment) throw errors.notFound("Comment not found");
    await requirePageAccess(db, {
      workspaceId: comment.workspace_id,
      auth,
      pageId: comment.page_id,
      action: "comment",
    });
    await db.query(
      "INSERT INTO comment_reactions (comment_id, user_id, emoji) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [commentId, auth.userId, input.emoji],
    );
    realtime.broadcastPage(comment.page_id, {
      type: "comment.reaction",
      commentId,
      emoji: input.emoji,
      userId: auth.userId,
    });
    reply.code(201);
    return { ok: true };
  });

  app.delete("/api/comments/:commentId/reactions/:emoji", async (request) => {
    const { commentId, emoji } = z.object({ commentId: z.string(), emoji: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const commentResult = await db.query<{ workspace_id: string; page_id: string }>(
      "SELECT workspace_id, page_id FROM comments WHERE id = $1 AND deleted_at IS NULL",
      [commentId],
    );
    const comment = commentResult.rows[0];
    if (!comment) throw errors.notFound("Comment not found");
    await requirePageAccess(db, {
      workspaceId: comment.workspace_id,
      auth,
      pageId: comment.page_id,
      action: "view",
    });
    await db.query("DELETE FROM comment_reactions WHERE comment_id = $1 AND user_id = $2 AND emoji = $3", [
      commentId,
      auth.userId,
      emoji,
    ]);
    realtime.broadcastPage(comment.page_id, {
      type: "comment.reaction",
      commentId,
      emoji,
      userId: auth.userId,
      removed: true,
    });
    return { ok: true };
  });

  app.post("/api/comments/:commentId/attachments", async (request, reply) => {
    const { commentId } = z.object({ commentId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const input = z.object({ fileId: z.string() }).parse(request.body);
    const commentResult = await db.query<{
      workspace_id: string;
      page_id: string;
      author_id: string | null;
    }>("SELECT workspace_id, page_id, author_id FROM comments WHERE id = $1 AND deleted_at IS NULL", [commentId]);
    const comment = commentResult.rows[0];
    if (!comment) throw errors.notFound("Comment not found");
    const access = await requirePageAccess(db, {
      workspaceId: comment.workspace_id,
      auth,
      pageId: comment.page_id,
      action: "comment",
    });
    if (comment.author_id !== auth.userId && access.level !== "full") throw errors.forbidden();
    const file = await db.query("SELECT 1 FROM files WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL", [
      input.fileId,
      comment.workspace_id,
    ]);
    if (!file.rows[0]) throw errors.notFound("File not found");
    await db.query("INSERT INTO comment_attachments (comment_id, file_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
      commentId,
      input.fileId,
    ]);
    reply.code(201);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Suggestions / proposed edits (FUN-068)
  // -------------------------------------------------------------------------
  app.get("/api/pages/:pageId/suggestions", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const rows = await db.query<{
      id: string;
      page_id: string;
      block_id: string | null;
      author_id: string | null;
      original: Record<string, unknown>;
      proposed: Record<string, unknown>;
      status: string;
      created_at: string;
      author_name: string | null;
    }>(
      `SELECT s.*, u.name AS author_name FROM suggestions s LEFT JOIN users u ON u.id = s.author_id
       WHERE s.page_id = $1 AND s.workspace_id = $2 ORDER BY s.created_at DESC`,
      [pageId, page.workspace_id],
    );
    return {
      suggestions: rows.rows.map((row) => ({
        id: row.id,
        pageId: row.page_id,
        blockId: row.block_id,
        authorId: row.author_id,
        authorName: row.author_name,
        original: row.original,
        proposed: row.proposed,
        status: row.status,
        createdAt: row.created_at,
      })),
    };
  });

  app.post("/api/pages/:pageId/suggestions", async (request, reply) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageAccess(db, {
      workspaceId: page.workspace_id,
      auth,
      pageId,
      action: "comment",
    });
    const input = z
      .object({
        action: z.enum(["update", "create", "delete", "move"]).optional(),
        blockId: z.string().nullable().optional(),
        proposed: z.object({
          type: z.string().optional(),
          content: z.record(z.string(), z.unknown()).optional(),
          richText: z.array(z.unknown()).optional(),
          afterBlockId: z.string().nullable().optional(),
          beforeBlockId: z.string().nullable().optional(),
          parentId: z.string().nullable().optional(),
        }),
      })
      .parse(request.body);
    const action = input.action ?? "update";
    async function assertBlockOnPage(blockId: string, label: string): Promise<BlockRow> {
      const block = await db.query<BlockRow>(
        "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
        [blockId, pageId],
      );
      if (!block.rows[0]) throw errors.validation(label);
      return block.rows[0];
    }
    let blockId: string | null = input.blockId ?? null;
    let original: Record<string, unknown> = {};
    let proposed: Record<string, unknown> = { ...input.proposed };
    if (action === "create") {
      const blockType = input.proposed.type ?? "paragraph";
      const content = input.proposed.content ?? {};
      const richText = validateRichText(input.proposed.richText ?? []);
      validateBlockPayload({ type: blockType, content, richText });
      const afterBlockId = input.proposed.afterBlockId ?? null;
      const parentId = input.proposed.parentId ?? null;
      if (afterBlockId) await assertBlockOnPage(afterBlockId, "Reference block not found");
      if (parentId) await assertBlockOnPage(parentId, "Parent block not found");
      blockId = null;
      original = { action: "create", afterBlockId, parentId };
      proposed = { action: "create", type: blockType, content, richText };
    } else if (action === "delete" || action === "move" || action === "update") {
      if (!blockId) throw errors.validation("A block is required for this suggestion");
      const block = await assertBlockOnPage(blockId, "Invalid block for suggestion");
      if (action === "delete") {
        original = {
          action: "delete",
          type: block.type,
          content: block.content,
          richText: block.rich_text,
        };
        proposed = { action: "delete" };
      } else if (action === "move") {
        const parentId = input.proposed.parentId ?? null;
        const afterBlockId = input.proposed.afterBlockId ?? null;
        const beforeBlockId = input.proposed.beforeBlockId ?? null;
        if (parentId === blockId) throw errors.validation("Block cannot be its own parent");
        if (parentId) {
          const descendant = await db.query<{ id: string }>(
            `WITH RECURSIVE subtree AS (
               SELECT id FROM blocks WHERE id = $1
               UNION ALL
               SELECT b.id FROM blocks b JOIN subtree s ON b.parent_id = s.id
             )
             SELECT id FROM subtree WHERE id = $2`,
            [blockId, parentId],
          );
          if (descendant.rows[0]) throw errors.validation("Block cannot be moved inside itself");
        }
        if (afterBlockId === blockId || beforeBlockId === blockId)
          throw errors.validation("Block cannot be moved relative to itself");
        if (parentId) await assertBlockOnPage(parentId, "Parent block not found");
        if (afterBlockId) await assertBlockOnPage(afterBlockId, "Reference block not found");
        if (beforeBlockId) await assertBlockOnPage(beforeBlockId, "Reference block not found");
        original = {
          action: "move",
          type: block.type,
          content: block.content,
          richText: block.rich_text,
        };
        proposed = { action: "move", parentId, afterBlockId, beforeBlockId };
      } else {
        if (input.proposed.richText !== undefined) {
          proposed = { ...proposed, richText: validateRichText(input.proposed.richText) };
        }
        original = {
          type: block.type,
          content: block.content,
          richText: block.rich_text,
        };
      }
    }
    const suggestionId = newId("sug");
    await db.query(
      "INSERT INTO suggestions (id, workspace_id, page_id, block_id, author_id, original, proposed) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)",
      [
        suggestionId,
        page.workspace_id,
        pageId,
        blockId,
        auth.userId,
        JSON.stringify(original),
        JSON.stringify(proposed),
      ],
    );
    realtime.broadcastPage(pageId, { type: "suggestion.created", suggestionId, pageId });
    reply.code(201);
    return {
      suggestion: { id: suggestionId, pageId, blockId, action, status: "open" },
    };
  });

  app.post("/api/suggestions/:suggestionId/accept", async (request) => {
    const { suggestionId } = z.object({ suggestionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const suggestionResult = await db.query<{
      id: string;
      workspace_id: string;
      page_id: string;
      block_id: string | null;
      author_id: string | null;
      original: Record<string, unknown>;
      proposed: Record<string, unknown>;
      status: string;
    }>("SELECT * FROM suggestions WHERE id = $1", [suggestionId]);
    const suggestion = suggestionResult.rows[0];
    if (!suggestion) throw errors.notFound("Suggestion not found");
    if (suggestion.status !== "open") throw errors.conflict("Suggestion has already been reviewed");
    const suggestionAccess = await requirePageAccess(db, {
      workspaceId: suggestion.workspace_id,
      auth,
      pageId: suggestion.page_id,
      action: "edit_content",
    });
    assertPageUnlocked(suggestionAccess);
    const original = suggestion.original as {
      action?: string;
      afterBlockId?: string | null;
      beforeBlockId?: string | null;
      parentId?: string | null;
      type?: string;
      content?: Record<string, unknown>;
      richText?: never[];
    };
    const proposed = suggestion.proposed as {
      action?: string;
      afterBlockId?: string | null;
      beforeBlockId?: string | null;
      parentId?: string | null;
      type?: string;
      content?: Record<string, unknown>;
      richText?: never[];
    };
    const action = proposed.action ?? original.action ?? "update";
    const page = await getPageRow(db, suggestion.page_id);
    if (action === "create") {
      const blockType = proposed.type ?? "paragraph";
      const content = proposed.content ?? {};
      const richText = validateRichText(proposed.richText ?? []);
      const normalized = normalizeCodeAndEquationText(blockType, content, richText);
      validateBlockPayload({ type: blockType, content: normalized.content, richText: normalized.richText });
      const parentId = original.parentId ?? null;
      const afterBlockId = original.afterBlockId ?? null;
      if (parentId) {
        const parent = await db.query<BlockRow>(
          "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
          [parentId, suggestion.page_id],
        );
        if (!parent.rows[0]) throw errors.notFound("Parent block not found");
      }
      let position: string;
      if (afterBlockId) {
        const after = await db.query<BlockRow>(
          "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
          [afterBlockId, suggestion.page_id],
        );
        if (!after.rows[0]) throw errors.notFound("Reference block not found");
        const next = await db.query<{ position: string }>(
          "SELECT position FROM blocks WHERE page_id = $1 AND archived = false AND parent_id IS NOT DISTINCT FROM $2 AND position > $3 ORDER BY position ASC LIMIT 1",
          [suggestion.page_id, parentId, after.rows[0].position],
        );
        position = generateFractionalIndex(after.rows[0].position, next.rows[0]?.position ?? null);
      } else if (parentId) {
        position = await nextPositionInSet(db, "blocks", "page_id = $1 AND parent_id = $2 AND archived = false", [
          suggestion.page_id,
          parentId,
        ]);
      } else {
        position = await nextPositionInSet(db, "blocks", "page_id = $1 AND parent_id IS NULL AND archived = false", [
          suggestion.page_id,
        ]);
      }
      await db.query(
        `INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
        [
          newId("blk"),
          suggestion.workspace_id,
          suggestion.page_id,
          parentId,
          blockType,
          JSON.stringify(normalized.content),
          JSON.stringify(normalized.richText),
          position,
          suggestion.author_id,
        ],
      );
      await rebuildPageDerivedData(db, page);
    } else if (action === "delete") {
      if (!suggestion.block_id) throw errors.notFound("The suggestion block no longer exists");
      const block = await db.query<BlockRow>(
        "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
        [suggestion.block_id, suggestion.page_id],
      );
      if (!block.rows[0]) throw errors.notFound("The suggestion block no longer exists");
      await db.query(
        `WITH RECURSIVE subtree AS (
           SELECT id FROM blocks WHERE id = $1
           UNION ALL
           SELECT b.id FROM blocks b JOIN subtree s ON b.parent_id = s.id
         )
         UPDATE blocks SET archived = true, updated_at = now(), version = version + 1 WHERE id IN (SELECT id FROM subtree)`,
        [suggestion.block_id],
      );
      await rebuildPageDerivedData(db, page);
    } else if (action === "move") {
      if (!suggestion.block_id) throw errors.notFound("The suggestion block no longer exists");
      const blockResult = await db.query<BlockRow>(
        "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
        [suggestion.block_id, suggestion.page_id],
      );
      const block = blockResult.rows[0];
      if (!block) throw errors.notFound("The suggestion block no longer exists");
      const parentId = proposed.parentId ?? null;
      const afterBlockId = proposed.afterBlockId ?? null;
      const beforeBlockId = proposed.beforeBlockId ?? null;
      if (parentId === block.id) throw errors.validation("Block cannot be its own parent");
      if (parentId) {
        const parent = await db.query<BlockRow>(
          "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
          [parentId, suggestion.page_id],
        );
        if (!parent.rows[0]) throw errors.notFound("Parent block not found");
        const descendant = await db.query<{ id: string }>(
          `WITH RECURSIVE subtree AS (
             SELECT id FROM blocks WHERE id = $1
             UNION ALL
             SELECT b.id FROM blocks b JOIN subtree s ON b.parent_id = s.id
           )
           SELECT id FROM subtree WHERE id = $2`,
          [block.id, parentId],
        );
        if (descendant.rows[0]) throw errors.validation("Block cannot be moved inside itself");
      }
      let position: string;
      if (afterBlockId) {
        const after = await db.query<BlockRow>(
          "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
          [afterBlockId, suggestion.page_id],
        );
        if (!after.rows[0]) throw errors.notFound("Reference block not found");
        const next = await db.query<{ position: string }>(
          "SELECT position FROM blocks WHERE page_id = $1 AND archived = false AND parent_id IS NOT DISTINCT FROM $2 AND position > $3 ORDER BY position ASC LIMIT 1",
          [suggestion.page_id, parentId, after.rows[0].position],
        );
        position = generateFractionalIndex(after.rows[0].position, next.rows[0]?.position ?? null);
      } else if (beforeBlockId) {
        const before = await db.query<BlockRow>(
          "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
          [beforeBlockId, suggestion.page_id],
        );
        if (!before.rows[0]) throw errors.notFound("Reference block not found");
        const prev = await db.query<{ position: string }>(
          "SELECT position FROM blocks WHERE page_id = $1 AND archived = false AND parent_id IS NOT DISTINCT FROM $2 AND position < $3 ORDER BY position DESC LIMIT 1",
          [suggestion.page_id, parentId, before.rows[0].position],
        );
        position = generateFractionalIndex(prev.rows[0]?.position ?? null, before.rows[0].position);
      } else if (parentId) {
        position = await nextPositionInSet(db, "blocks", "page_id = $1 AND parent_id = $2 AND archived = false", [
          suggestion.page_id,
          parentId,
        ]);
      } else {
        position = await nextPositionInSet(db, "blocks", "page_id = $1 AND parent_id IS NULL AND archived = false", [
          suggestion.page_id,
        ]);
      }
      await db.query(
        "UPDATE blocks SET parent_id = $2, position = $3, version = version + 1, updated_at = now() WHERE id = $1",
        [block.id, parentId, position],
      );
      await rebuildPageDerivedData(db, page);
    } else if (suggestion.block_id) {
      const blockResult = await db.query<BlockRow>(
        "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
        [suggestion.block_id, suggestion.page_id],
      );
      const block = blockResult.rows[0];
      if (!block) throw errors.notFound("The suggestion block no longer exists");
      const patch: { type?: string; content?: Record<string, unknown>; richText?: never[] } = {};
      if (proposed.type) patch.type = proposed.type;
      if (proposed.content) patch.content = proposed.content;
      if (proposed.richText) patch.richText = proposed.richText;
      await updateBlockRow(db, block as never, patch, auth.userId);
      await rebuildPageDerivedData(db, page);
    }
    await db.query("UPDATE suggestions SET status = 'accepted', reviewed_by = $2, reviewed_at = now() WHERE id = $1", [
      suggestionId,
      auth.userId,
    ]);
    if (suggestion.author_id && suggestion.author_id !== auth.userId) {
      await createNotification(db, {
        workspaceId: suggestion.workspace_id,
        userId: suggestion.author_id,
        type: "suggestion",
        title: "Your suggestion was accepted",
        body: `Suggestion accepted on the page.`,
        pageId: suggestion.page_id,
      });
    }
    realtime.broadcastPage(suggestion.page_id, {
      type: "suggestion.reviewed",
      suggestionId,
      status: "accepted",
    });
    await recordAudit(db, {
      workspaceId: suggestion.workspace_id,
      actorId: auth.userId,
      action: "suggestion.accepted",
      resourceType: "suggestion",
      resourceId: suggestionId,
    });
    return { ok: true, status: "accepted", action };
  });

  app.post("/api/suggestions/:suggestionId/reject", async (request) => {
    const { suggestionId } = z.object({ suggestionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const suggestionResult = await db.query<{
      id: string;
      workspace_id: string;
      page_id: string;
      author_id: string | null;
      status: string;
    }>("SELECT * FROM suggestions WHERE id = $1", [suggestionId]);
    const suggestion = suggestionResult.rows[0];
    if (!suggestion) throw errors.notFound("Suggestion not found");
    if (suggestion.status !== "open") throw errors.conflict("Suggestion has already been reviewed");
    await requirePageAccess(db, {
      workspaceId: suggestion.workspace_id,
      auth,
      pageId: suggestion.page_id,
      action: "edit_content",
    });
    await db.query("UPDATE suggestions SET status = 'rejected', reviewed_by = $2, reviewed_at = now() WHERE id = $1", [
      suggestionId,
      auth.userId,
    ]);
    if (suggestion.author_id && suggestion.author_id !== auth.userId) {
      await createNotification(db, {
        workspaceId: suggestion.workspace_id,
        userId: suggestion.author_id,
        type: "suggestion",
        title: "Your suggestion was rejected",
        body: "The suggestion was not applied.",
        pageId: suggestion.page_id,
      });
    }
    realtime.broadcastPage(suggestion.page_id, {
      type: "suggestion.reviewed",
      suggestionId,
      status: "rejected",
    });
    return { ok: true, status: "rejected" };
  });

  // -------------------------------------------------------------------------
  // Activity feed (FUN-069)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/activity", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const query = z
      .object({
        pageId: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query);
    const workspace = await db.query("SELECT 1 FROM workspaces WHERE id = $1 AND deleted_at IS NULL", [wid]);
    if (!workspace.rows[0]) throw errors.notFound("Workspace not found");
    if (query.pageId) {
      const page = await getPageRow(db, query.pageId);
      if (page.workspace_id !== wid) throw errors.notFound("Page not found");
      await requirePageView(db, { workspaceId: wid, auth, pageId: query.pageId });
    }
    const rows = await db.query<{
      id: string;
      action: string;
      resource_type: string;
      resource_id: string;
      actor_id: string | null;
      metadata: Record<string, unknown>;
      created_at: string;
      actor_name: string | null;
    }>(
      `SELECT a.id, a.action, a.resource_type, a.resource_id, a.actor_id, a.metadata, a.created_at, u.name AS actor_name
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.workspace_id = $1 ${query.pageId ? "AND a.resource_id = $3" : ""}
       ORDER BY a.created_at DESC LIMIT $2`,
      query.pageId ? [wid, query.limit, query.pageId] : [wid, query.limit],
    );
    const pageIds = [...new Set(rows.rows.filter((row) => row.resource_type === "page").map((row) => row.resource_id))];
    const databaseIds = [
      ...new Set(rows.rows.filter((row) => row.resource_type === "database").map((row) => row.resource_id)),
    ];
    const pageDetails = new Map<string, { title: string; icon: string | null }>();
    if (pageIds.length > 0) {
      const placeholders = pageIds.map((_, index) => `$${index + 2}`).join(", ");
      const pages = await db.query<{ id: string; title: string; icon: string | null }>(
        `SELECT id, title, icon FROM pages WHERE workspace_id = $1 AND id IN (${placeholders})`,
        [wid, ...pageIds],
      );
      for (const page of pages.rows) pageDetails.set(page.id, { title: page.title, icon: page.icon });
    }
    const databaseNames = new Map<string, string>();
    if (databaseIds.length > 0) {
      const placeholders = databaseIds.map((_, index) => `$${index + 2}`).join(", ");
      const databases = await db.query<{ id: string; name: string }>(
        `SELECT id, name FROM databases WHERE workspace_id = $1 AND id IN (${placeholders})`,
        [wid, ...databaseIds],
      );
      for (const database of databases.rows) databaseNames.set(database.id, database.name);
    }
    const workspaceInfo = (
      await db.query<{ name: string; icon: string | null }>("SELECT name, icon FROM workspaces WHERE id = $1", [wid])
    ).rows[0];
    const iconByType: Record<string, string> = {
      page: "file-text",
      database: "database",
      workspace: workspaceInfo?.icon ?? "settings",
      file: "paperclip",
      comment: "message-circle",
      webhook: "plug",
      integration: "plug",
      group: "users",
      teamspace: "users",
      mail: "mail",
      template: "puzzle",
      automation: "zap",
      domain: "globe",
      data_source: "table",
      property: "settings",
      record: "file-text",
      view: "table",
      token: "lock",
      admin: "shield",
      scim: "shield",
      sso: "shield",
      retention: "archive",
      legal_hold: "lock",
      export: "download",
      import: "upload",
      oauth: "plug",
      mcp: "plug",
    };
    const labelByType: Record<string, string> = {
      page: "Page",
      database: "Database",
      workspace: workspaceInfo?.name ?? "Workspace",
      file: "File",
      comment: "Comment",
      webhook: "Webhook",
      integration: "Integration",
      group: "Group",
      teamspace: "Teamspace",
      mail: "Email account",
      template: "Template",
      automation: "Automation",
      domain: "Domain",
      data_source: "Data source",
      property: "Property",
      record: "Record",
      view: "View",
      token: "Token",
      admin: "Administration",
      scim: "SCIM",
      sso: "SSO",
      retention: "Retention",
      legal_hold: "Legal hold",
      export: "Export",
      import: "Import",
      oauth: "OAuth application",
      mcp: "MCP server",
    };
    const enriched = rows.rows.map((row) => {
      const metadata = (row.metadata ?? {}) as Record<string, unknown>;
      const snapshot = (metadata.snapshot ?? {}) as { title?: unknown };
      let resourceTitle: string;
      let resourceIcon: string | null = iconByType[row.resource_type] ?? "file-text";
      if (row.resource_type === "page") {
        const detail = pageDetails.get(row.resource_id);
        resourceTitle =
          detail?.title?.trim() || (typeof snapshot.title === "string" ? snapshot.title.trim() : "") || "Untitled";
        resourceIcon = detail?.icon ?? resourceIcon;
      } else if (row.resource_type === "database") {
        resourceTitle =
          databaseNames.get(row.resource_id) ?? (typeof metadata.name === "string" ? metadata.name : "Database");
      } else if (row.resource_type === "workspace") {
        resourceTitle = workspaceInfo?.name ?? "Workspace";
      } else {
        resourceTitle =
          (typeof metadata.title === "string" && metadata.title) ||
          (typeof metadata.name === "string" && metadata.name) ||
          labelByType[row.resource_type] ||
          "Workspace";
      }
      return {
        id: row.id,
        action: row.action,
        resourceType: row.resource_type,
        resourceId: row.resource_id,
        resourceTitle,
        resourceIcon,
        actorId: row.actor_id,
        actorName: row.actor_name,
        metadata,
        createdAt: row.created_at,
        count: 1,
      };
    });
    const grouped: typeof enriched = [];
    for (const item of enriched) {
      const previous = grouped[grouped.length - 1];
      const sameTarget =
        previous &&
        previous.action === item.action &&
        previous.resourceType === item.resourceType &&
        previous.resourceId === item.resourceId &&
        (previous.actorId ?? null) === (item.actorId ?? null);
      const closeInTime =
        previous &&
        Math.abs(new Date(previous.createdAt).getTime() - new Date(item.createdAt).getTime()) <= 15 * 60 * 1000;
      if (sameTarget && closeInTime) {
        previous.count += 1;
        continue;
      }
      grouped.push(item);
    }
    return { activity: grouped };
  });

  // -------------------------------------------------------------------------
  // Yjs CRDT collaboration (Y.Doc per page, persisted in PostgreSQL)
  // -------------------------------------------------------------------------
  app.get("/api/pages/:pageId/yjs", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const doc = await getYDoc(pageId, page.workspace_id);
    return { pageId, state: encodeYjs(Y.encodeStateAsUpdate(doc)) };
  });

  app.post("/api/pages/:pageId/yjs/update", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    const access = await requirePageAccess(db, {
      workspaceId: page.workspace_id,
      auth,
      pageId,
      action: "edit_content",
    });
    assertPageUnlocked(access);
    const input = z.object({ update: z.string().min(1).max(5_000_000) }).parse(request.body);
    const update = decodeYjs(input.update);
    const doc = await getYDoc(pageId, page.workspace_id);
    Y.applyUpdate(doc, update);
    const state = await persistYDoc(pageId, page.workspace_id, doc);
    realtime.broadcastPage(pageId, { type: "yjs.update", update: input.update, actorId: auth.userId });
    await publishEvent(db, {
      workspaceId: page.workspace_id,
      type: "page.content_updated",
      aggregateType: "page",
      aggregateId: pageId,
      payload: { pageId, bytes: update.byteLength },
    }).catch(() => undefined);
    return { ok: true, state };
  });

  // HTTP Yjs transport for public links (also used as fallback where WebSockets are unavailable, e.g. serverless).
  app.get("/api/public/pages/:slug/yjs", async (request) => {
    const { slug } = z.object({ slug: z.string() }).parse(request.params);
    const since = z.object({ since: z.coerce.number().int().min(0).optional() }).parse(request.query).since;
    const target = await findEditablePublicPage(db, slug);
    if (!target) throw errors.notFound("Public page not found");
    const doc = await getYDoc(target.page.id, target.page.workspace_id);
    const revision = await getYDocRevision(target.page.id);
    if (since !== undefined && since === revision) return { revision, unchanged: true };
    return { revision, state: encodeYjs(Y.encodeStateAsUpdate(doc)) };
  });

  app.post("/api/public/pages/:slug/yjs/update", async (request) => {
    const { slug } = z.object({ slug: z.string() }).parse(request.params);
    const input = z
      .object({
        update: z.string().min(1).max(5_000_000),
        guestId: z.string().max(80).optional(),
      })
      .parse(request.body);
    const target = await findEditablePublicPage(db, slug);
    if (!target) throw errors.notFound("Public page not found");
    if (target.page.is_locked) throw errors.forbidden("Page is locked");
    const update = decodeYjs(input.update);
    const doc = await getYDoc(target.page.id, target.page.workspace_id);
    Y.applyUpdate(doc, update);
    await persistYDoc(target.page.id, target.page.workspace_id, doc);
    realtime.broadcastPage(target.page.id, {
      type: "yjs.update",
      update: input.update,
      actorId: `public:${input.guestId ?? "guest"}`,
    });
    return { ok: true, revision: await getYDocRevision(target.page.id) };
  });

  // -------------------------------------------------------------------------
  // Realtime WebSocket (FUN-065, FUN-066, FUN-071, FUN-072, FUN-154)
  // -------------------------------------------------------------------------
  app.get("/ws", { websocket: true }, async (socket: WebSocket, request) => {
    // CSWSH protection: browsers send Origin; only configured app origins are accepted.
    const requestOrigin = request.headers.origin;
    if (requestOrigin) {
      try {
        const origin = new URL(requestOrigin).origin;
        const allowedOrigins = new Set<string>();
        for (const candidate of [ctx.config.webOrigin, ctx.config.publicUrl]) {
          try {
            allowedOrigins.add(new URL(candidate).origin);
          } catch {
            // ignore invalid configuration
          }
        }
        if (!allowedOrigins.has(origin)) {
          socket.close(4003, "forbidden_origin");
          return;
        }
      } catch {
        socket.close(4003, "forbidden_origin");
        return;
      }
    }
    const query = z
      .object({
        workspaceId: z.string().optional(),
        pageId: z.string().optional(),
        slug: z.string().max(200).optional(),
        guestId: z.string().max(80).optional(),
        guestName: z.string().max(60).optional(),
      })
      .parse(request.query);
    const auth = await resolveAuth(db, request);
    let publicGuest: { slug: string; id: string } | null = null;
    if (!auth) {
      if (!query.pageId || !query.slug) {
        socket.close(4001, "unauthorized");
        return;
      }
      const publicTarget = await findEditablePublicPage(db, query.slug).catch(() => null);
      if (!publicTarget || publicTarget.page.id !== query.pageId) {
        socket.close(4003, "forbidden");
        return;
      }
      publicGuest = {
        slug: query.slug,
        id: /^[A-Za-z0-9_-]{6,80}$/.test(query.guestId ?? "")
          ? query.guestId!
          : `guest_${Math.random().toString(36).slice(2, 12)}`,
      };
    }
    if (!query.pageId && !query.workspaceId) {
      socket.close(4000, "missing_scope");
      return;
    }
    let pageId = query.pageId ?? null;
    let workspaceId = query.workspaceId ?? null;
    if (!publicGuest) {
      try {
        if (pageId) {
          const page = await getPageRow(db, pageId);
          workspaceId = page.workspace_id;
          await requirePageAccess(db, {
            workspaceId: page.workspace_id,
            auth: auth!,
            pageId,
            action: "view",
          });
        } else if (workspaceId) {
          if (auth!.kind === "token" && auth!.workspaceId && auth!.workspaceId !== workspaceId) throw errors.notFound();
          const member = await db.query(
            "SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' AND (expires_at IS NULL OR expires_at > now())",
            [workspaceId, auth!.userId],
          );
          if (!member.rows[0]) throw errors.notFound();
          const pageRows = await db.query<{ id: string }>(
            "SELECT id FROM pages WHERE workspace_id = $1 AND deleted_at IS NULL LIMIT 1",
            [workspaceId],
          );
          pageId = pageRows.rows[0]?.id ?? `workspace:${workspaceId}`;
        }
      } catch {
        socket.close(4003, "forbidden");
        return;
      }
    }
    let client: RealtimeClient;
    if (publicGuest) {
      const publicTarget = await findEditablePublicPage(db, publicGuest.slug).catch(() => null);
      if (!publicTarget || publicTarget.page.id !== pageId) {
        socket.close(4003, "forbidden");
        return;
      }
      workspaceId = publicTarget.page.workspace_id;
      const palette = ["#38bdf8", "#f472b6", "#4ade80", "#fbbf24", "#a78bfa", "#fb7185"];
      let hash = 0;
      for (const char of publicGuest.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
      const preferredName = (query.guestName ?? "").trim().slice(0, 40);
      client = {
        socket,
        userId: `public_${publicGuest.id}`,
        userName: preferredName || `Guest ${publicGuest.id.slice(-4).toUpperCase()}`,
        workspaceId: workspaceId!,
        pageId: pageId!,
        color: palette[hash % palette.length]!,
        icon: null,
        alive: true,
      };
    } else {
      const userRow = await db.query<{ name: string; avatar_color: string; avatar_icon: string | null }>(
        "SELECT name, avatar_color, avatar_icon FROM users WHERE id = $1",
        [auth!.userId],
      );
      client = {
        socket,
        userId: auth!.userId,
        userName: userRow.rows[0]?.name ?? "User",
        workspaceId: workspaceId!,
        pageId: pageId!,
        color: userRow.rows[0]?.avatar_color ?? "#2352D8",
        icon: userRow.rows[0]?.avatar_icon ?? null,
        alive: true,
      };
    }
    realtime.join(client);
    socket.send(
      JSON.stringify({
        type: "hello",
        pageId: client.pageId,
        userId: client.userId,
        presence: realtime.presence(client.pageId),
      }),
    );
    socket.on("message", (raw: Buffer | string) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(typeof raw === "string" ? raw : raw.toString("utf8")) as Record<string, unknown>;
      } catch {
        return;
      }
      if (message.type === "ping") {
        socket.send(JSON.stringify({ type: "pong", timestamp: Date.now() }));
      } else if (message.type === "presence.cursor") {
        client.cursor = {
          ...(typeof message.blockId === "string" ? { blockId: message.blockId } : {}),
          ...(typeof message.offset === "number" ? { offset: message.offset } : {}),
        };
        realtime.broadcastPage(client.pageId, {
          type: "presence.update",
          presence: realtime.presence(client.pageId),
        });
      } else if (message.type === "presence.selection") {
        client.cursor = typeof message.blockId === "string" ? { blockId: message.blockId } : undefined;
        realtime.broadcastPage(client.pageId, {
          type: "presence.update",
          presence: realtime.presence(client.pageId),
        });
      } else if (message.type === "yjs.sync") {
        void (async () => {
          try {
            const doc = await getYDoc(client.pageId, client.workspaceId);
            const stateVector = typeof message.stateVector === "string" ? decodeYjs(message.stateVector) : undefined;
            const diff = Y.encodeStateAsUpdate(doc, stateVector);
            socket.send(JSON.stringify({ type: "yjs.sync", update: encodeYjs(diff) }));
          } catch {
            socket.send(JSON.stringify({ type: "yjs.error", error: "sync_failed" }));
          }
        })();
      } else if (message.type === "yjs.awareness" && typeof message.update === "string") {
        realtime.broadcastPage(client.pageId, {
          type: "yjs.awareness",
          update: message.update,
          actorId: client.userId,
        });
      } else if (message.type === "yjs.update" && typeof message.update === "string") {
        const updateText = message.update;
        void (async () => {
          try {
            if (publicGuest) {
              const current = await findEditablePublicPage(db, publicGuest.slug);
              if (!current || current.page.id !== client.pageId) throw errors.forbidden();
              assertPageUnlocked(current);
            } else {
              const access = await requirePageAccess(db, {
                workspaceId: client.workspaceId,
                auth: auth!,
                pageId: client.pageId,
                action: "edit_content",
              });
              assertPageUnlocked(access);
            }
            const update = decodeYjs(updateText);
            const doc = await getYDoc(client.pageId, client.workspaceId);
            Y.applyUpdate(doc, update);
            await persistYDoc(client.pageId, client.workspaceId, doc);
            realtime.broadcastPage(client.pageId, {
              type: "yjs.update",
              update: updateText,
              actorId: client.userId,
            });
          } catch {
            socket.send(JSON.stringify({ type: "yjs.error", error: "update_rejected" }));
          }
        })();
      }
    });
    socket.on("close", () => realtime.leave(client));
    socket.on("error", () => realtime.leave(client));
  });

  void listBlocksFlat;
}
