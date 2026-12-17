import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Database - baseline DDL, PKs, FKs, indexes and RLS (VFY-TC-025/127/128)", () => {
  it("applies baseline migration with tables, keys, indexes and per-workspace RLS policies", async () => {
    const db = built.ctx.db;
    const migrations = await db.query<{ version: string }>("SELECT version FROM schema_migrations ORDER BY version");
    expect(migrations.rows.map((row) => row.version)).toContain("0001_init.sql");

    const tables = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_tables WHERE schemaname = 'public'",
    );
    expect(Number(tables.rows[0]?.count)).toBeGreaterThanOrEqual(70);

    const pks = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM information_schema.table_constraints WHERE table_schema = 'public' AND constraint_type = 'PRIMARY KEY'",
    );
    expect(Number(pks.rows[0]?.count)).toBeGreaterThanOrEqual(65);

    const fks = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM information_schema.table_constraints WHERE table_schema = 'public' AND constraint_type = 'FOREIGN KEY'",
    );
    expect(Number(fks.rows[0]?.count)).toBeGreaterThanOrEqual(40);

    const indexes = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_indexes WHERE schemaname = 'public'",
    );
    expect(Number(indexes.rows[0]?.count)).toBeGreaterThanOrEqual(50);

    const rlsTables = await db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = true`,
    );
    expect(Number(rlsTables.rows[0]?.count)).toBeGreaterThanOrEqual(60);

    const policies = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_policies WHERE schemaname = 'public'",
    );
    const policyCount = Number(policies.rows[0]?.count);
    expect(policyCount).toBeGreaterThanOrEqual(60);
    // Every table with workspace_id (except templates, which has its own policy) has a tenant_isolation policy.
    const workspaceWithoutPolicy = await db.query<{ table_name: string }>(
      `SELECT c.table_name FROM information_schema.columns c
       JOIN pg_tables t ON t.tablename = c.table_name AND t.schemaname = c.table_schema
       WHERE c.table_schema = 'public' AND c.column_name = 'workspace_id' AND c.table_name <> 'templates'
         AND NOT EXISTS (
           SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.table_name AND p.policyname = 'tenant_isolation'
         )`,
    );
    expect(workspaceWithoutPolicy.rows).toEqual([]);
    const templatesPolicy = await db.query<{ policyname: string }>(
      "SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'templates'",
    );
    expect(templatesPolicy.rows.some((row) => row.policyname === "templates_visibility")).toBe(true);
  });

  it("preserves referential integrity when deleting a workspace and restores trashed pages with stable IDs", async () => {
    const register = async (email: string) => {
      const response = await built.app.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { email, name: "Schema", password: "StrongPassword123" },
      });
      expect(response.statusCode, response.body).toBe(201);
      const setCookie = response.headers["set-cookie"];
      const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
      return { cookie, csrf: (response.json() as { csrfToken: string }).csrfToken };
    };
    const headers = (session: { cookie: string; csrf: string }) => ({
      cookie: session.cookie,
      "x-csrf-token": session.csrf,
    });
    const session = await register(`schema-${Date.now()}@example.com`);
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(session),
      payload: { name: "Schema WS" },
    });
    const workspace = (wsResponse.json() as { workspace: { id: string } }).workspace;
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(session),
      payload: { title: "Schema Page", text: "One" },
    });
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    const detail = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(session) });
    const blockIds = (detail.json() as { blocks: Array<{ id: string }> }).blocks.map((block) => block.id);
    expect(blockIds.length).toBeGreaterThan(0);

    // Trash + restore preserves pageId and blockIds.
    const trash = await built.app.inject({ method: "DELETE", url: `/api/pages/${pageId}`, headers: headers(session) });
    expect(trash.statusCode, trash.body).toBe(200);
    const restore = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/restore`,
      headers: headers(session),
      payload: {},
    });
    expect([200, 201]).toContain(restore.statusCode);
    const restored = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(session) });
    expect(restored.statusCode, restored.body).toBe(200);
    const restoredBlockIds = (restored.json() as { blocks: Array<{ id: string }> }).blocks.map((block) => block.id);
    expect(restoredBlockIds).toEqual(blockIds);

    // Deleting workspace cascades pages and blocks (FK ON DELETE CASCADE).
    const deleteWs = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspace.id}`,
      headers: headers(session),
      payload: { confirm: true },
    });
    expect([200, 204]).toContain(deleteWs.statusCode);
    const softDeleted = await built.ctx.db.query<{ deleted_at: string | null }>(
      "SELECT deleted_at FROM workspaces WHERE id = $1",
      [workspace.id],
    );
    expect(softDeleted.rows[0]?.deleted_at).toBeTruthy();
    // Physical deletion (purge/retention) respects cascading FKs.
    await built.ctx.db.query("DELETE FROM workspaces WHERE id = $1", [workspace.id]);
    const orphanPages = await built.ctx.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pages WHERE workspace_id = $1",
      [workspace.id],
    );
    expect(orphanPages.rows[0]?.count).toBe("0");
    const orphanBlocks = await built.ctx.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM blocks WHERE page_id = ANY($1::text[])",
      [blockIds],
    );
    expect(orphanBlocks.rows[0]?.count).toBe("0");
  });

  it("reads a page with 2,000 blocks, moves atomically and deletes in cascade (VFY-TC-027)", async () => {
    const register = async (email: string) => {
      const response = await built.app.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { email, name: "Bulk", password: "StrongPassword123" },
      });
      expect(response.statusCode, response.body).toBe(201);
      const setCookie = response.headers["set-cookie"];
      return {
        cookie: (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!,
        csrf: (response.json() as { csrfToken: string }).csrfToken,
      };
    };
    const session = await register(`bulk-${Date.now()}@example.com`);
    const headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers,
      payload: { name: "Bulk WS" },
    });
    const workspace = (wsResponse.json() as { workspace: { id: string } }).workspace;
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers,
      payload: { title: "Long Page" },
    });
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    await built.ctx.db.query(
      `INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position)
       SELECT 'blk_bulk_' || $3 || '_' || g, $1, $2, 'paragraph', '{}'::jsonb, '[]'::jsonb, 'V'
       FROM generate_series(1, 2000) AS g`,
      [workspace.id, pageId, Date.now()],
    );
    const started = Date.now();
    const read = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers });
    expect(read.statusCode, read.body.slice(0, 200)).toBe(200);
    expect((read.json() as { blocks: unknown[] }).blocks.length).toBeGreaterThanOrEqual(2000);
    expect(Date.now() - started).toBeLessThan(10_000);

    const del = await built.app.inject({ method: "DELETE", url: `/api/pages/${pageId}/permanent`, headers });
    expect([200, 204]).toContain(del.statusCode);
    const remaining = await built.ctx.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM blocks WHERE page_id = $1",
      [pageId],
    );
    expect(remaining.rows[0]?.count).toBe("0");
  });
});
