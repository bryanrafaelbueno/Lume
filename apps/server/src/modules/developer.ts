import type { Capability } from "@lume/core";
import { normalizeCapabilities } from "@lume/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { getMembership } from "../lib/access";
import { createApiToken, requireAuth, requireUserId } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";

const VALID_CAPABILITIES: Capability[] = [
  "read_content",
  "insert_content",
  "update_content",
  "read_comments",
  "insert_comments",
  "read_user_info_with_email",
  "read_user_info_without_email",
  "view_agents",
  "edit_agents",
];

export function registerDeveloperRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get("/api/tokens", async (request) => {
    const userId = requireUserId(request);
    const rows = await db.query<{ id: string; name: string; kind: string; workspace_id: string | null; token_prefix: string; capabilities: string[]; created_at: string; last_used_at: string | null; expires_at: string | null; revoked_at: string | null }>(
      "SELECT id, name, kind, workspace_id, token_prefix, capabilities, created_at, last_used_at, expires_at, revoked_at FROM api_tokens WHERE user_id = $1 ORDER BY created_at DESC",
      [userId],
    );
    return {
      tokens: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        workspaceId: row.workspace_id,
        prefix: row.token_prefix,
        capabilities: row.capabilities,
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
      })),
    };
  });

  app.post("/api/tokens", async (request, reply) => {
    const auth = requireAuth(request);
    if (auth.kind !== "session") throw errors.forbidden("Criação de tokens exige sessão de usuário");
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        workspaceId: z.string().nullable().optional(),
        kind: z.enum(["pat", "internal", "service", "mcp"]).default("pat"),
        capabilities: z.array(z.enum(VALID_CAPABILITIES as [Capability, ...Capability[]])).min(1),
        expiresAt: z.string().datetime().nullable().optional(),
      })
      .parse(request.body);
    if (input.workspaceId) {
      const membership = await getMembership(db, input.workspaceId, auth.userId);
      if (!membership) throw errors.notFound("Workspace não encontrado");
      if (input.kind === "service" && !["owner", "admin"].includes(membership.role)) throw errors.forbidden("Service tokens exigem papel owner ou admin");
    }
    const capabilities = normalizeCapabilities(input.capabilities);
    if (capabilities.includes("read_user_info_with_email")) {
      // Token capability grant is explicit; no extra restriction.
    }
    const created = await createApiToken(db, {
      userId: auth.userId,
      workspaceId: input.workspaceId ?? null,
      name: input.name,
      kind: input.kind,
      capabilities,
      expiresAt: input.expiresAt ?? null,
    });
    await recordAudit(db, { workspaceId: input.workspaceId ?? null, actorId: auth.userId, action: "token.created", resourceType: "api_token", resourceId: created.id, metadata: { name: input.name, kind: input.kind, capabilities } });
    reply.code(201);
    return { token: created.token, id: created.id, prefix: created.prefix, capabilities, warning: "Guarde o token; ele não será exibido novamente." };
  });

  app.delete("/api/tokens/:tokenId", async (request) => {
    const userId = requireUserId(request);
    const { tokenId } = z.object({ tokenId: z.string() }).parse(request.params);
    const result = await db.query<{ workspace_id: string | null }>("UPDATE api_tokens SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING workspace_id", [tokenId, userId]);
    if (!result.rows[0]) throw errors.notFound("Token não encontrado");
    await recordAudit(db, { workspaceId: result.rows[0].workspace_id, actorId: userId, action: "token.revoked", resourceType: "api_token", resourceId: tokenId });
    return { ok: true };
  });
}
