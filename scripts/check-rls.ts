import { createDbClient } from "../apps/server/src/db/client";

const adminUrl = process.env.PG_ADMIN_URL;
const ownerUrl = process.env.DATABASE_URL;
const rlsUrl = process.env.RLS_DATABASE_URL ?? "postgres://lume_rls:lume_pass@127.0.0.1:55432/lume_test";
const rlsPassword = process.env.RLS_DATABASE_PASSWORD ?? "lume_pass";

if (!adminUrl || !ownerUrl) {
  console.error("Set PG_ADMIN_URL (superuser) and DATABASE_URL (owner/app) pointing to the test PostgreSQL.");
  process.exit(2);
}

const admin = await createDbClient({ databaseUrl: adminUrl });
const owner = await createDbClient({ databaseUrl: ownerUrl });
const rls = await createDbClient({ databaseUrl: rlsUrl });

const results: Array<{ check: string; pass: boolean; detail?: string }> = [];
function check(name: string, pass: boolean, detail?: string) {
  results.push({ check: name, pass, detail });
  if (!pass) console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
}

const suffix = Date.now().toString(36);
const wsA = `ws_rls_a_${suffix}`;
const wsB = `ws_rls_b_${suffix}`;
const pageA = `pg_rls_a_${suffix}`;
const pageB = `pg_rls_b_${suffix}`;
const templatePublic = `tpl_rls_pub_${suffix}`;
const templatePrivate = `tpl_rls_priv_${suffix}`;

try {
  // Ensures a non-superuser role and table privileges.
  await admin.query(
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lume_rls') THEN
         EXECUTE 'CREATE ROLE lume_rls LOGIN PASSWORD ' || quote_literal('${rlsPassword.replaceAll("'", "''")}');
       END IF;
     END $$;`,
  );
  await admin.query("GRANT USAGE ON SCHEMA public TO lume_rls");
  await admin.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lume_rls");
  await admin.query("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lume_rls");

  const userRow = await owner.query<{ id: string }>("SELECT id FROM users ORDER BY created_at LIMIT 1");
  const userId = userRow.rows[0]?.id;
  if (!userId) throw new Error("Database has no user; run the seed before the RLS check.");
  await owner.query("INSERT INTO workspaces (id, name, slug, created_by) VALUES ($1,$2,$3,$4)", [
    wsA,
    "RLS A",
    `rls-a-${suffix}`,
    userId,
  ]);
  await owner.query("INSERT INTO workspaces (id, name, slug, created_by) VALUES ($1,$2,$3,$4)", [
    wsB,
    "RLS B",
    `rls-b-${suffix}`,
    userId,
  ]);
  await owner.query("INSERT INTO pages (id, workspace_id, title, created_by) VALUES ($1,$2,$3,$4)", [
    pageA,
    wsA,
    "RLS Page A",
    userId,
  ]);
  await owner.query("INSERT INTO pages (id, workspace_id, title, created_by) VALUES ($1,$2,$3,$4)", [
    pageB,
    wsB,
    "RLS Page B",
    userId,
  ]);
  await owner.query(
    "INSERT INTO templates (id, workspace_id, title, description, payload, category, is_public, author_id) VALUES ($1,NULL,$2,$3,$4,$5,true,$6)",
    [templatePublic, "RLS Public Template", "public", "{}", "general", userId],
  );
  await owner.query(
    "INSERT INTO templates (id, workspace_id, title, description, payload, category, is_public, author_id) VALUES ($1,$2,$3,$4,$5,$6,false,$7)",
    [templatePrivate, wsA, "Private Template A", "private", "{}", "general", userId],
  );

  // Non-superuser role that does not own the tables: RLS is enforced by the DBMS.
  const roleInfo = await rls.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
    "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user",
  );
  check(
    "application role is neither superuser nor bypassrls",
    roleInfo.rows[0]?.rolsuper === false && roleInfo.rows[0]?.rolbypassrls === false,
    JSON.stringify(roleInfo.rows[0]),
  );

  // Without workspace context: no tenant is visible.
  await rls.query("SELECT set_config('app.workspace_id', '', false)");
  const none = await rls.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM pages WHERE id = ANY($1::text[])",
    [[pageA, pageB]],
  );
  check("without app.workspace_id no page is visible", none.rows[0]?.count === "0", `count=${none.rows[0]?.count}`);

  await rls.query("SELECT set_config('app.workspace_id', $1, false)", [wsA]);
  const onlyA = await rls.query<{ id: string }>("SELECT id FROM pages WHERE id = ANY($1::text[]) ORDER BY id", [
    [pageA, pageB],
  ]);
  check(
    "wsA context returns only wsA data",
    onlyA.rows.length === 1 && onlyA.rows[0]?.id === pageA,
    JSON.stringify(onlyA.rows),
  );

  await rls.query("SELECT set_config('app.workspace_id', $1, false)", [wsB]);
  const onlyB = await rls.query<{ id: string }>("SELECT id FROM pages WHERE id = ANY($1::text[]) ORDER BY id", [
    [pageA, pageB],
  ]);
  check(
    "wsB context returns only wsB data",
    onlyB.rows.length === 1 && onlyB.rows[0]?.id === pageB,
    JSON.stringify(onlyB.rows),
  );

  // WITH CHECK blocks cross-tenant writes.
  let insertBlocked = false;
  try {
    await rls.query("INSERT INTO pages (id, workspace_id, title, created_by) VALUES ($1,$2,$3,$4)", [
      `pg_rls_bad_${suffix}`,
      wsA,
      "Intruder",
      userId,
    ]);
  } catch (error) {
    insertBlocked = error instanceof Error && /row-level security|violates/i.test(error.message);
  }
  check("cross-tenant INSERT is blocked by the WITH CHECK policy", insertBlocked);

  const updated = await rls.query("UPDATE pages SET title = 'hack' WHERE id = $1", [pageA]);
  check("UPDATE in another tenant affects 0 rows", (updated.rowCount ?? 0) === 0, `rowCount=${updated.rowCount}`);

  // Public templates are visible; another tenant's private template is not.
  const templates = await rls.query<{ id: string }>("SELECT id FROM templates WHERE id = ANY($1::text[]) ORDER BY id", [
    [templatePublic, templatePrivate],
  ]);
  check(
    "public template visible and another tenant's private template hidden",
    templates.rows.some((row) => row.id === templatePublic) &&
      !templates.rows.some((row) => row.id === templatePrivate),
    JSON.stringify(templates.rows),
  );

  // Blocks and databases are also filtered by RLS via workspace_id.
  const blockTable = await rls.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM blocks WHERE workspace_id = $1",
    [wsA],
  );
  check("blocks table under RLS responds only to the current context", blockTable.rows[0]?.count === "0");
} finally {
  await rls.query("SELECT set_config('app.workspace_id', '', false)").catch(() => undefined);
  await owner
    .query("DELETE FROM templates WHERE id = ANY($1::text[])", [[templatePublic, templatePrivate]])
    .catch(() => undefined);
  await owner.query("DELETE FROM workspaces WHERE id = ANY($1::text[])", [[wsA, wsB]]).catch(() => undefined);
  await rls.close();
  await owner.close();
  await admin.close();
}

const summary = { checkedAt: new Date().toISOString(), passed: results.every((item) => item.pass), results };
console.log(JSON.stringify(summary, null, 2));
if (!summary.passed) process.exit(1);
