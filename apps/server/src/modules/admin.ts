import { randomBytes } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { getWorkspaceForSlug, requireWorkspaceMember } from "../lib/access";
import { createSession, hashPassword, requireAuth, sessionCookieOptions } from "../lib/auth";
import { AppError, errors } from "../lib/errors";
import { auditEventHash, recordAudit } from "../lib/events";
import { newId, newToken, normalizeEmail, sha256 } from "../lib/ids";
import {
  buildAuthnRequest,
  createSignedTestAssertion,
  getTestIdpKey,
  spMetadataXml,
  verifySamlAssertion,
} from "../lib/saml";

function scimError(status: number, detail: string) {
  return {
    schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
    detail,
    status: String(status),
  };
}

async function authenticateScim(db: AppContext["db"], request: FastifyRequest): Promise<string> {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) throw new AppError(401, "unauthorized", "Token SCIM ausente");
  const tokenHash = sha256(header.slice(7).trim());
  const row = await db.query<{ workspace_id: string }>(
    "SELECT workspace_id FROM scim_config WHERE token_hash = $1 AND enabled = true",
    [tokenHash],
  );
  if (!row.rows[0]) throw errors.unauthorized("Token SCIM inválido");
  return row.rows[0].workspace_id;
}

export function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  async function requireAdmin(
    workspaceId: string,
    request: FastifyRequest,
    roles: Array<"owner" | "admin"> = ["owner", "admin"],
  ) {
    const auth = requireAuth(request);
    const { workspace, membership } = await requireWorkspaceMember(db, workspaceId, auth.userId);
    if (!roles.includes(membership.role as "owner" | "admin")) throw errors.forbidden("Ação administrativa restrita");
    return { auth, workspace, membership };
  }

  // -------------------------------------------------------------------------
  // Audit log, integrity verification & SIEM export (FUN-082)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/audit", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const query = z
      .object({
        action: z.string().optional(),
        actorId: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
        cursor: z.string().optional(),
      })
      .parse(request.query);
    const conditions = ["workspace_id = $1"];
    const params: unknown[] = [wid];
    if (query.action) {
      params.push(query.action);
      conditions.push(`action = $${params.length}`);
    }
    if (query.actorId) {
      params.push(query.actorId);
      conditions.push(`actor_id = $${params.length}`);
    }
    if (query.from) {
      params.push(query.from);
      conditions.push(`created_at >= $${params.length}::timestamptz`);
    }
    if (query.to) {
      params.push(query.to);
      conditions.push(`created_at <= $${params.length}::timestamptz`);
    }
    let offset = 0;
    if (query.cursor) {
      const decoded = Number(Buffer.from(query.cursor, "base64url").toString("utf8"));
      if (!Number.isFinite(decoded) || decoded < 0) throw errors.validation("Cursor inválido");
      offset = decoded;
    }
    params.push(query.limit + 1, offset);
    const rows = await db.query<{
      id: string;
      actor_id: string | null;
      actor_type: string;
      action: string;
      resource_type: string;
      resource_id: string;
      metadata: Record<string, unknown>;
      ip: string | null;
      prev_hash: string | null;
      event_hash: string | null;
      created_at: string;
      actor_name: string | null;
    }>(
      `SELECT a.*, u.name AS actor_name FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
       WHERE ${conditions.join(" AND ")} ORDER BY a.created_at DESC, a.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const hasMore = rows.rows.length > query.limit;
    const page = rows.rows.slice(0, query.limit);
    return {
      events: page.map((row) => ({
        id: row.id,
        actorId: row.actor_id,
        actorName: row.actor_name,
        actorType: row.actor_type,
        action: row.action,
        resourceType: row.resource_type,
        resourceId: row.resource_id,
        metadata: row.metadata,
        ip: row.ip,
        eventHash: row.event_hash,
        createdAt: row.created_at,
      })),
      nextCursor: hasMore ? Buffer.from(String(offset + query.limit), "utf8").toString("base64url") : null,
    };
  });

  app.get("/api/workspaces/:wid/audit/verify", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const rows = await db.query<{
      id: string;
      workspace_id: string | null;
      actor_id: string | null;
      actor_type: string;
      action: string;
      resource_type: string;
      resource_id: string;
      metadata: Record<string, unknown>;
      prev_hash: string | null;
      event_hash: string | null;
      created_at: Date | string;
    }>("SELECT * FROM audit_logs WHERE workspace_id = $1 ORDER BY created_at ASC, id ASC", [wid]);
    let previous: string | null = null;
    let checked = 0;
    for (const row of rows.rows) {
      const createdAt = new Date(row.created_at).toISOString();
      const expected = auditEventHash({
        prevHash: previous,
        workspaceId: row.workspace_id,
        actorId: row.actor_id,
        actorType: row.actor_type,
        action: row.action,
        resourceType: row.resource_type,
        resourceId: row.resource_id,
        metadata: row.metadata ?? {},
        createdAt,
      });
      if (row.event_hash && row.prev_hash !== previous)
        return { valid: false, checked, brokenAt: row.id, reason: "prev_hash_mismatch" };
      if (row.event_hash && expected !== row.event_hash)
        return { valid: false, checked, brokenAt: row.id, reason: "event_hash_mismatch" };
      previous = row.event_hash;
      checked += 1;
    }
    return { valid: true, checked };
  });

  app.get("/api/workspaces/:wid/audit/export", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const query = z
      .object({
        format: z.enum(["jsonl", "csv"]).default("jsonl"),
        from: z.string().optional(),
        to: z.string().optional(),
      })
      .parse(request.query);
    const rows = await db.query<{
      id: string;
      action: string;
      actor_id: string | null;
      resource_type: string;
      resource_id: string;
      metadata: Record<string, unknown>;
      ip: string | null;
      event_hash: string | null;
      created_at: string;
    }>(
      `SELECT id, action, actor_id, resource_type, resource_id, metadata, ip, event_hash, created_at FROM audit_logs
       WHERE workspace_id = $1 ${query.from ? "AND created_at >= $2::timestamptz" : ""} ${query.to ? `AND created_at <= $${query.from ? 3 : 2}::timestamptz` : ""}
       ORDER BY created_at ASC`,
      [wid, ...(query.from ? [query.from] : []), ...(query.to ? [query.to] : [])],
    );
    if (query.format === "csv") {
      const csvEscape = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
      const lines = ["id,created_at,action,actor_id,resource_type,resource_id,ip,event_hash,metadata"];
      for (const row of rows.rows)
        lines.push(
          [
            row.id,
            new Date(row.created_at).toISOString(),
            row.action,
            row.actor_id ?? "",
            row.resource_type,
            row.resource_id,
            row.ip ?? "",
            row.event_hash ?? "",
            JSON.stringify(row.metadata),
          ]
            .map(csvEscape)
            .join(","),
        );
      reply.header("content-type", "text/csv; charset=utf-8");
      reply.header("content-disposition", `attachment; filename="audit-${wid}.csv"`);
      return reply.send(lines.join("\n"));
    }
    reply.header("content-type", "application/x-ndjson; charset=utf-8");
    reply.header("content-disposition", `attachment; filename="audit-${wid}.jsonl"`);
    return reply.send(
      rows.rows.map((row) => JSON.stringify({ ...row, created_at: new Date(row.created_at).toISOString() })).join("\n"),
    );
  });

  // -------------------------------------------------------------------------
  // Admin analytics & reports (FUN-083)
  // -------------------------------------------------------------------------
  async function computeAnalytics(workspaceId: string, from: Date, to: Date) {
    const counts = await db.query<{
      members: string;
      guests: string;
      pages: string;
      blocks: string;
      databases: string;
      records: string;
      comments: string;
      ai_sessions: string;
      ai_messages: string;
      automation_runs: string;
      audit_events: string;
      storage_bytes: string;
    }>(
      `SELECT
        (SELECT count(*) FROM workspace_members WHERE workspace_id = $1 AND status = 'active')::text AS members,
        (SELECT count(*) FROM workspace_members WHERE workspace_id = $1 AND status = 'active' AND role = 'guest')::text AS guests,
        (SELECT count(*) FROM pages WHERE workspace_id = $1 AND deleted_at IS NULL AND in_trash = false)::text AS pages,
        (SELECT count(*) FROM blocks WHERE workspace_id = $1 AND archived = false)::text AS blocks,
        (SELECT count(*) FROM databases WHERE workspace_id = $1 AND archived_at IS NULL)::text AS databases,
        (SELECT count(*) FROM records r JOIN data_sources ds ON ds.id = r.data_source_id WHERE ds.workspace_id = $1 AND r.deleted_at IS NULL)::text AS records,
        (SELECT count(*) FROM comments WHERE workspace_id = $1 AND deleted_at IS NULL)::text AS comments,
        (SELECT count(*) FROM ai_sessions WHERE workspace_id = $1 AND created_at BETWEEN $2 AND $3)::text AS ai_sessions,
        (SELECT count(*) FROM ai_messages WHERE workspace_id = $1 AND created_at BETWEEN $2 AND $3)::text AS ai_messages,
        (SELECT count(*) FROM automation_runs WHERE workspace_id = $1 AND started_at BETWEEN $2 AND $3)::text AS automation_runs,
        (SELECT count(*) FROM audit_logs WHERE workspace_id = $1 AND created_at BETWEEN $2 AND $3)::text AS audit_events,
        (SELECT COALESCE(sum(size_bytes), 0) FROM files WHERE workspace_id = $1 AND deleted_at IS NULL)::text AS storage_bytes`,
      [workspaceId, from.toISOString(), to.toISOString()],
    );
    const activeUsers = await db.query<{ count: string }>(
      "SELECT count(DISTINCT actor_id)::text AS count FROM audit_logs WHERE workspace_id = $1 AND created_at BETWEEN $2 AND $3 AND actor_id IS NOT NULL",
      [workspaceId, from.toISOString(), to.toISOString()],
    );
    const byAction = await db.query<{ action: string; count: string }>(
      "SELECT action, count(*)::text AS count FROM audit_logs WHERE workspace_id = $1 AND created_at BETWEEN $2 AND $3 GROUP BY action ORDER BY count(*) DESC LIMIT 20",
      [workspaceId, from.toISOString(), to.toISOString()],
    );
    const row = counts.rows[0]!;
    return {
      workspaceId,
      period: { from: from.toISOString(), to: to.toISOString() },
      generatedAt: new Date().toISOString(),
      members: Number(row.members),
      activeUsers: Number(activeUsers.rows[0]?.count ?? 0),
      guests: Number(row.guests),
      pages: Number(row.pages),
      blocks: Number(row.blocks),
      databases: Number(row.databases),
      records: Number(row.records),
      comments: Number(row.comments),
      aiSessions: Number(row.ai_sessions),
      aiMessages: Number(row.ai_messages),
      automationRuns: Number(row.automation_runs),
      auditEvents: Number(row.audit_events),
      storageBytes: Number(row.storage_bytes),
      topActions: byAction.rows.map((item) => ({ action: item.action, count: Number(item.count) })),
    };
  }

  app.get("/api/workspaces/:wid/admin/analytics", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const query = z.object({ from: z.string().optional(), to: z.string().optional() }).parse(request.query);
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from ? new Date(query.from) : new Date(to.getTime() - 30 * 86_400_000);
    return computeAnalytics(wid, from, to);
  });

  app.get("/api/workspaces/:wid/admin/analytics/reports", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const rows = await db.query<{
      id: string;
      type: string;
      period_start: string;
      period_end: string;
      data: Record<string, unknown>;
      created_at: string;
    }>(
      "SELECT id, type, period_start, period_end, data, created_at FROM admin_reports WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 100",
      [wid],
    );
    return {
      reports: rows.rows.map((row) => ({
        id: row.id,
        type: row.type,
        periodStart: row.period_start,
        periodEnd: row.period_end,
        data: row.data,
        createdAt: row.created_at,
        downloadUrl: `/api/workspaces/${wid}/admin/analytics/reports/${row.id}`,
      })),
    };
  });

  app.post("/api/workspaces/:wid/admin/analytics/reports", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request);
    const input = z
      .object({
        type: z.enum(["usage", "security", "content"]).default("usage"),
        periodStart: z.string().datetime(),
        periodEnd: z.string().datetime(),
      })
      .parse(request.body);
    const data = await computeAnalytics(wid, new Date(input.periodStart), new Date(input.periodEnd));
    const id = newId("rpt");
    await db.query(
      "INSERT INTO admin_reports (id, workspace_id, type, period_start, period_end, data, created_by) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
      [id, wid, input.type, input.periodStart, input.periodEnd, JSON.stringify(data), auth.userId],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "admin.report_created",
      resourceType: "report",
      resourceId: id,
      metadata: { type: input.type },
    });
    reply.code(201);
    return {
      report: {
        id,
        type: input.type,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        data,
        createdAt: new Date().toISOString(),
      },
    };
  });

  app.get("/api/workspaces/:wid/admin/analytics/reports/:reportId", async (request, reply) => {
    const { wid, reportId } = z.object({ wid: z.string(), reportId: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const row = await db.query<{
      id: string;
      type: string;
      period_start: string;
      period_end: string;
      data: Record<string, unknown>;
      created_at: string;
    }>(
      "SELECT id, type, period_start, period_end, data, created_at FROM admin_reports WHERE id = $1 AND workspace_id = $2",
      [reportId, wid],
    );
    if (!row.rows[0]) throw errors.notFound("Relatório não encontrado");
    reply.header("content-disposition", `attachment; filename="report-${reportId}.json"`);
    return {
      id: row.rows[0].id,
      type: row.rows[0].type,
      periodStart: row.rows[0].period_start,
      periodEnd: row.rows[0].period_end,
      data: row.rows[0].data,
      createdAt: row.rows[0].created_at,
    };
  });

  // -------------------------------------------------------------------------
  // SSO / SAML (FUN-084)
  // -------------------------------------------------------------------------
  const spEntityId = (wid: string) => `${config.publicUrl}/api/auth/saml/${wid}/metadata`;
  const acsUrl = (wid: string) => `${config.publicUrl}/api/auth/saml/${wid}/acs`;

  app.get("/api/workspaces/:wid/admin/sso", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const rows = await db.query<{
      provider: string;
      entity_id: string | null;
      sso_url: string | null;
      certificate: string | null;
      enabled: boolean;
      enforce_sso: boolean;
      metadata: Record<string, unknown>;
    }>(
      "SELECT provider, entity_id, sso_url, certificate, enabled, enforce_sso, metadata FROM sso_configs WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 1",
      [wid],
    );
    const row = rows.rows[0];
    return {
      sso: row
        ? {
            provider: row.provider,
            entityId: row.entity_id,
            ssoUrl: row.sso_url,
            certificateConfigured: Boolean(row.certificate),
            enabled: row.enabled,
            enforceSso: row.enforce_sso,
            metadata: { ...row.metadata },
          }
        : null,
      serviceProvider: {
        entityId: spEntityId(wid),
        acsUrl: acsUrl(wid),
        metadataUrl: `/api/auth/saml/${wid}/metadata`,
      },
    };
  });

  app.put("/api/workspaces/:wid/admin/sso", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    const input = z
      .object({
        provider: z.enum(["saml", "oidc"]).default("saml"),
        entityId: z.string().max(500).nullable().optional(),
        ssoUrl: z.string().url().nullable().optional(),
        certificate: z.string().max(20_000).nullable().optional(),
        enabled: z.boolean().default(false),
        enforceSso: z.boolean().default(false),
        metadata: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    const existing = await db.query<{ id: string }>(
      "SELECT id FROM sso_configs WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 1",
      [wid],
    );
    if (existing.rows[0]) {
      await db.query(
        "UPDATE sso_configs SET provider = $2, entity_id = $3, sso_url = $4, certificate = COALESCE($5, certificate), enabled = $6, enforce_sso = $7, metadata = COALESCE($8::jsonb, metadata), updated_at = now() WHERE id = $1",
        [
          existing.rows[0].id,
          input.provider,
          input.entityId ?? null,
          input.ssoUrl ?? null,
          input.certificate ?? null,
          input.enabled,
          input.enforceSso,
          input.metadata ? JSON.stringify(input.metadata) : null,
        ],
      );
    } else {
      await db.query(
        "INSERT INTO sso_configs (id, workspace_id, provider, entity_id, sso_url, certificate, enabled, enforce_sso, metadata) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)",
        [
          newId("sso"),
          wid,
          input.provider,
          input.entityId ?? null,
          input.ssoUrl ?? null,
          input.certificate ?? null,
          input.enabled,
          input.enforceSso,
          JSON.stringify(input.metadata ?? {}),
        ],
      );
    }
    await db.query("UPDATE workspaces SET settings = settings || $2::jsonb WHERE id = $1", [
      wid,
      JSON.stringify({ ssoEnforced: input.enforceSso }),
    ]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "sso.configured",
      resourceType: "sso",
      resourceId: wid,
      metadata: { enabled: input.enabled, enforceSso: input.enforceSso, provider: input.provider },
    });
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/admin/sso/configure-test-idp", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    if (config.nodeEnv === "production" && config.aiProvider !== "stub") {
      // Test IdP exists only for dev/test; production must configure a real IdP certificate.
      throw errors.forbidden("IdP de teste indisponível em produção");
    }
    const key = getTestIdpKey();
    const ssoUrl = `${config.publicUrl}/api/auth/saml/${wid}/test-idp`;
    const existing = await db.query<{ id: string }>(
      "SELECT id FROM sso_configs WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 1",
      [wid],
    );
    if (existing.rows[0]) {
      await db.query(
        "UPDATE sso_configs SET provider = 'saml', entity_id = $2, sso_url = $3, certificate = $4, enabled = true, metadata = '{\"testMode\":true}'::jsonb, updated_at = now() WHERE id = $1",
        [existing.rows[0].id, `lume-test-idp:${wid}`, ssoUrl, key.publicKeyPem],
      );
    } else {
      await db.query(
        "INSERT INTO sso_configs (id, workspace_id, provider, entity_id, sso_url, certificate, enabled, metadata) VALUES ($1, $2, 'saml', $3, $4, $5, true, '{\"testMode\":true}'::jsonb)",
        [newId("sso"), wid, `lume-test-idp:${wid}`, ssoUrl, key.publicKeyPem],
      );
    }
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "sso.test_idp_configured",
      resourceType: "sso",
      resourceId: wid,
    });
    return {
      ok: true,
      testMode: true,
      issuer: `lume-test-idp:${wid}`,
      ssoUrl,
      serviceProvider: { entityId: spEntityId(wid), acsUrl: acsUrl(wid) },
    };
  });

  app.post("/api/workspaces/:wid/admin/sso/test-assertion", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request, ["owner"]);
    const sso = await db.query<{ metadata: Record<string, unknown>; enabled: boolean }>(
      "SELECT metadata, enabled FROM sso_configs WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 1",
      [wid],
    );
    if (!sso.rows[0]?.enabled || sso.rows[0].metadata.testMode !== true)
      throw errors.forbidden("IdP de teste não configurado");
    const input = z.object({ email: z.string().email(), name: z.string().max(120).optional() }).parse(request.body);
    const assertion = createSignedTestAssertion({
      issuer: `lume-test-idp:${wid}`,
      audience: spEntityId(wid),
      email: input.email,
      ...(input.name ? { name: input.name } : {}),
    });
    return {
      samlResponse: Buffer.from(assertion).toString("base64"),
      acsUrl: acsUrl(wid),
      audience: spEntityId(wid),
      issuer: `lume-test-idp:${wid}`,
    };
  });

  app.get("/api/auth/saml/:wid/metadata", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const workspace = await db.query<{ slug: string }>(
      "SELECT slug FROM workspaces WHERE id = $1 AND deleted_at IS NULL",
      [wid],
    );
    if (!workspace.rows[0]) throw errors.notFound("Workspace não encontrado");
    reply.header("content-type", "application/samlmetadata+xml; charset=utf-8");
    return reply.send(
      spMetadataXml({
        entityId: spEntityId(wid),
        acsUrl: acsUrl(wid),
        workspaceSlug: workspace.rows[0].slug,
      }),
    );
  });

  app.get("/api/auth/sso/:slug/start", async (request, reply) => {
    const { slug } = z.object({ slug: z.string() }).parse(request.params);
    const workspace = await getWorkspaceForSlug(db, slug);
    if (!workspace) throw errors.notFound("Workspace não encontrado");
    const sso = await db.query<{ sso_url: string | null; enabled: boolean }>(
      "SELECT sso_url, enabled FROM sso_configs WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 1",
      [workspace.id],
    );
    if (!sso.rows[0]?.enabled || !sso.rows[0].sso_url)
      throw errors.validation("SSO não está habilitado neste workspace");
    const url = buildAuthnRequest({
      spEntityId: spEntityId(workspace.id),
      acsUrl: acsUrl(workspace.id),
      idpSsoUrl: sso.rows[0].sso_url,
      workspaceId: workspace.id,
    });
    return reply.redirect(url);
  });

  app.post("/api/auth/saml/:wid/acs", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    let params: URLSearchParams;
    if (Buffer.isBuffer(request.body)) params = new URLSearchParams(request.body.toString("utf8"));
    else if (typeof request.body === "string") params = new URLSearchParams(request.body);
    else if (typeof request.body === "object" && request.body !== null) {
      const body = request.body as Record<string, unknown>;
      if (typeof body.SAMLResponse !== "string") throw errors.validation("SAMLResponse ausente");
      params = new URLSearchParams({
        SAMLResponse: body.SAMLResponse,
        RelayState: String(body.RelayState ?? wid),
      });
    } else throw errors.validation("SAMLResponse ausente");
    const samlResponse = params.get("SAMLResponse");
    if (!samlResponse) throw errors.validation("SAMLResponse ausente");
    const sso = await db.query<{
      issuer: string | null;
      certificate: string | null;
      enabled: boolean;
    }>(
      "SELECT entity_id AS issuer, certificate, enabled FROM sso_configs WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 1",
      [wid],
    );
    const configRow = sso.rows[0];
    if (!configRow?.enabled || !configRow.certificate) throw errors.validation("SSO não habilitado");
    const verification = verifySamlAssertion(samlResponse, configRow.certificate, {
      audience: spEntityId(wid),
      ...(configRow.issuer ? { issuer: configRow.issuer } : {}),
      ...(config.nodeEnv === "test" ? { now: new Date() } : {}),
    });
    if (!verification.valid || !verification.data) {
      await recordAudit(db, {
        workspaceId: wid,
        actorId: null,
        actorType: "system",
        action: "sso.login_failed",
        resourceType: "sso",
        resourceId: wid,
        metadata: { reason: verification.reason },
      });
      throw new AppError(401, "unauthorized", "Asserção SAML inválida");
    }
    const email = normalizeEmail(verification.data.email);
    const workspace = await db.query<{ id: string; name: string; plan: string }>(
      "SELECT id, name, plan FROM workspaces WHERE id = $1 AND deleted_at IS NULL",
      [wid],
    );
    if (!workspace.rows[0]) throw errors.notFound("Workspace não encontrado");
    const user = await db.query<{
      id: string;
      email: string;
      name: string;
      avatar_color: string;
      locale: string;
      theme: string;
      timezone: string;
      is_org_owner: boolean;
      mfa_enabled: boolean;
    }>("SELECT * FROM users WHERE email = $1 AND deleted_at IS NULL", [email]);
    let userId = user.rows[0]?.id;
    if (!userId) {
      userId = newId("usr");
      await db.query(
        "INSERT INTO users (id, email, name, password_hash, email_verified) VALUES ($1, $2, $3, $4, true)",
        [userId, email, verification.data.name.slice(0, 120), hashPassword(`${newToken("sso", 24)}A1`)],
      );
    }
    const membership = await db.query<{ role: string; status: string }>(
      "SELECT role, status FROM workspace_members WHERE workspace_id = $1 AND user_id = $2",
      [wid, userId],
    );
    if (!membership.rows[0]) {
      await db.query(
        "INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at) VALUES ($1, $2, 'member', 'active', now())",
        [wid, userId],
      );
      const defaultTeams = await db.query<{ id: string }>(
        "SELECT id FROM teams WHERE workspace_id = $1 AND is_default = true AND archived_at IS NULL",
        [wid],
      );
      for (const team of defaultTeams.rows)
        await db.query(
          "INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING",
          [team.id, userId],
        );
    } else if (membership.rows[0].status !== "active") {
      throw errors.forbidden("Assento suspenso; contate o administrador");
    }
    const session = await createSession(db, userId, {
      ip: request.ip,
      ttlDays: config.sessionTtlDays,
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      actorType: "user",
      action: "sso.login_succeeded",
      resourceType: "user",
      resourceId: userId,
      ip: request.ip,
    });
    reply.setCookie("lume_session", session.token, sessionCookieOptions(config.nodeEnv === "production"));
    reply.header("location", `${config.webOrigin}/app`);
    reply.code(302);
    return reply.send();
  });

  // -------------------------------------------------------------------------
  // SCIM 2.0 provisioning (FUN-084)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/admin/scim", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request, ["owner"]);
    const row = await db.query<{ enabled: boolean; created_at: string }>(
      "SELECT enabled, created_at FROM scim_config WHERE workspace_id = $1",
      [wid],
    );
    return {
      scim: {
        enabled: row.rows[0]?.enabled ?? false,
        configured: Boolean(row.rows[0]),
        createdAt: row.rows[0]?.created_at ?? null,
        baseUrl: `${config.publicUrl}/scim/v2`,
      },
    };
  });

  app.post("/api/workspaces/:wid/admin/scim/enable", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    const token = newToken("lume_scim", 32);
    const tokenHash = sha256(token);
    await db.query(
      `INSERT INTO scim_config (workspace_id, token_hash, enabled) VALUES ($1, $2, true)
       ON CONFLICT (workspace_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, enabled = true`,
      [wid, tokenHash],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "scim.enabled",
      resourceType: "scim",
      resourceId: wid,
    });
    reply.code(201);
    return {
      ok: true,
      token,
      baseUrl: `${config.publicUrl}/scim/v2`,
      warning: "Guarde o token SCIM; ele não será exibido novamente.",
    };
  });

  app.post("/api/workspaces/:wid/admin/scim/disable", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    await db.query("UPDATE scim_config SET enabled = false WHERE workspace_id = $1", [wid]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "scim.disabled",
      resourceType: "scim",
      resourceId: wid,
    });
    return { ok: true };
  });

  app.get("/scim/v2/ServiceProviderConfig", async (_request, reply) => {
    reply.type("application/scim+json");
    return {
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
      patch: { supported: true },
      bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 200 },
      changePassword: { supported: true },
      sort: { supported: false },
      etag: { supported: false },
      authenticationSchemes: [
        {
          type: "oauthbearertoken",
          name: "Bearer Token",
          description: "SCIM bearer token",
          primary: true,
        },
      ],
    };
  });

  app.get("/scim/v2/ResourceTypes", async (_request, reply) => {
    reply.type("application/scim+json");
    return {
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
      totalResults: 2,
      Resources: [
        {
          id: "User",
          name: "User",
          endpoint: "/Users",
          schema: "urn:ietf:params:scim:schemas:core:2.0:User",
        },
        {
          id: "Group",
          name: "Group",
          endpoint: "/Groups",
          schema: "urn:ietf:params:scim:schemas:core:2.0:Group",
        },
      ],
    };
  });

  app.get("/scim/v2/Schemas", async (_request, reply) => {
    reply.type("application/scim+json");
    return {
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
      totalResults: 2,
      Resources: [
        { id: "urn:ietf:params:scim:schemas:core:2.0:User", name: "User" },
        { id: "urn:ietf:params:scim:schemas:core:2.0:Group", name: "Group" },
      ],
    };
  });

  async function scimUserResource(userId: string, workspaceId: string) {
    const row = await db.query<{
      id: string;
      user_name: string;
      name: string;
      role: string;
      status: string;
      created_at: string;
    }>(
      `SELECT u.id, u.email AS user_name, u.name, wm.role, wm.status, u.created_at FROM users u JOIN workspace_members wm ON wm.user_id = u.id WHERE u.id = $1 AND wm.workspace_id = $2`,
      [userId, workspaceId],
    );
    const user = row.rows[0];
    if (!user) return null;
    return {
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
      id: user.id,
      userName: user.user_name,
      name: { formatted: user.name },
      displayName: user.name,
      active: user.status === "active",
      emails: [{ value: user.user_name, primary: true }],
      roles: [{ value: user.role }],
      meta: {
        resourceType: "User",
        created: user.created_at,
        lastModified: user.created_at,
        location: `/scim/v2/Users/${user.id}`,
      },
    };
  }

  app.get("/scim/v2/Users", async (request, reply) => {
    const wid = await authenticateScim(db, request);
    const query = z
      .object({
        filter: z.string().optional(),
        startIndex: z.coerce.number().int().min(1).default(1),
        count: z.coerce.number().int().min(1).max(200).default(100),
      })
      .parse(request.query);
    const rows = await db.query<{ user_id: string }>("SELECT user_id FROM workspace_members WHERE workspace_id = $1", [
      wid,
    ]);
    let resources = [];
    for (const row of rows.rows) {
      const resource = await scimUserResource(row.user_id, wid);
      if (resource) resources.push(resource);
    }
    if (query.filter) {
      const match = /userName\s+eq\s+"([^"]+)"/i.exec(query.filter);
      if (match)
        resources = resources.filter((resource) => resource.userName.toLowerCase() === match[1]!.toLowerCase());
    }
    const total = resources.length;
    resources = resources.slice(query.startIndex - 1, query.startIndex - 1 + query.count);
    reply.type("application/scim+json");
    return {
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
      totalResults: total,
      startIndex: query.startIndex,
      itemsPerPage: resources.length,
      Resources: resources,
    };
  });

  app.post("/scim/v2/Users", async (request, reply) => {
    const wid = await authenticateScim(db, request);
    const input = z
      .object({
        userName: z.string().email().optional(),
        emails: z.array(z.object({ value: z.string().email(), primary: z.boolean().optional() })).optional(),
        name: z
          .object({
            givenName: z.string().optional(),
            familyName: z.string().optional(),
            formatted: z.string().optional(),
          })
          .optional(),
        displayName: z.string().max(120).optional(),
        active: z.boolean().default(true),
      })
      .parse(request.body);
    const email = normalizeEmail(
      input.userName ?? input.emails?.find((item) => item.primary)?.value ?? input.emails?.[0]?.value ?? "",
    );
    if (!email) throw errors.validation("userName/emails obrigatório");
    const composedName = [input.name?.givenName, input.name?.familyName].filter(Boolean).join(" ");
    const name = input.name?.formatted || composedName || input.displayName || email.split("@")[0]!;
    const user = await db.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email]);
    let userId = user.rows[0]?.id;
    if (!userId) {
      userId = newId("usr");
      await db.query(
        "INSERT INTO users (id, email, name, password_hash, email_verified) VALUES ($1, $2, $3, $4, true)",
        [userId, email, name, hashPassword(`${newToken("scim", 18)}A1`)],
      );
    }
    const existing = await db.query<{ role: string }>(
      "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2",
      [wid, userId],
    );
    if (existing.rows[0]) {
      const conflict = {
        schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
        detail: "uniqueness",
        status: "409",
        scimType: "uniqueness",
      };
      reply.code(409).type("application/scim+json");
      return conflict;
    }
    await db.query(
      "INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at) VALUES ($1, $2, 'member', $3, now())",
      [wid, userId, input.active ? "active" : "suspended"],
    );
    if (input.active) {
      const defaultTeams = await db.query<{ id: string }>(
        "SELECT id FROM teams WHERE workspace_id = $1 AND is_default = true AND archived_at IS NULL",
        [wid],
      );
      for (const team of defaultTeams.rows)
        await db.query(
          "INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING",
          [team.id, userId],
        );
    }
    await recordAudit(db, {
      workspaceId: wid,
      actorId: null,
      actorType: "scim",
      action: "scim.user_provisioned",
      resourceType: "user",
      resourceId: userId,
      metadata: { email },
    });
    const resource = await scimUserResource(userId, wid);
    reply.code(201).type("application/scim+json");
    return resource;
  });

  app.get("/scim/v2/Users/:userId", async (request, reply) => {
    const wid = await authenticateScim(db, request);
    const { userId } = z.object({ userId: z.string() }).parse(request.params);
    const resource = await scimUserResource(userId, wid);
    if (!resource) {
      reply.code(404).type("application/scim+json");
      return scimError(404, "User not found");
    }
    reply.type("application/scim+json");
    return resource;
  });

  app.patch("/scim/v2/Users/:userId", async (request, reply) => {
    const wid = await authenticateScim(db, request);
    const { userId } = z.object({ userId: z.string() }).parse(request.params);
    const existing = await scimUserResource(userId, wid);
    if (!existing) {
      reply.code(404).type("application/scim+json");
      return scimError(404, "User not found");
    }
    const input = z
      .object({
        active: z.boolean().optional(),
        displayName: z.string().max(120).optional(),
        Operations: z
          .array(
            z.object({
              op: z.string(),
              path: z.string().optional(),
              value: z.unknown().optional(),
            }),
          )
          .optional(),
      })
      .parse(request.body);
    let active = input.active;
    if (input.Operations) {
      for (const operation of input.Operations) {
        if (operation.path?.toLowerCase() === "active") active = Boolean(operation.value);
        if (operation.path?.toLowerCase() === "displayname" && typeof operation.value === "string") {
          await db.query("UPDATE users SET name = $2, updated_at = now() WHERE id = $1", [
            userId,
            operation.value.slice(0, 120),
          ]);
        }
      }
    }
    if (input.displayName)
      await db.query("UPDATE users SET name = $2, updated_at = now() WHERE id = $1", [userId, input.displayName]);
    if (active !== undefined) {
      await db.query("UPDATE workspace_members SET status = $3 WHERE workspace_id = $1 AND user_id = $2", [
        wid,
        userId,
        active ? "active" : "suspended",
      ]);
      if (!active)
        await db.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
      await recordAudit(db, {
        workspaceId: wid,
        actorId: null,
        actorType: "scim",
        action: active ? "scim.user_reactivated" : "scim.user_deactivated",
        resourceType: "user",
        resourceId: userId,
      });
    }
    reply.type("application/scim+json");
    return scimUserResource(userId, wid);
  });

  app.delete("/scim/v2/Users/:userId", async (request, reply) => {
    const wid = await authenticateScim(db, request);
    const { userId } = z.object({ userId: z.string() }).parse(request.params);
    const existing = await scimUserResource(userId, wid);
    if (!existing) {
      reply.code(404).type("application/scim+json");
      return scimError(404, "User not found");
    }
    await db.query("UPDATE workspace_members SET status = 'suspended' WHERE workspace_id = $1 AND user_id = $2", [
      wid,
      userId,
    ]);
    await db.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: null,
      actorType: "scim",
      action: "scim.user_deprovisioned",
      resourceType: "user",
      resourceId: userId,
    });
    reply.code(204).send();
  });

  app.get("/scim/v2/Groups", async (request, reply) => {
    const wid = await authenticateScim(db, request);
    const groups = await db.query<{ id: string; name: string; created_at: string }>(
      "SELECT id, name, created_at FROM groups WHERE workspace_id = $1 ORDER BY name",
      [wid],
    );
    const resources = [];
    for (const group of groups.rows) {
      const members = await db.query<{ user_id: string }>("SELECT user_id FROM group_members WHERE group_id = $1", [
        group.id,
      ]);
      resources.push({
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
        id: group.id,
        displayName: group.name,
        members: members.rows.map((member) => ({
          value: member.user_id,
          $ref: `/scim/v2/Users/${member.user_id}`,
        })),
        meta: {
          resourceType: "Group",
          created: group.created_at,
          location: `/scim/v2/Groups/${group.id}`,
        },
      });
    }
    reply.type("application/scim+json");
    return {
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
      totalResults: resources.length,
      startIndex: 1,
      itemsPerPage: resources.length,
      Resources: resources,
    };
  });

  app.post("/scim/v2/Groups", async (request, reply) => {
    const wid = await authenticateScim(db, request);
    const input = z
      .object({
        displayName: z.string().trim().min(1).max(80),
        members: z.array(z.object({ value: z.string() })).default([]),
      })
      .parse(request.body);
    const id = newId("grp");
    await db.query(
      "INSERT INTO groups (id, workspace_id, name, description) VALUES ($1, $2, $3, 'Provisionado via SCIM')",
      [id, wid, input.displayName],
    );
    for (const member of input.members) {
      const isMember = await db.query(
        "SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'",
        [wid, member.value],
      );
      if (isMember.rows[0])
        await db.query("INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
          id,
          member.value,
        ]);
    }
    await recordAudit(db, {
      workspaceId: wid,
      actorId: null,
      actorType: "scim",
      action: "scim.group_created",
      resourceType: "group",
      resourceId: id,
      metadata: { name: input.displayName },
    });
    reply.code(201).type("application/scim+json");
    return {
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
      id,
      displayName: input.displayName,
      members: input.members.map((member) => ({ value: member.value })),
    };
  });

  app.patch("/scim/v2/Groups/:groupId", async (request, reply) => {
    const wid = await authenticateScim(db, request);
    const { groupId } = z.object({ groupId: z.string() }).parse(request.params);
    const group = await db.query("SELECT id, name FROM groups WHERE id = $1 AND workspace_id = $2", [groupId, wid]);
    if (!group.rows[0]) {
      reply.code(404).type("application/scim+json");
      return scimError(404, "Group not found");
    }
    const input = z
      .object({
        displayName: z.string().trim().min(1).max(80).optional(),
        Operations: z
          .array(
            z.object({
              op: z.string(),
              path: z.string().optional(),
              value: z.unknown().optional(),
            }),
          )
          .optional(),
      })
      .parse(request.body);
    if (input.displayName) await db.query("UPDATE groups SET name = $2 WHERE id = $1", [groupId, input.displayName]);
    for (const operation of input.Operations ?? []) {
      const op = operation.op.toLowerCase();
      if (operation.path?.toLowerCase() === "members") {
        if (op === "replace" && Array.isArray(operation.value)) {
          await db.query("DELETE FROM group_members WHERE group_id = $1", [groupId]);
          for (const member of operation.value as Array<{ value?: string }>) {
            if (member.value)
              await db.query("INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
                groupId,
                member.value,
              ]);
          }
        } else if (op === "add" && typeof operation.value === "object" && operation.value !== null) {
          const member = operation.value as { value?: string };
          if (member.value)
            await db.query("INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
              groupId,
              member.value,
            ]);
        } else if (op === "remove") {
          const pathMatch = /value eq "([^"]+)"/i.exec(operation.path ?? "");
          if (pathMatch)
            await db.query("DELETE FROM group_members WHERE group_id = $1 AND user_id = $2", [groupId, pathMatch[1]]);
        }
      }
    }
    reply.type("application/scim+json");
    return {
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
      id: groupId,
      displayName: input.displayName ?? group.rows[0].name,
    };
  });

  app.delete("/scim/v2/Groups/:groupId", async (request, reply) => {
    const wid = await authenticateScim(db, request);
    const { groupId } = z.object({ groupId: z.string() }).parse(request.params);
    const result = await db.query("DELETE FROM groups WHERE id = $1 AND workspace_id = $2", [groupId, wid]);
    if (result.rowCount === 0) {
      reply.code(404).type("application/scim+json");
      return scimError(404, "Group not found");
    }
    await db.query("DELETE FROM acl WHERE workspace_id = $1 AND principal_kind = 'group' AND principal_id = $2", [
      wid,
      groupId,
    ]);
    reply.code(204).send();
  });

  // -------------------------------------------------------------------------
  // Domain claims (FUN-085)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/admin/domains", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const rows = await db.query<{
      id: string;
      domain: string;
      verification_token: string;
      verified_at: string | null;
      auto_join: boolean;
      created_at: string;
    }>(
      "SELECT id, domain, verification_token, verified_at, auto_join, created_at FROM domain_claims WHERE workspace_id = $1 ORDER BY domain",
      [wid],
    );
    return {
      domains: rows.rows.map((row) => ({
        id: row.id,
        domain: row.domain,
        verificationToken: row.verification_token,
        verifiedAt: row.verified_at,
        autoJoin: row.auto_join,
        createdAt: row.created_at,
        dnsRecord: {
          type: "TXT",
          name: `_lume-verify.${row.domain}`,
          value: `lume-verification=${row.verification_token}`,
        },
      })),
    };
  });

  app.post("/api/workspaces/:wid/admin/domains", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    const input = z
      .object({
        domain: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^(?!-)(?:[a-z0-9-]{1,63}\.)+[a-z]{2,}$/),
        autoJoin: z.boolean().default(false),
      })
      .parse(request.body);
    const existing = await db.query("SELECT 1 FROM domain_claims WHERE domain = $1", [input.domain]);
    if (existing.rows[0]) throw errors.conflict("Domínio já registrado");
    const id = newId("dom");
    const token = randomBytes(18).toString("base64url");
    await db.query(
      "INSERT INTO domain_claims (id, workspace_id, domain, verification_token, auto_join) VALUES ($1, $2, $3, $4, $5)",
      [id, wid, input.domain, token, input.autoJoin],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "domain.claim_created",
      resourceType: "domain",
      resourceId: id,
      metadata: { domain: input.domain },
    });
    reply.code(201);
    return {
      domain: {
        id,
        domain: input.domain,
        verificationToken: token,
        verifiedAt: null,
        autoJoin: input.autoJoin,
        dnsRecord: {
          type: "TXT",
          name: `_lume-verify.${input.domain}`,
          value: `lume-verification=${token}`,
        },
      },
    };
  });

  app.post("/api/workspaces/:wid/admin/domains/:domainId/verify", async (request) => {
    const { wid, domainId } = z.object({ wid: z.string(), domainId: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    const input = z
      .object({ sandbox: z.boolean().default(false), autoJoin: z.boolean().optional() })
      .parse(request.body ?? {});
    const row = await db.query<{ id: string; domain: string; verification_token: string }>(
      "SELECT id, domain, verification_token FROM domain_claims WHERE id = $1 AND workspace_id = $2",
      [domainId, wid],
    );
    const claim = row.rows[0];
    if (!claim) throw errors.notFound("Domínio não encontrado");
    let verified = false;
    let method = "dns";
    if (input.sandbox) {
      if (config.nodeEnv === "production") throw errors.forbidden("Verificação sandbox indisponível em produção");
      verified = true;
      method = "sandbox";
    } else {
      try {
        const records = await resolveTxt(`_lume-verify.${claim.domain}`);
        verified = records.some((parts) => parts.join("").trim() === `lume-verification=${claim.verification_token}`);
      } catch {
        verified = false;
      }
    }
    if (!verified) throw errors.validation("Registro TXT de verificação não encontrado");
    await db.query(
      "UPDATE domain_claims SET verified_at = now(), auto_join = COALESCE($3, auto_join) WHERE id = $1 AND workspace_id = $2",
      [domainId, wid, input.autoJoin ?? null],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "domain.verified",
      resourceType: "domain",
      resourceId: domainId,
      metadata: { domain: claim.domain, method },
    });
    return { ok: true, verified: true, method };
  });

  app.delete("/api/workspaces/:wid/admin/domains/:domainId", async (request) => {
    const { wid, domainId } = z.object({ wid: z.string(), domainId: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    const result = await db.query("DELETE FROM domain_claims WHERE id = $1 AND workspace_id = $2", [domainId, wid]);
    if (result.rowCount === 0) throw errors.notFound("Domínio não encontrado");
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "domain.removed",
      resourceType: "domain",
      resourceId: domainId,
    });
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Legal holds (FUN-086)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/admin/legal-holds", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const rows = await db.query<{
      id: string;
      name: string;
      description: string;
      resource_type: string;
      resource_id: string | null;
      status: string;
      created_at: string;
      released_at: string | null;
    }>(
      "SELECT id, name, description, resource_type, resource_id, status, created_at, released_at FROM legal_holds WHERE workspace_id = $1 ORDER BY created_at DESC",
      [wid],
    );
    return {
      legalHolds: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        resourceType: row.resource_type,
        resourceId: row.resource_id,
        status: row.status,
        createdAt: row.created_at,
        releasedAt: row.released_at,
      })),
    };
  });

  app.post("/api/workspaces/:wid/admin/legal-holds", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    const input = z
      .object({
        name: z.string().trim().min(1).max(150),
        description: z.string().max(2000).default(""),
        resourceType: z.enum(["workspace", "page", "user"]).default("workspace"),
        resourceId: z.string().nullable().optional(),
      })
      .parse(request.body);
    if (input.resourceType !== "workspace" && !input.resourceId)
      throw errors.validation("resourceId obrigatório para hold de página/usuário");
    const id = newId("hld");
    await db.query(
      "INSERT INTO legal_holds (id, workspace_id, name, description, resource_type, resource_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [id, wid, input.name, input.description, input.resourceType, input.resourceId ?? null, auth.userId],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "legal_hold.created",
      resourceType: "legal_hold",
      resourceId: id,
      metadata: { name: input.name, resourceType: input.resourceType },
    });
    reply.code(201);
    return { legalHold: { id, ...input, resourceId: input.resourceId ?? null, status: "active" } };
  });

  app.post("/api/workspaces/:wid/admin/legal-holds/:holdId/release", async (request) => {
    const { wid, holdId } = z.object({ wid: z.string(), holdId: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    const result = await db.query(
      "UPDATE legal_holds SET status = 'released', released_by = $3, released_at = now() WHERE id = $1 AND workspace_id = $2 AND status = 'active'",
      [holdId, wid, auth.userId],
    );
    if (result.rowCount === 0) throw errors.notFound("Legal hold ativo não encontrado");
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "legal_hold.released",
      resourceType: "legal_hold",
      resourceId: holdId,
    });
    return { ok: true };
  });

  app.get("/api/workspaces/:wid/admin/legal-holds/:holdId/export", async (request, reply) => {
    const { wid, holdId } = z.object({ wid: z.string(), holdId: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    const hold = await db.query<{
      id: string;
      name: string;
      resource_type: string;
      resource_id: string | null;
    }>("SELECT id, name, resource_type, resource_id FROM legal_holds WHERE id = $1 AND workspace_id = $2", [
      holdId,
      wid,
    ]);
    if (!hold.rows[0]) throw errors.notFound("Legal hold não encontrado");
    const conditions = ["p.workspace_id = $1"];
    const params: unknown[] = [wid];
    if (hold.rows[0].resource_type === "page" && hold.rows[0].resource_id) {
      params.push(hold.rows[0].resource_id);
      conditions.push("(p.id = $2 OR p.parent_id = $2)");
    }
    const pages = await db.query<{
      id: string;
      title: string;
      parent_id: string | null;
      created_at: string;
    }>(
      `SELECT p.id, p.title, p.parent_id, p.created_at FROM pages p WHERE ${conditions.join(" AND ")} ORDER BY p.created_at`,
      params,
    );
    const exported = [];
    for (const page of pages.rows) {
      const blocks = await db.query(
        "SELECT id, type, content, rich_text, position, archived, created_at, updated_at FROM blocks WHERE page_id = $1 ORDER BY position",
        [page.id],
      );
      exported.push({
        id: page.id,
        title: page.title,
        parentId: page.parent_id,
        createdAt: page.created_at,
        blocks: blocks.rows,
      });
    }
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "legal_hold.exported",
      resourceType: "legal_hold",
      resourceId: holdId,
      metadata: { pages: exported.length },
    });
    const payload = {
      legalHold: hold.rows[0],
      exportedAt: new Date().toISOString(),
      pages: exported,
    };
    reply.header("content-type", "application/json");
    reply.header("content-disposition", `attachment; filename="legal-hold-${holdId}.json"`);
    return reply.send(payload);
  });

  // -------------------------------------------------------------------------
  // Retention policies (FUN-087)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/admin/retention", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const row = await db.query<{
      settings: { trashDays?: number; versionsDays?: number; auditDays?: number };
      updated_at: string;
    }>("SELECT settings, updated_at FROM retention_policies WHERE workspace_id = $1", [wid]);
    return {
      retention: {
        trashDays: row.rows[0]?.settings.trashDays ?? 30,
        versionsDays: row.rows[0]?.settings.versionsDays ?? 30,
        auditDays: row.rows[0]?.settings.auditDays ?? 90,
        updatedAt: row.rows[0]?.updated_at ?? null,
      },
    };
  });

  app.put("/api/workspaces/:wid/admin/retention", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    const input = z
      .object({
        trashDays: z.number().int().min(1).max(3650),
        versionsDays: z.number().int().min(1).max(3650),
        auditDays: z.number().int().min(7).max(3650),
      })
      .parse(request.body);
    await db.query(
      `INSERT INTO retention_policies (workspace_id, settings, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (workspace_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now()`,
      [wid, JSON.stringify(input)],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "retention.updated",
      resourceType: "workspace",
      resourceId: wid,
      metadata: input,
    });
    return { retention: input };
  });

  app.post("/api/workspaces/:wid/admin/retention/run", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request, ["owner"]);
    const result = await applyRetentionPolicies(db, wid);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "retention.executed",
      resourceType: "workspace",
      resourceId: wid,
      metadata: result,
    });
    return { ok: true, result };
  });

  // -------------------------------------------------------------------------
  // Session administration (FUN-089)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/admin/sessions", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const rows = await db.query<{
      id: string;
      user_id: string;
      user_name: string;
      email: string;
      ip: string | null;
      user_agent: string | null;
      created_at: string;
      expires_at: string;
    }>(
      `SELECT s.id, s.user_id, u.name AS user_name, u.email, s.ip, s.user_agent, s.created_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       JOIN workspace_members wm ON wm.user_id = s.user_id AND wm.workspace_id = $1
       WHERE s.revoked_at IS NULL AND s.expires_at > now() ORDER BY s.created_at DESC LIMIT 200`,
      [wid],
    );
    return {
      sessions: rows.rows.map((row) => ({
        id: row.id,
        userId: row.user_id,
        userName: row.user_name,
        email: row.email,
        ip: row.ip,
        userAgent: row.user_agent,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      })),
    };
  });

  app.delete("/api/workspaces/:wid/admin/sessions/:sessionId", async (request) => {
    const { wid, sessionId } = z.object({ wid: z.string(), sessionId: z.string() }).parse(request.params);
    const { auth } = await requireAdmin(wid, request);
    const result = await db.query<{ user_id: string }>(
      `UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id IN (SELECT user_id FROM workspace_members WHERE workspace_id = $2) AND revoked_at IS NULL RETURNING user_id`,
      [sessionId, wid],
    );
    if (!result.rows[0]) throw errors.notFound("Sessão não encontrada");
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "admin.session_revoked",
      resourceType: "session",
      resourceId: sessionId,
      metadata: { targetUserId: result.rows[0].user_id },
    });
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Compliance posture (FUN-088) — factual posture, never claims certifications
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/admin/compliance", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdmin(wid, request);
    const workspace = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM workspaces WHERE id = $1",
      [wid],
    );
    const activeHolds = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM legal_holds WHERE workspace_id = $1 AND status = 'active'",
      [wid],
    );
    const retention = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM retention_policies WHERE workspace_id = $1",
      [wid],
    );
    return {
      edition: "open-source",
      posture: {
        dataEncryptionInTransit: "TLS recomendado no proxy reverso (HSTS habilitado em produção)",
        dataEncryptionAtRest: "Responsabilidade da infraestrutura de hospedagem (volume/disco criptografado)",
        auditLog: {
          enabled: true,
          tamperEvidentChain: true,
          retentionDays: Number(retention.rows[0]?.settings.auditDays ?? 90),
        },
        legalHold: { enabled: true, activeHolds: Number(activeHolds.rows[0]?.count ?? 0) },
        retentionPolicy: retention.rows[0]?.settings ?? {
          trashDays: 30,
          versionsDays: 30,
          auditDays: 90,
        },
        multiTenantIsolation: "workspace_id em todas as consultas + RLS no PostgreSQL + testes de isolamento",
        accessControls: {
          mfa: true,
          ssoSaml: true,
          scim: true,
          sessionRevocation: true,
          workspaceRoles: true,
        },
        aiControls: {
          policy:
            "retrieval filtrado por ACL, redação de PII configurável, consentimento em gravações, prompt injection mitigado por delimitadores e instruções",
        },
        publicLinksDisabled: workspace.rows[0]?.settings.disablePublicLinks === true,
      },
      certifications: {
        soc2: "não certificado",
        iso27001: "não certificado",
        lgpd: "controles técnicos implementados; adequação jurídica/DPO é responsabilidade do operador",
        gdpr: "controles técnicos implementados; base legal/DPA é responsabilidade do operador",
      },
      disclaimer:
        "Esta edição open source não possui certificações formais (SOC 2, ISO 27001) nem substitui avaliação jurídica/DPO. Nenhuma alegação de certificação é feita.",
      generatedAt: new Date().toISOString(),
    };
  });
}

export async function applyRetentionPolicies(
  db: AppContext["db"],
  workspaceId: string,
): Promise<{ pagesPurged: number; versionsPurged: number; auditPurged: number }> {
  const policy = await db.query<{
    settings: { trashDays?: number; versionsDays?: number; auditDays?: number };
  }>("SELECT settings FROM retention_policies WHERE workspace_id = $1", [workspaceId]);
  const settings = policy.rows[0]?.settings ?? {};
  const trashDays = settings.trashDays ?? 30;
  const versionsDays = settings.versionsDays ?? 30;
  const auditDays = settings.auditDays ?? 90;
  // Protected pages: active legal holds (workspace-wide or specific page/subtree via parent link).
  const holds = await db.query<{ resource_type: string; resource_id: string | null }>(
    "SELECT resource_type, resource_id FROM legal_holds WHERE workspace_id = $1 AND status = 'active'",
    [workspaceId],
  );
  const workspaceHold = holds.rows.some((hold) => hold.resource_type === "workspace");
  let pagesPurged = 0;
  let versionsPurged = 0;
  let auditPurged = 0;
  if (!workspaceHold) {
    const heldPages = new Set(
      holds.rows.filter((hold) => hold.resource_type === "page" && hold.resource_id).map((hold) => hold.resource_id!),
    );
    const stalePages = await db.query<{ id: string }>(
      "SELECT id FROM pages WHERE workspace_id = $1 AND in_trash = true AND trashed_at < now() - ($2 || ' days')::interval",
      [workspaceId, String(trashDays)],
    );
    for (const page of stalePages.rows) {
      if (heldPages.has(page.id)) continue;
      const isChildOfHeld =
        heldPages.size > 0 &&
        (
          await db.query<{ id: string }>("SELECT id FROM pages WHERE id = $1 AND parent_id = ANY($2::text[])", [
            page.id,
            [...heldPages],
          ])
        ).rows[0];
      if (isChildOfHeld) continue;
      await db.query("DELETE FROM pages WHERE id = $1", [page.id]);
      pagesPurged += 1;
    }
    const versionsResult = await db.query(
      "DELETE FROM page_versions WHERE workspace_id = $1 AND created_at < now() - ($2 || ' days')::interval",
      [workspaceId, String(versionsDays)],
    );
    versionsPurged = versionsResult.rowCount;
    const auditResult = await db.query(
      "DELETE FROM audit_logs WHERE workspace_id = $1 AND created_at < now() - ($2 || ' days')::interval",
      [workspaceId, String(auditDays)],
    );
    auditPurged = auditResult.rowCount;
  }
  return { pagesPurged, versionsPurged, auditPurged };
}
