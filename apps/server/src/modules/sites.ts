import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { getPageRow } from "../services/pageService";

interface SiteRow {
  id: string;
  workspace_id: string;
  page_id: string;
  slug: string;
  title: string;
  description: string;
  published: boolean;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

interface SiteListRow extends SiteRow {
  page_title: string | null;
  page_icon: string | null;
  page_public_slug: string | null;
  page_general_access: string;
}

const SITE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,58})[a-z0-9]$/;

function normalizeSlugInput(raw: string): string {
  const slug = raw.trim().toLowerCase();
  if (!SITE_SLUG_PATTERN.test(slug)) {
    throw errors.validation(
      "Site address must be 3-60 lowercase letters, numbers or hyphens, and cannot start or end with a hyphen.",
    );
  }
  return slug;
}

function slugifyTitle(title: string): string {
  const base = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  if (base.length >= 3) return base;
  return `${base || "site"}-page`.replace(/^-+/, "").slice(0, 60);
}

async function slugTaken(
  ctx: AppContext,
  slug: string,
  excludeSiteId?: string,
  excludePageId?: string,
): Promise<boolean> {
  const siteParams: unknown[] = [slug];
  let siteSql = "SELECT id FROM sites WHERE slug = $1";
  if (excludeSiteId) {
    siteParams.push(excludeSiteId);
    siteSql += " AND id <> $2";
  }
  const siteResult = await ctx.db.query<{ id: string }>(`${siteSql} LIMIT 1`, siteParams);
  if (siteResult.rows[0]) return true;
  const pageParams: unknown[] = [slug];
  let pageSql = "SELECT id FROM pages WHERE public_slug = $1";
  if (excludePageId) {
    pageParams.push(excludePageId);
    pageSql += " AND id <> $2";
  }
  const pageResult = await ctx.db.query<{ id: string }>(`${pageSql} LIMIT 1`, pageParams);
  return Boolean(pageResult.rows[0]);
}

async function uniqueSlug(
  ctx: AppContext,
  base: string,
  excludeSiteId?: string,
  excludePageId?: string,
): Promise<string> {
  let candidate = base;
  let suffix = 2;
  while (await slugTaken(ctx, candidate, excludeSiteId, excludePageId)) {
    const nextSuffix = `-${suffix}`;
    candidate = `${base.slice(0, 60 - nextSuffix.length).replace(/-+$/g, "")}${nextSuffix}`;
    suffix += 1;
  }
  return candidate;
}

function siteJson(row: SiteListRow) {
  return {
    id: row.id,
    pageId: row.page_id,
    slug: row.slug,
    published: row.published,
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    pageTitle: row.page_title || row.title || "Untitled",
    pageIcon: row.page_icon,
    pagePublicSlug: row.page_public_slug,
    url: `/p/${row.slug}`,
  };
}

async function getSiteRow(ctx: AppContext, siteId: string): Promise<SiteListRow> {
  const result = await ctx.db.query<SiteListRow>(
    `SELECT s.*, p.title AS page_title, p.icon AS page_icon,
            p.public_slug AS page_public_slug, p.general_access AS page_general_access
     FROM sites s JOIN pages p ON p.id = s.page_id
     WHERE s.id = $1`,
    [siteId],
  );
  const site = result.rows[0];
  if (!site) throw errors.notFound("Site not found");
  return site;
}

async function requireSiteManager(ctx: AppContext, request: FastifyRequest, siteId: string) {
  const auth = requireAuth(request);
  const site = await getSiteRow(ctx, siteId);
  const { workspace, membership } = await requireWorkspaceMember(ctx.db, site.workspace_id, auth.userId);
  if (!["owner", "admin"].includes(membership.role)) {
    throw errors.forbidden("Only workspace owners and admins can manage public sites");
  }
  return { site, workspace, userId: auth.userId };
}

async function ensurePagePublic(ctx: AppContext, pageId: string, publicSlug: string | null) {
  await ctx.db.query(
    `UPDATE pages SET general_access = 'public', public_level = 'view',
       public_slug = COALESCE(public_slug, $2), updated_at = now()
     WHERE id = $1`,
    [pageId, publicSlug ?? `${pageId.replace(/^pg_/, "").slice(0, 10)}-${newId("pub").slice(-6)}`],
  );
}

export function registerSiteRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get("/api/workspaces/:wid/sites", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<SiteListRow>(
      `SELECT s.*, p.title AS page_title, p.icon AS page_icon,
              p.public_slug AS page_public_slug, p.general_access AS page_general_access
       FROM sites s JOIN pages p ON p.id = s.page_id
       WHERE s.workspace_id = $1 AND p.deleted_at IS NULL AND p.in_trash = false
       ORDER BY s.created_at DESC`,
      [wid],
    );
    return { sites: rows.rows.map(siteJson) };
  });

  app.post("/api/workspaces/:wid/sites", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace, membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) {
      throw errors.forbidden("Only workspace owners and admins can publish sites");
    }
    if (workspace.settings.disablePublicLinks === true) {
      throw errors.forbidden("Public links are disabled in this workspace");
    }
    const input = z
      .object({
        pageId: z.string().min(1),
        slug: z.string().max(80).optional(),
      })
      .parse(request.body ?? {});
    const page = await getPageRow(db, input.pageId, wid);
    if (page.deleted_at || page.in_trash) throw errors.notFound("Page not found");
    const existing = await db.query<{ id: string }>("SELECT id FROM sites WHERE page_id = $1 LIMIT 1", [page.id]);
    if (existing.rows[0]) {
      throw errors.conflict("This page already has a site. Edit the existing site instead.");
    }
    const baseSlug = input.slug !== undefined ? normalizeSlugInput(input.slug) : slugifyTitle(page.title || "site");
    const slug =
      input.slug !== undefined
        ? (await slugTaken(ctx, baseSlug, undefined, page.id))
          ? null
          : baseSlug
        : await uniqueSlug(ctx, baseSlug, undefined, page.id);
    if (!slug) throw errors.conflict("That site address is already in use");
    const id = newId("sit");
    const description = typeof page.layout?.description === "string" ? page.layout.description : "";
    await ensurePagePublic(ctx, page.id, page.public_slug);
    await db.query(
      `INSERT INTO sites (id, workspace_id, page_id, slug, title, description, theme, published, published_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, '{}'::jsonb, true, now(), $7)`,
      [id, wid, page.id, slug, page.title || "Untitled", description, auth.userId],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "site.published",
      resourceType: "site",
      resourceId: id,
      metadata: { pageId: page.id, slug },
    });
    reply.code(201);
    return { site: siteJson(await getSiteRow(ctx, id)) };
  });

  app.patch("/api/sites/:siteId", async (request) => {
    const { siteId } = z.object({ siteId: z.string() }).parse(request.params);
    const { site, workspace, userId } = await requireSiteManager(ctx, request, siteId);
    const input = z
      .object({
        slug: z.string().max(80).optional(),
        published: z.boolean().optional(),
      })
      .parse(request.body ?? {});
    if (input.published === true && workspace.settings.disablePublicLinks === true) {
      throw errors.forbidden("Public links are disabled in this workspace");
    }
    const updates: string[] = [];
    const params: unknown[] = [siteId];
    if (input.slug !== undefined) {
      const slug = normalizeSlugInput(input.slug);
      if (await slugTaken(ctx, slug, siteId, site.page_id)) {
        throw errors.conflict("That site address is already in use");
      }
      params.push(slug);
      updates.push(`slug = $${params.length}`);
    }
    if (input.published !== undefined) {
      params.push(input.published);
      updates.push(`published = $${params.length}`);
      if (input.published) updates.push("published_at = COALESCE(published_at, now())");
      if (input.published) {
        const page = await getPageRow(db, site.page_id, workspace.id);
        await ensurePagePublic(ctx, page.id, page.public_slug);
      }
    }
    if (updates.length > 0) {
      await db.query(`UPDATE sites SET ${updates.join(", ")}, updated_at = now() WHERE id = $1`, params);
    }
    await recordAudit(db, {
      workspaceId: site.workspace_id,
      actorId: userId,
      action: "site.updated",
      resourceType: "site",
      resourceId: siteId,
      metadata: { slug: input.slug, published: input.published },
    });
    return { site: siteJson(await getSiteRow(ctx, siteId)) };
  });

  app.delete("/api/sites/:siteId", async (request) => {
    const { siteId } = z.object({ siteId: z.string() }).parse(request.params);
    const { site, userId } = await requireSiteManager(ctx, request, siteId);
    await db.query("DELETE FROM sites WHERE id = $1", [siteId]);
    await recordAudit(db, {
      workspaceId: site.workspace_id,
      actorId: userId,
      action: "site.removed",
      resourceType: "site",
      resourceId: siteId,
      metadata: { pageId: site.page_id, slug: site.slug },
    });
    return { ok: true };
  });
}
