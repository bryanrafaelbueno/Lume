import { randomBytes } from "node:crypto";
import { PLANS } from "@lume/core";
import { loadConfig } from "../config";
import { hashPassword } from "../lib/auth";
import { newId } from "../lib/ids";
import { rebuildSearchIndex } from "../modules/search";
import { createDbClient } from "./client";
import { runMigrations } from "./migrator";

const config = loadConfig();
const db = await createDbClient({ databaseUrl: config.databaseUrl, dataDir: config.dataDir });
try {
  await runMigrations(db, config.migrationsDir);
  const seedEmail = process.env.LUME_SEED_EMAIL?.trim() || "seed@lume.local";
  const existing = await db.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [seedEmail]);
  if (existing.rows[0]) {
    console.log(JSON.stringify({ seeded: false, reason: "seed user already exists", email: seedEmail }));
    process.exit(0);
  }
  const userId = newId("usr");
  const workspaceId = newId("ws");
  const email = seedEmail;
  const password = process.env.LUME_SEED_PASSWORD?.trim() || randomBytes(18).toString("base64url");
  const pageIds: string[] = [];
  const recordIds: string[] = [];
  const teamId = newId("team");
  await db.transaction(async (tx) => {
    await tx.query(
      "INSERT INTO users (id, email, name, password_hash, avatar_color, email_verified, locale) VALUES ($1, $2, $3, $4, '#2352D8', true, 'en-US')",
      [userId, email, "Lume User", hashPassword(password)],
    );
    await tx.query(
      "INSERT INTO workspaces (id, name, slug, icon, plan, created_by, settings) VALUES ($1, 'Lume Workspace', 'lume-workspace', '✦', 'community', $2, $3::jsonb)",
      [
        workspaceId,
        userId,
        JSON.stringify({ allowPageAccessRequests: true, allowMembersInviteGuests: true, aiEnabled: true }),
      ],
    );
    await tx.query(
      "INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at) VALUES ($1, $2, 'owner', 'active', now())",
      [workspaceId, userId],
    );
    await tx.query(
      "INSERT INTO subscriptions (id, workspace_id, plan, status, provider, seats) VALUES ($1, $2, 'community', 'active', 'none', 1)",
      [newId("sub"), workspaceId],
    );
    await tx.query("INSERT INTO retention_policies (workspace_id) VALUES ($1)", [workspaceId]);
    await tx.query("INSERT INTO ai_policies (workspace_id, settings) VALUES ($1, $2::jsonb)", [
      workspaceId,
      JSON.stringify({
        enabled: true,
        allowConnectedSearch: true,
        requireConsentForMeetingNotes: true,
        redactPii: true,
      }),
    ]);
    await tx.query(
      "INSERT INTO teams (id, workspace_id, name, description, privacy, is_default, default_level, created_by) VALUES ($1, $2, 'General', 'Default teamspace', 'open', true, 'edit', $3)",
      [teamId, workspaceId, userId],
    );
    await tx.query("INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'owner')", [teamId, userId]);

    const welcomePage = newId("pg");
    pageIds.push(welcomePage);
    await tx.query(
      "INSERT INTO pages (id, workspace_id, parent_type, title, icon, teamspace_id, created_by, updated_by, position, layout) VALUES ($1, $2, 'workspace', 'Welcome to Lume', '👋', $3, $4, $4, 'A', '{}'::jsonb)",
      [welcomePage, workspaceId, teamId, userId],
    );
    await tx.query(
      "INSERT INTO acl (id, workspace_id, resource_type, resource_id, principal_kind, principal_id, level, created_by) VALUES ($1, $2, 'page', $3, 'user', $4, 'full', $4)",
      [newId("acl"), workspaceId, welcomePage, userId],
    );
    const welcomeBlocks = [
      ["heading_1", {}, [{ text: "Welcome to Lume Workspace" }]],
      [
        "paragraph",
        {},
        [
          {
            text: "Welcome to your Lume workspace. Explore the block editor, databases, views, AI, automations and the API.",
          },
        ],
      ],
      [
        "callout",
        { text: "Tip: type / in any block to insert headings, lists, code, tables, columns and more." },
        [{ text: "Tip: type / in any block to insert headings, lists, code, tables, columns and more." }],
      ],
      ["heading_2", {}, [{ text: "What to try" }]],
      ["to_do", { checked: false }, [{ text: "Create a subpage and organize blocks with the slash menu" }]],
      ["to_do", { checked: false }, [{ text: "Open the Projects database and explore the views" }]],
      ["to_do", { checked: false }, [{ text: "Chat with Lume AI in the AI tab" }]],
      [
        "code",
        {
          language: "typescript",
          code: "const lume = new LumeClient({ token, baseUrl });\nawait lume.pages.create({ parent: { type: 'page_id', page_id }, title: 'Hello' });",
        },
        [
          {
            text: "const lume = new LumeClient({ token, baseUrl });\nawait lume.pages.create({ parent: { type: 'page_id', page_id }, title: 'Hello' });",
          },
        ],
      ],
      ["divider", {}, []],
      ["quote", {}, [{ text: "Built with Lume Design System - original identity, no third-party assets." }]],
    ];
    let previous: string | null = null;
    const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    for (const [type, content, richText] of welcomeBlocks) {
      previous = previous === null ? "V" : previous + alphabet[Math.floor(Math.random() * alphabet.length)];
      await tx.query(
        "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position, created_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)",
        [
          newId("blk"),
          workspaceId,
          welcomePage,
          type,
          JSON.stringify(content),
          JSON.stringify(richText),
          previous,
          userId,
        ],
      );
    }
    await tx.query(
      "INSERT INTO page_versions (id, workspace_id, page_id, version, title, blocks, layout, label, created_by) VALUES ($1, $2, $3, 1, 'Welcome to Lume', '[]'::jsonb, '{}'::jsonb, 'seed', $4)",
      [newId("ver"), workspaceId, welcomePage, userId],
    );

    // Projects database
    const dbId = newId("db");
    const dbPageId = newId("pg");
    pageIds.push(dbPageId);
    const dsId = newId("ds");
    const viewId = newId("viw");
    await tx.query(
      "INSERT INTO pages (id, workspace_id, parent_type, title, icon, teamspace_id, created_by, updated_by, position, layout) VALUES ($1, $2, 'workspace', 'Projects', '▦', $3, $4, $4, 'B', $5::jsonb)",
      [dbPageId, workspaceId, teamId, userId, JSON.stringify({ type: "database", databaseId: dbId })],
    );
    await tx.query(
      "INSERT INTO acl (id, workspace_id, resource_type, resource_id, principal_kind, principal_id, level, created_by) VALUES ($1, $2, 'page', $3, 'user', $4, 'full', $4)",
      [newId("acl"), workspaceId, dbPageId, userId],
    );
    await tx.query(
      "INSERT INTO databases (id, workspace_id, page_id, name, description, created_by) VALUES ($1, $2, $3, 'Projects', 'Team roadmap and initiatives', $4)",
      [dbId, workspaceId, dbPageId, userId],
    );
    await tx.query(
      "INSERT INTO data_sources (id, workspace_id, database_id, name, position, created_by) VALUES ($1, $2, $3, 'Projects', 0, $4)",
      [dsId, workspaceId, dbId, userId],
    );
    const props: Array<[string, string, string, Record<string, unknown>]> = [
      ["Name", "title", "0", {}],
      ["Status", "status", "1", { options: ["Planned", "In progress", "Done"] }],
      ["Owner", "select", "2", { options: ["Ana", "Bruno", "Carla"] }],
      ["Budget", "number", "3", {}],
      ["Due", "date", "4", {}],
      ["Done", "checkbox", "5", {}],
      ["DoubleBudget", "formula", "6", { expression: 'prop("Budget") * 2' }],
    ];
    for (const [name, type, position, propConfig] of props) {
      await tx.query(
        "INSERT INTO database_properties (id, workspace_id, data_source_id, name, type, config, position) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
        [newId("prp"), workspaceId, dsId, name, type, JSON.stringify(propConfig), Number(position)],
      );
    }
    const records: Array<{ name: string; status: string; owner: string; budget: number; due: string; done: boolean }> =
      [
        {
          name: "Website launch",
          status: "In progress",
          owner: "Ana",
          budget: 12000,
          due: "2026-12-20",
          done: false,
        },
        {
          name: "Data migration",
          status: "Planned",
          owner: "Bruno",
          budget: 8000,
          due: "2027-01-15",
          done: false,
        },
        {
          name: "Client onboarding",
          status: "Done",
          owner: "Carla",
          budget: 5000,
          due: "2026-12-01",
          done: true,
        },
      ];
    let recordPosition = "A";
    for (const record of records) {
      const recPageId = newId("pg");
      const recId = newId("rec");
      await tx.query(
        "INSERT INTO pages (id, workspace_id, parent_type, parent_id, title, icon, teamspace_id, created_by, updated_by, position, layout) VALUES ($1, $2, 'page', $3, $4, '▤', $5, $6, $6, $7, $8::jsonb)",
        [
          recPageId,
          workspaceId,
          dbPageId,
          record.name,
          teamId,
          userId,
          recordPosition,
          JSON.stringify({ databaseId: dbId, dataSourceId: dsId, recordId: recId }),
        ],
      );
      await tx.query(
        "INSERT INTO acl (id, workspace_id, resource_type, resource_id, principal_kind, principal_id, level, created_by) VALUES ($1, $2, 'page', $3, 'user', $4, 'full', $4)",
        [newId("acl"), workspaceId, recPageId, userId],
      );
      await tx.query(
        "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position) VALUES ($1, $2, $3, 'paragraph', '{}'::jsonb, $4::jsonb, 'V')",
        [newId("blk"), workspaceId, recPageId, JSON.stringify([{ text: `Details for project ${record.name}.` }])],
      );
      await tx.query(
        "INSERT INTO records (id, workspace_id, data_source_id, page_id, properties, position, created_by, updated_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $7)",
        [
          recId,
          workspaceId,
          dsId,
          recPageId,
          JSON.stringify({
            Name: record.name,
            Status: record.status,
            Owner: record.owner,
            Budget: record.budget,
            Due: record.due,
            Done: record.done,
          }),
          recordPosition,
          userId,
        ],
      );
      recordPosition += "A";
      recordIds.push(recId);
    }
    const viewConfig = {
      type: "table",
      name: "Table",
      filters: null,
      sorts: [{ property: "Due", direction: "ascending" }],
      groupBy: null,
      visibleProperties: props.map(([name]) => name),
      calculations: { Budget: "sum" },
    };
    await tx.query(
      "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, is_default, created_by) VALUES ($1, $2, $3, $4, 'Table', 'table', $5::jsonb, 'A', true, $6)",
      [viewId, workspaceId, dbId, dsId, JSON.stringify(viewConfig), userId],
    );
    await tx.query(
      "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by) VALUES ($1, $2, $3, $4, 'Board', 'board', $5::jsonb, 'B', $6)",
      [
        newId("viw"),
        workspaceId,
        dbId,
        dsId,
        JSON.stringify({ ...viewConfig, type: "board", boardGroupProperty: "Status", sorts: [] }),
        userId,
      ],
    );
    await tx.query(
      "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by) VALUES ($1, $2, $3, $4, 'Calendar', 'calendar', $5::jsonb, 'C', $6)",
      [
        newId("viw"),
        workspaceId,
        dbId,
        dsId,
        JSON.stringify({ ...viewConfig, type: "calendar", dateProperty: "Due", sorts: [] }),
        userId,
      ],
    );
    await tx.query(
      "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by) VALUES ($1, $2, $3, $4, 'Chart', 'chart', $5::jsonb, 'D', $6)",
      [
        newId("viw"),
        workspaceId,
        dbId,
        dsId,
        JSON.stringify({
          ...viewConfig,
          type: "chart",
          chartType: "bar",
          xAxis: "Status",
          yAxis: "Budget",
          sorts: [],
        }),
        userId,
      ],
    );
    await tx.query(
      "INSERT INTO templates (id, workspace_id, title, description, category, icon, payload, is_public, is_paid, price_cents, author_id) VALUES ($1, NULL, 'Team meeting', 'Agenda, decisions and action items for weekly meetings.', 'productivity', '🗓️', $2::jsonb, true, false, 0, $3)",
      [
        newId("tpl"),
        JSON.stringify({
          blocks: [
            { type: "heading_1", content: {}, richText: [{ text: "Team meeting" }] },
            { type: "heading_2", content: {}, richText: [{ text: "Agenda" }] },
            { type: "to_do", content: { checked: false }, richText: [{ text: "Item 1" }] },
            { type: "heading_2", content: {}, richText: [{ text: "Decisions" }] },
            { type: "paragraph", content: {}, richText: [] },
            { type: "heading_2", content: {}, richText: [{ text: "Action items" }] },
            { type: "to_do", content: { checked: false }, richText: [] },
          ],
        }),
        userId,
      ],
    );
    await tx.query(
      "INSERT INTO templates (id, workspace_id, title, description, category, icon, payload, is_public, is_paid, price_cents, author_id) VALUES ($1, NULL, 'Knowledge base', 'Structure for documenting products and processes.', 'engineering', '📚', $2::jsonb, true, false, 0, $3)",
      [
        newId("tpl"),
        JSON.stringify({
          blocks: [
            { type: "heading_1", content: {}, richText: [{ text: "Knowledge base" }] },
            {
              type: "callout",
              content: { text: "Organize by area and keep internal links with [[Title]]." },
              richText: [{ text: "Organize by area and keep internal links with [[Title]]." }],
            },
            { type: "paragraph", content: {}, richText: [] },
          ],
        }),
        userId,
      ],
    );
    // Extra root pages
    const tasksPage = newId("pg");
    pageIds.push(tasksPage);
    await tx.query(
      "INSERT INTO pages (id, workspace_id, parent_type, title, icon, teamspace_id, created_by, updated_by, position) VALUES ($1, $2, 'workspace', 'Team notes', '📝', $3, $4, $4, 'C')",
      [tasksPage, workspaceId, teamId, userId],
    );
    await tx.query(
      "INSERT INTO acl (id, workspace_id, resource_type, resource_id, principal_kind, principal_id, level, created_by) VALUES ($1, $2, 'page', $3, 'user', $4, 'full', $4)",
      [newId("acl"), workspaceId, tasksPage, userId],
    );
    await tx.query(
      "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position) VALUES ($1, $2, $3, 'paragraph', '{}'::jsonb, $4::jsonb, 'V')",
      [
        newId("blk"),
        workspaceId,
        tasksPage,
        JSON.stringify([{ text: "Use this page for quick notes. Mention other pages with [[Welcome to Lume]]." }]),
      ],
    );
  });
  // Rebuild search index via direct import of route helper is unnecessary for seed; use core search documents via SQL insert.
  await rebuildSearchIndex(db, workspaceId);
  console.log(
    JSON.stringify({
      seeded: true,
      email,
      password,
      workspaceId,
      workspaceSlug: "lume-workspace",
      pageIds,
      plan: PLANS.community?.name,
    }),
  );
} finally {
  await db.close();
}
