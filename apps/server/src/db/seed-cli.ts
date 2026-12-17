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
      "INSERT INTO users (id, email, name, password_hash, avatar_color, email_verified) VALUES ($1, $2, $3, $4, '#2352D8', true)",
      [userId, email, "Pessoa Demo", hashPassword(password)],
    );
    await tx.query(
      "INSERT INTO workspaces (id, name, slug, icon, plan, created_by, settings) VALUES ($1, 'Lume Demo', 'lume-demo', '✦', 'community', $2, $3::jsonb)",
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
      "INSERT INTO teams (id, workspace_id, name, description, privacy, is_default, default_level, created_by) VALUES ($1, $2, 'Geral', 'Teamspace padrão', 'open', true, 'edit', $3)",
      [teamId, workspaceId, userId],
    );
    await tx.query("INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'owner')", [teamId, userId]);

    const welcomePage = newId("pg");
    pageIds.push(welcomePage);
    await tx.query(
      "INSERT INTO pages (id, workspace_id, parent_type, title, icon, teamspace_id, created_by, updated_by, position, layout) VALUES ($1, $2, 'workspace', 'Bem-vindo ao Lume', '👋', $3, $4, $4, 'A', '{}'::jsonb)",
      [welcomePage, workspaceId, teamId, userId],
    );
    await tx.query(
      "INSERT INTO acl (id, workspace_id, resource_type, resource_id, principal_kind, principal_id, level, created_by) VALUES ($1, $2, 'page', $3, 'user', $4, 'full', $4)",
      [newId("acl"), workspaceId, welcomePage, userId],
    );
    const welcomeBlocks = [
      ["heading_1", {}, [{ text: "Bem-vindo ao Lume Workspace" }]],
      [
        "paragraph",
        {},
        [
          {
            text: "Este é um workspace demo open source, gratuito e sem billing. Explore o editor de blocos, databases, views, IA, automações e a API.",
          },
        ],
      ],
      [
        "callout",
        { text: "Dica: digite / em qualquer bloco para inserir títulos, listas, código, tabelas, colunas e mais." },
        [{ text: "Dica: digite / em qualquer bloco para inserir títulos, listas, código, tabelas, colunas e mais." }],
      ],
      ["heading_2", {}, [{ text: "O que experimentar" }]],
      ["to_do", { checked: false }, [{ text: "Criar uma subpágina e organizar blocos com barra" }]],
      ["to_do", { checked: false }, [{ text: "Abrir o database Projetos e testar as views" }]],
      ["to_do", { checked: false }, [{ text: "Conversar com a Lume IA na aba IA" }]],
      [
        "code",
        {
          language: "typescript",
          code: "const lume = new LumeClient({ token, baseUrl });\nawait lume.pages.create({ parent: { type: 'page_id', page_id }, title: 'Olá' });",
        },
        [
          {
            text: "const lume = new LumeClient({ token, baseUrl });\nawait lume.pages.create({ parent: { type: 'page_id', page_id }, title: 'Olá' });",
          },
        ],
      ],
      ["divider", {}, []],
      ["quote", {}, [{ text: "Feito com Lume Design System - identidade própria, sem ativos de terceiros." }]],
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
      "INSERT INTO page_versions (id, workspace_id, page_id, version, title, blocks, layout, label, created_by) VALUES ($1, $2, $3, 1, 'Bem-vindo ao Lume', '[]'::jsonb, '{}'::jsonb, 'seed', $4)",
      [newId("ver"), workspaceId, welcomePage, userId],
    );

    // Projetos database
    const dbId = newId("db");
    const dbPageId = newId("pg");
    pageIds.push(dbPageId);
    const dsId = newId("ds");
    const viewId = newId("viw");
    await tx.query(
      "INSERT INTO pages (id, workspace_id, parent_type, title, icon, teamspace_id, created_by, updated_by, position, layout) VALUES ($1, $2, 'workspace', 'Projetos', '▦', $3, $4, $4, 'B', $5::jsonb)",
      [dbPageId, workspaceId, teamId, userId, JSON.stringify({ type: "database", databaseId: dbId })],
    );
    await tx.query(
      "INSERT INTO acl (id, workspace_id, resource_type, resource_id, principal_kind, principal_id, level, created_by) VALUES ($1, $2, 'page', $3, 'user', $4, 'full', $4)",
      [newId("acl"), workspaceId, dbPageId, userId],
    );
    await tx.query(
      "INSERT INTO databases (id, workspace_id, page_id, name, description, created_by) VALUES ($1, $2, $3, 'Projetos', 'Roadmap e iniciativas da equipe', $4)",
      [dbId, workspaceId, dbPageId, userId],
    );
    await tx.query(
      "INSERT INTO data_sources (id, workspace_id, database_id, name, position, created_by) VALUES ($1, $2, $3, 'Projetos', 0, $4)",
      [dsId, workspaceId, dbId, userId],
    );
    const props: Array<[string, string, string, Record<string, unknown>]> = [
      ["Name", "title", "0", {}],
      ["Status", "status", "1", { options: ["Planejado", "Em andamento", "Concluído"] }],
      ["Responsável", "select", "2", { options: ["Ana", "Bruno", "Carla"] }],
      ["Orçamento", "number", "3", {}],
      ["Prazo", "date", "4", {}],
      ["Concluído", "checkbox", "5", {}],
      ["DobroOrcamento", "formula", "6", { expression: 'prop("Orçamento") * 2' }],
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
          name: "Lançamento do site",
          status: "Em andamento",
          owner: "Ana",
          budget: 12000,
          due: "2026-12-20",
          done: false,
        },
        {
          name: "Migração de dados",
          status: "Planejado",
          owner: "Bruno",
          budget: 8000,
          due: "2027-01-15",
          done: false,
        },
        {
          name: "Onboarding de clientes",
          status: "Concluído",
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
        [newId("blk"), workspaceId, recPageId, JSON.stringify([{ text: `Detalhes do projeto ${record.name}.` }])],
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
            Responsável: record.owner,
            Orçamento: record.budget,
            Prazo: record.due,
            Concluído: record.done,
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
      name: "Tabela",
      filters: null,
      sorts: [{ property: "Prazo", direction: "ascending" }],
      groupBy: null,
      visibleProperties: props.map(([name]) => name),
      calculations: { Orçamento: "sum" },
    };
    await tx.query(
      "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, is_default, created_by) VALUES ($1, $2, $3, $4, 'Tabela', 'table', $5::jsonb, 'A', true, $6)",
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
      "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by) VALUES ($1, $2, $3, $4, 'Calendário', 'calendar', $5::jsonb, 'C', $6)",
      [
        newId("viw"),
        workspaceId,
        dbId,
        dsId,
        JSON.stringify({ ...viewConfig, type: "calendar", dateProperty: "Prazo", sorts: [] }),
        userId,
      ],
    );
    await tx.query(
      "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by) VALUES ($1, $2, $3, $4, 'Gráfico', 'chart', $5::jsonb, 'D', $6)",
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
          yAxis: "Orçamento",
          sorts: [],
        }),
        userId,
      ],
    );
    await tx.query(
      "INSERT INTO templates (id, workspace_id, title, description, category, icon, payload, is_public, is_paid, price_cents, author_id) VALUES ($1, NULL, 'Reunião de equipe', 'Pauta, decisões e itens de ação para reuniões semanais.', 'produtividade', '🗓️', $2::jsonb, true, false, 0, $3)",
      [
        newId("tpl"),
        JSON.stringify({
          blocks: [
            { type: "heading_1", content: {}, richText: [{ text: "Reunião de equipe" }] },
            { type: "heading_2", content: {}, richText: [{ text: "Pauta" }] },
            { type: "to_do", content: { checked: false }, richText: [{ text: "Item 1" }] },
            { type: "heading_2", content: {}, richText: [{ text: "Decisões" }] },
            { type: "paragraph", content: {}, richText: [] },
            { type: "heading_2", content: {}, richText: [{ text: "Itens de ação" }] },
            { type: "to_do", content: { checked: false }, richText: [] },
          ],
        }),
        userId,
      ],
    );
    await tx.query(
      "INSERT INTO templates (id, workspace_id, title, description, category, icon, payload, is_public, is_paid, price_cents, author_id) VALUES ($1, NULL, 'Base de conhecimento', 'Estrutura para documentar produtos e processos.', 'engenharia', '📚', $2::jsonb, true, false, 0, $3)",
      [
        newId("tpl"),
        JSON.stringify({
          blocks: [
            { type: "heading_1", content: {}, richText: [{ text: "Base de conhecimento" }] },
            {
              type: "callout",
              content: { text: "Organize por área e mantenha links internos com [[Título]]." },
              richText: [{ text: "Organize por área e mantenha links internos com [[Título]]." }],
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
      "INSERT INTO pages (id, workspace_id, parent_type, title, icon, teamspace_id, created_by, updated_by, position) VALUES ($1, $2, 'workspace', 'Notas da equipe', '📝', $3, $4, $4, 'C')",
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
        JSON.stringify([
          { text: "Use esta página para anotações rápidas. Mencione outras páginas com [[Bem-vindo ao Lume]]." },
        ]),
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
      workspaceSlug: "lume-demo",
      pageIds,
      plan: PLANS.community?.name,
    }),
  );
} finally {
  await db.close();
}
