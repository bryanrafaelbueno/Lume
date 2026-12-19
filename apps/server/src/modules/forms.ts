import { canPerform } from "@lume/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { assertPageUnlocked, buildWorkspaceAccessMap, requirePageAccess, requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { loadDatabase } from "../services/databaseService";

interface FormViewRow {
  id: string;
  workspace_id: string;
  database_id: string;
  name: string;
  type: string;
  config: Record<string, unknown> | null;
}

export function registerFormRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get("/api/workspaces/:wid/forms", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    const rows = await db.query<{
      id: string;
      name: string;
      database_id: string;
      config: Record<string, unknown> | null;
      database_name: string;
      page_id: string | null;
      page_title: string | null;
      submissions: string | number;
    }>(
      `SELECT v.id, v.name, v.database_id, v.config, d.name AS database_name,
              d.page_id, p.title AS page_title,
              (SELECT count(*)::text FROM form_submissions fs WHERE fs.view_id = v.id) AS submissions
       FROM views v JOIN databases d ON d.id = v.database_id
       LEFT JOIN pages p ON p.id = d.page_id
       WHERE v.workspace_id = $1 AND v.type = 'form' AND d.archived_at IS NULL
       ORDER BY lower(v.name) ASC, v.created_at ASC`,
      [wid],
    );
    const forms = rows.rows
      .filter((row) => row.page_id && (map.levels.get(row.page_id) ?? "none") !== "none")
      .map((row) => {
        const pageId = row.page_id!;
        const level = map.levels.get(pageId) ?? "none";
        const page = map.pages.find((item) => item.id === pageId);
        const formConfig =
          row.config && typeof row.config.form === "object" && row.config.form
            ? (row.config.form as Record<string, unknown>)
            : {};
        return {
          id: row.id,
          title: row.name,
          databaseId: row.database_id,
          databaseName: row.database_name,
          pageId,
          pageTitle: row.page_title || "Untitled",
          public: formConfig.public !== false,
          description: typeof formConfig.description === "string" ? formConfig.description : "",
          submissions: Number(row.submissions ?? 0),
          url: `/f/${row.id}`,
          canManage: canPerform(level, "edit_structure") && !page?.is_locked,
        };
      });
    return { forms };
  });

  app.patch("/api/forms/:viewId", async (request) => {
    const { viewId } = z.object({ viewId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const input = z.object({ public: z.boolean() }).parse(request.body ?? {});
    const result = await db.query<FormViewRow>("SELECT * FROM views WHERE id = $1 AND type = 'form'", [viewId]);
    const view = result.rows[0];
    if (!view) throw errors.notFound("Form not found");
    const database = await loadDatabase(db, view.database_id);
    if (!database.page_id) throw errors.notFound("Database has no associated page");
    const access = await requirePageAccess(db, {
      workspaceId: database.workspace_id,
      auth,
      pageId: database.page_id,
      action: "edit_structure",
    });
    assertPageUnlocked(access);
    if (input.public && access.workspace.settings.disablePublicLinks === true) {
      throw errors.forbidden("Public links are disabled in this workspace");
    }
    const currentConfig = view.config ?? {};
    const currentForm =
      currentConfig.form && typeof currentConfig.form === "object"
        ? (currentConfig.form as Record<string, unknown>)
        : {};
    const nextConfig = { ...currentConfig, form: { ...currentForm, public: input.public } };
    await db.query("UPDATE views SET config = $2::jsonb, updated_at = now() WHERE id = $1", [
      viewId,
      JSON.stringify(nextConfig),
    ]);
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "form.visibility_updated",
      resourceType: "view",
      resourceId: viewId,
      metadata: { public: input.public },
    });
    return { form: { id: viewId, title: view.name, public: input.public } };
  });
}
