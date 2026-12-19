import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";

const EMOJI_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const ALLOWED_EMOJI_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"]);

function normalizeEmojiName(raw: string): string {
  const name = raw.trim().toLowerCase().replace(/\s+/g, "-");
  if (!EMOJI_NAME_PATTERN.test(name)) {
    throw errors.validation("Emoji names must use 1-40 letters, numbers, hyphens or underscores.");
  }
  return name;
}

interface EmojiRow {
  id: string;
  workspace_id: string;
  name: string;
  file_id: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

function emojiJson(row: EmojiRow, currentUserId: string, canManageWorkspace: boolean) {
  return {
    id: row.id,
    name: row.name,
    fileId: row.file_id,
    url: `/api/icons/file/${row.file_id}`,
    createdBy: row.created_by,
    createdByName: row.created_by_name || "Workspace member",
    isOwner: row.created_by === currentUserId,
    canManage: row.created_by === currentUserId || canManageWorkspace,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

async function getEmojiRow(ctx: AppContext, workspaceId: string, emojiId: string): Promise<EmojiRow> {
  const result = await ctx.db.query<EmojiRow>(
    `SELECT e.*, u.name AS created_by_name FROM workspace_emojis e
     LEFT JOIN users u ON u.id = e.created_by
     WHERE e.workspace_id = $1 AND e.id = $2`,
    [workspaceId, emojiId],
  );
  const emoji = result.rows[0];
  if (!emoji) throw errors.notFound("Emoji not found");
  return emoji;
}

async function validateEmojiFile(ctx: AppContext, workspaceId: string, fileId: string) {
  const file = await ctx.db.query<{ id: string; mime_type: string; status: string; deleted_at: string | null }>(
    "SELECT id, mime_type, status, deleted_at FROM files WHERE id = $1 AND workspace_id = $2",
    [fileId, workspaceId],
  );
  const row = file.rows[0];
  if (!row || row.deleted_at || row.status !== "uploaded" || !ALLOWED_EMOJI_MIME.has(row.mime_type)) {
    throw errors.validation("Upload an image file (SVG, PNG, JPG, WebP or GIF) before creating a custom emoji.");
  }
}

export function registerEmojiRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get("/api/workspaces/:wid/emojis", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace, membership } = await requireWorkspaceMember(db, wid, auth.userId);
    const canManageWorkspace = ["owner", "admin"].includes(membership.role);
    const restrictCreation = workspace.settings.restrictCustomEmojiCreation === true;
    const rows = await db.query<EmojiRow>(
      `SELECT e.*, u.name AS created_by_name FROM workspace_emojis e
       JOIN files f ON f.id = e.file_id
       LEFT JOIN users u ON u.id = e.created_by
       WHERE e.workspace_id = $1 AND f.deleted_at IS NULL
       ORDER BY lower(e.name) ASC`,
      [wid],
    );
    return {
      emojis: rows.rows.map((row) => emojiJson(row, auth.userId, canManageWorkspace)),
      restrictCreation,
      canCreate: !restrictCreation || canManageWorkspace,
    };
  });

  app.post("/api/workspaces/:wid/emojis", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace, membership } = await requireWorkspaceMember(db, wid, auth.userId);
    const canManageWorkspace = ["owner", "admin"].includes(membership.role);
    if (workspace.settings.restrictCustomEmojiCreation === true && !canManageWorkspace) {
      throw errors.forbidden("Only workspace owners and admins can add custom emojis");
    }
    const input = z
      .object({ name: z.string().trim().min(1).max(60), fileId: z.string().min(1) })
      .parse(request.body ?? {});
    const name = normalizeEmojiName(input.name);
    await validateEmojiFile(ctx, wid, input.fileId);
    const duplicate = await db.query<{ id: string }>(
      "SELECT id FROM workspace_emojis WHERE workspace_id = $1 AND lower(name) = $2",
      [wid, name],
    );
    if (duplicate.rows[0]) throw errors.conflict("An emoji with this name already exists");
    const id = newId("emo");
    await db.query(
      "INSERT INTO workspace_emojis (id, workspace_id, name, file_id, created_by) VALUES ($1, $2, $3, $4, $5)",
      [id, wid, name, input.fileId, auth.userId],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "workspace.emoji_created",
      resourceType: "emoji",
      resourceId: id,
      metadata: { name, fileId: input.fileId },
    });
    reply.code(201);
    return { emoji: emojiJson(await getEmojiRow(ctx, wid, id), auth.userId, canManageWorkspace) };
  });

  app.patch("/api/workspaces/:wid/emojis/:emojiId", async (request) => {
    const { wid, emojiId } = z.object({ wid: z.string(), emojiId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    const canManageWorkspace = ["owner", "admin"].includes(membership.role);
    const emoji = await getEmojiRow(ctx, wid, emojiId);
    if (emoji.created_by !== auth.userId && !canManageWorkspace) {
      throw errors.forbidden("Only the emoji creator or a workspace admin can edit this emoji");
    }
    const input = z.object({ name: z.string().trim().min(1).max(60) }).parse(request.body ?? {});
    const name = normalizeEmojiName(input.name);
    const duplicate = await db.query<{ id: string }>(
      "SELECT id FROM workspace_emojis WHERE workspace_id = $1 AND lower(name) = $2 AND id <> $3",
      [wid, name, emojiId],
    );
    if (duplicate.rows[0]) throw errors.conflict("An emoji with this name already exists");
    await db.query("UPDATE workspace_emojis SET name = $3, updated_at = now() WHERE workspace_id = $1 AND id = $2", [
      wid,
      emojiId,
      name,
    ]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "workspace.emoji_updated",
      resourceType: "emoji",
      resourceId: emojiId,
      metadata: { name },
    });
    return { emoji: emojiJson(await getEmojiRow(ctx, wid, emojiId), auth.userId, canManageWorkspace) };
  });

  app.delete("/api/workspaces/:wid/emojis/:emojiId", async (request) => {
    const { wid, emojiId } = z.object({ wid: z.string(), emojiId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    const canManageWorkspace = ["owner", "admin"].includes(membership.role);
    const emoji = await getEmojiRow(ctx, wid, emojiId);
    if (emoji.created_by !== auth.userId && !canManageWorkspace) {
      throw errors.forbidden("Only the emoji creator or a workspace admin can delete this emoji");
    }
    await db.query("DELETE FROM workspace_emojis WHERE workspace_id = $1 AND id = $2", [wid, emojiId]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "workspace.emoji_deleted",
      resourceType: "emoji",
      resourceId: emojiId,
      metadata: { name: emoji.name },
    });
    return { ok: true };
  });
}
