import {
  type BlockType,
  blockToPlainText,
  generateFractionalIndex,
  isValidDateMentionValue,
  plainText,
  RICH_TEXT_COLORS,
  type RichTextSpan,
  validateBlock,
} from "@lume/core";
import type { DbClient } from "../db/client";
import type { PageRow } from "../lib/access";
import { errors } from "../lib/errors";
import { upsertSearchDocument } from "../lib/events";
import { newId } from "../lib/ids";

export interface BlockRow {
  id: string;
  workspace_id: string;
  page_id: string;
  parent_id: string | null;
  type: string;
  content: Record<string, unknown>;
  rich_text: RichTextSpan[];
  position: string;
  archived: boolean;
  version: number;
  synced_from_block_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BlockNode extends BlockRow {
  children: BlockNode[];
}

export async function getPageRow(db: DbClient, pageId: string, workspaceId?: string): Promise<PageRow> {
  const result = workspaceId
    ? await db.query<PageRow>("SELECT * FROM pages WHERE id = $1 AND workspace_id = $2", [pageId, workspaceId])
    : await db.query<PageRow>("SELECT * FROM pages WHERE id = $1", [pageId]);
  const page = result.rows[0];
  if (!page) throw errors.notFound("Page not found");
  return page;
}

export async function nextPosition(db: DbClient, table: "blocks" | "pages"): Promise<string> {
  // Generic helper for sibling ordering when the exact sibling set is not constrained.
  const result = await db.query<{ position: string }>(`SELECT position FROM ${table} ORDER BY position DESC LIMIT 1`);
  return generateFractionalIndex(result.rows[0]?.position ?? null, null);
}

export async function nextPositionInSet(
  db: DbClient,
  table: "blocks" | "pages" | "records" | "views",
  whereSql: string,
  params: unknown[],
): Promise<string> {
  const result = await db.query<{ position: string }>(
    `SELECT position FROM ${table} WHERE ${whereSql} ORDER BY position DESC LIMIT 1`,
    params,
  );
  return generateFractionalIndex(result.rows[0]?.position ?? null, null);
}

export function validateBlockPayload(input: {
  type: string;
  content?: Record<string, unknown>;
  richText?: RichTextSpan[];
}): void {
  const blockErrors = validateBlock({
    type: input.type,
    ...(input.content ? { content: input.content } : {}),
    ...(input.richText ? { richText: input.richText } : {}),
  });
  if (blockErrors.length > 0) throw errors.validation("Invalid block", blockErrors);
}

/**
 * Code and equation blocks keep their plain text in `richText` for the editor while
 * exports, search and the public API read `content.code` / `content.expression`.
 * This helper mirrors edits between both representations so they never diverge.
 */
export function normalizeCodeAndEquationText(
  type: string,
  content: Record<string, unknown>,
  richText: RichTextSpan[],
  options: { richTextProvided?: boolean; contentPatch?: Record<string, unknown> } = {},
): { content: Record<string, unknown>; richText: RichTextSpan[] } {
  if (type !== "code" && type !== "equation") return { content, richText };
  const key = type === "code" ? "code" : "expression";
  const text = plainText(richText);
  const hasExplicit = options.contentPatch !== undefined && Object.hasOwn(options.contentPatch, key);
  const explicitValue = hasExplicit ? options.contentPatch?.[key] : undefined;
  if (options.richTextProvided) {
    if (text === "" && hasExplicit) {
      const explicit = typeof explicitValue === "string" ? explicitValue : "";
      return {
        content: { ...content, [key]: explicit },
        richText: explicit ? [{ text: explicit }] : [],
      };
    }
    return { content: { ...content, [key]: text }, richText };
  }
  if (hasExplicit) {
    const explicit = typeof explicitValue === "string" ? explicitValue : "";
    return {
      content: { ...content, [key]: explicit },
      richText: explicit ? [{ text: explicit }] : [],
    };
  }
  if (text.length > 0) return { content: { ...content, [key]: text }, richText };
  const stored = typeof content[key] === "string" ? (content[key] as string) : "";
  return {
    content: { ...content, [key]: stored },
    richText: stored ? [{ text: stored }] : richText,
  };
}

export function validateRichText(richText: unknown): RichTextSpan[] {
  if (richText === undefined) return [];
  if (!Array.isArray(richText)) throw errors.validation("richText must be a list");
  const spans: RichTextSpan[] = [];
  let total = 0;
  for (const item of richText) {
    if (typeof item !== "object" || item === null) throw errors.validation("Invalid rich text");
    const span = item as Record<string, unknown>;
    if (typeof span.text !== "string") throw errors.validation("Rich text requires text");
    total += span.text.length;
    if (total > 100_000) throw errors.validation("Rich text exceeds the 100,000 character limit");
    if (span.link !== undefined && span.link !== null) {
      const link = span.link as Record<string, unknown>;
      if (typeof link.url !== "string") throw errors.validation("Invalid link in rich text");
    }
    if (span.annotations !== undefined && span.annotations !== null) {
      if (typeof span.annotations !== "object" || Array.isArray(span.annotations)) {
        throw errors.validation("Invalid rich text annotations");
      }
      const annotations = span.annotations as Record<string, unknown>;
      for (const key of ["color", "backgroundColor"]) {
        const value = annotations[key];
        if (value !== undefined && !(RICH_TEXT_COLORS as readonly unknown[]).includes(value)) {
          throw errors.validation(`Invalid rich text ${key}`);
        }
      }
    }
    if (span.mention !== undefined && span.mention !== null) {
      if (typeof span.mention !== "object" || Array.isArray(span.mention)) {
        throw errors.validation("Invalid rich text mention");
      }
      const mention = span.mention as Record<string, unknown>;
      if (!["user", "page", "date"].includes(String(mention.type))) {
        throw errors.validation("Invalid rich text mention type");
      }
      if (mention.type === "page" && (typeof mention.id !== "string" || mention.id === "")) {
        throw errors.validation("Page mention requires a page id");
      }
      if (mention.type === "user" && (typeof mention.id !== "string" || mention.id === "")) {
        throw errors.validation("User mention requires a user id");
      }
      if (mention.type === "date" && mention.date !== undefined && !isValidDateMentionValue(mention.date)) {
        throw errors.validation("Invalid date mention");
      }
    }
    spans.push(span as unknown as RichTextSpan);
  }
  return spans;
}

export async function listBlocksFlat(db: DbClient, pageId: string, includeArchived = false): Promise<BlockRow[]> {
  const result = await db.query<BlockRow>(
    `SELECT * FROM blocks WHERE page_id = $1 ${includeArchived ? "" : "AND archived = false"} ORDER BY position ASC, created_at ASC`,
    [pageId],
  );
  return result.rows;
}

export function buildBlockTree(rows: readonly BlockRow[]): BlockNode[] {
  const nodes = new Map<string, BlockNode>();
  for (const row of rows) nodes.set(row.id, { ...row, children: [] });
  const roots: BlockNode[] = [];
  for (const row of rows) {
    const node = nodes.get(row.id)!;
    if (row.parent_id && nodes.has(row.parent_id)) {
      nodes.get(row.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export function blocksToSearchContent(rows: readonly BlockRow[], maxChars = 100_000): string {
  const parts: string[] = [];
  for (const row of rows) {
    const text =
      plainText(row.rich_text) ||
      blockToPlainText({
        id: row.id,
        type: row.type as BlockType,
        content: row.content,
        richText: row.rich_text,
      });
    if (text) parts.push(text);
    if (row.type === "code" && typeof row.content.code === "string") parts.push(row.content.code);
    if (row.type === "equation" && typeof row.content.expression === "string") parts.push(row.content.expression);
  }
  const content = parts.join("\n");
  return maxChars > 0 ? content.slice(0, maxChars) : content;
}

export async function snapshotPage(
  db: DbClient,
  page: PageRow,
  userId: string | null,
  label?: string,
): Promise<number> {
  const latest = await db.query<{ max: number | null }>(
    "SELECT max(version) AS max FROM page_versions WHERE page_id = $1",
    [page.id],
  );
  const version = (latest.rows[0]?.max ?? 0) + 1;
  const blocks = await listBlocksFlat(db, page.id, false);
  await db.query(
    `INSERT INTO page_versions (id, workspace_id, page_id, version, title, blocks, layout, label, created_by)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
    [
      newId("ver"),
      page.workspace_id,
      page.id,
      version,
      page.title,
      JSON.stringify(blocks),
      JSON.stringify(page.layout ?? {}),
      label ?? null,
      userId,
    ],
  );
  return version;
}

export async function recordPageEditor(
  db: DbClient,
  pageId: string,
  workspaceId: string,
  userId: string | null,
): Promise<void> {
  if (!userId) return;
  await db.query(
    `INSERT INTO page_editors (page_id, workspace_id, user_id, edit_count, first_edited_at, last_edited_at)
     VALUES ($1, $2, $3, 1, now(), now())
     ON CONFLICT (page_id, user_id) DO UPDATE
     SET edit_count = page_editors.edit_count + 1, last_edited_at = now()`,
    [pageId, workspaceId, userId],
  );
}

export async function maybeSnapshotPage(db: DbClient, page: PageRow, userId: string | null): Promise<void> {
  await recordPageEditor(db, page.id, page.workspace_id, userId);
  const latest = await db.query<{ created_at: string | null }>(
    "SELECT max(created_at) AS created_at FROM page_versions WHERE page_id = $1",
    [page.id],
  );
  const last = latest.rows[0]?.created_at;
  if (!last || Date.now() - new Date(last).getTime() > 60_000) {
    await snapshotPage(db, page, userId, "autosave");
  }
}

/** Rebuilds derived search document and page links/backlinks for a page (FUN-030, FUN-073). */
export async function rebuildPageDerivedData(db: DbClient, page: PageRow): Promise<void> {
  const blocks = await listBlocksFlat(db, page.id, false);
  const content = blocksToSearchContent(blocks);
  await upsertSearchDocument(db, {
    workspaceId: page.workspace_id,
    objectType: "page",
    objectId: page.id,
    parentId: page.parent_id,
    title: page.title || "Untitled",
    content,
    metadata: {
      pageId: page.id,
      parentId: page.parent_id,
      icon: page.icon,
      inTrash: page.in_trash,
    },
  });

  // Backlinks: explicit links/mentions and [[Title]] wiki links.
  const targets = new Set<string>();
  const titleCandidates = new Set<string>();
  for (const block of blocks) {
    for (const span of block.rich_text ?? []) {
      if (span.mention?.type === "page" && span.mention.id) targets.add(span.mention.id);
      if (span.link?.url) {
        const url = span.link.url;
        const match = /(?:\/app\/page\/|lume:\/\/page\/)([A-Za-z0-9_-]+)/.exec(url);
        if (match) targets.add(match[1]!);
      }
      const wiki = /\[\[([^\]]{1,120})\]\]/g;
      let wikiMatch: RegExpExecArray | null;
      while ((wikiMatch = wiki.exec(span.text)) !== null) titleCandidates.add(wikiMatch[1]!.trim());
    }
    const blockUrl = typeof block.content.url === "string" ? block.content.url : "";
    if (blockUrl) {
      const match = /(?:\/app\/page\/|lume:\/\/page\/)([A-Za-z0-9_-]+)/.exec(blockUrl);
      if (match) targets.add(match[1]!);
    }
    if (block.type === "child_page" && typeof block.content.pageId === "string") targets.add(block.content.pageId);
  }
  for (const title of titleCandidates) {
    const found = await db.query<{ id: string }>(
      "SELECT id FROM pages WHERE workspace_id = $1 AND lower(title) = lower($2) AND deleted_at IS NULL LIMIT 1",
      [page.workspace_id, title],
    );
    if (found.rows[0]) targets.add(found.rows[0].id);
  }
  await db.query("DELETE FROM page_links WHERE source_page_id = $1", [page.id]);
  for (const targetId of targets) {
    if (targetId === page.id) continue;
    const exists = await db.query("SELECT 1 FROM pages WHERE id = $1 AND workspace_id = $2", [
      targetId,
      page.workspace_id,
    ]);
    if (!exists.rows[0]) continue;
    await db.query(
      `INSERT INTO page_links (id, workspace_id, source_page_id, target_page_id, block_id)
       VALUES ($1, $2, $3, $4, NULL) ON CONFLICT DO NOTHING`,
      [newId("lnk"), page.workspace_id, page.id, targetId],
    );
  }
}

export interface CreatePageInput {
  workspaceId: string;
  parentType: "workspace" | "page" | "database" | "data_source";
  parentId?: string | null;
  title?: string;
  icon?: string | null;
  cover?: string | null;
  layout?: Record<string, unknown>;
  teamspaceId?: string | null;
  createdBy: string | null;
  blocks?: Array<{
    id?: string;
    type: string;
    content?: Record<string, unknown>;
    richText?: RichTextSpan[];
    parentId?: string | null;
    position?: string;
  }>;
  position?: string;
  aclFullUserId?: string | null;
  isTemplate?: boolean;
}

export async function createPage(db: DbClient, input: CreatePageInput): Promise<PageRow> {
  const pageId = newId("pg");
  let position = input.position;
  if (!position) {
    if (input.parentType === "page" && input.parentId) {
      position = await nextPositionInSet(db, "pages", "workspace_id = $1 AND parent_type = 'page' AND parent_id = $2", [
        input.workspaceId,
        input.parentId,
      ]);
    } else {
      position = await nextPositionInSet(
        db,
        "pages",
        "workspace_id = $1 AND parent_id IS NULL AND parent_type = 'workspace'",
        [input.workspaceId],
      );
    }
  }
  const result = await db.query<PageRow>(
    `INSERT INTO pages (id, workspace_id, parent_type, parent_id, title, icon, cover, layout, position, teamspace_id, created_by, updated_by, is_template)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $11, $12) RETURNING *`,
    [
      pageId,
      input.workspaceId,
      input.parentType,
      input.parentId ?? null,
      (input.title ?? "").slice(0, 300),
      input.icon ?? null,
      input.cover ?? null,
      JSON.stringify(input.layout ?? {}),
      position,
      input.teamspaceId ?? null,
      input.createdBy,
      input.isTemplate ?? false,
    ],
  );
  const page = result.rows[0]!;
  const creatorId = input.aclFullUserId ?? input.createdBy;
  if (creatorId) {
    await db.query(
      `INSERT INTO acl (id, workspace_id, resource_type, resource_id, principal_kind, principal_id, level, created_by)
       VALUES ($1, $2, 'page', $3, 'user', $4, 'full', $4) ON CONFLICT DO NOTHING`,
      [newId("acl"), input.workspaceId, page.id, creatorId],
    );
  }
  const blocks =
    input.blocks && input.blocks.length > 0 ? input.blocks : [{ type: "paragraph", content: {}, richText: [] }];
  let previousPosition: string | null = null;
  for (const block of blocks) {
    const normalized = normalizeCodeAndEquationText(block.type, block.content ?? {}, block.richText ?? []);
    validateBlockPayload({ type: block.type, content: normalized.content, richText: normalized.richText });
    const blockPosition: string = block.position ?? generateFractionalIndex(previousPosition, null);
    previousPosition = blockPosition;
    await db.query(
      `INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
      [
        block.id ?? newId("blk"),
        input.workspaceId,
        page.id,
        block.parentId ?? null,
        block.type,
        JSON.stringify(normalized.content),
        JSON.stringify(normalized.richText),
        blockPosition,
        input.createdBy,
      ],
    );
  }
  return page;
}

/** Recursively clones a page and its child pages/blocks (FUN-013). */
export async function duplicatePageTree(
  db: DbClient,
  sourcePage: PageRow,
  actorId: string,
  options: {
    includeChildren: boolean;
    destinationParentType?: "workspace" | "page";
    destinationParentId?: string | null;
    teamspaceId?: string | null;
    titleSuffix?: string;
  },
): Promise<PageRow> {
  const title = `${sourcePage.title || "Untitled"}${options.titleSuffix ?? " (copy)"}`.slice(0, 300);
  const copy = await createPage(db, {
    workspaceId: sourcePage.workspace_id,
    parentType: options.destinationParentType ?? (sourcePage.parent_type === "page" ? "page" : "workspace"),
    parentId: options.destinationParentId ?? (sourcePage.parent_type === "page" ? sourcePage.parent_id : null),
    title,
    icon: sourcePage.icon,
    cover: sourcePage.cover,
    layout: sourcePage.layout,
    teamspaceId: options.teamspaceId ?? sourcePage.teamspace_id,
    createdBy: actorId,
    blocks: [],
  });
  // Remove default empty paragraph; clone actual blocks preserving hierarchy.
  await db.query("DELETE FROM blocks WHERE page_id = $1", [copy.id]);
  const sourceBlocks = await listBlocksFlat(db, sourcePage.id, false);
  const idMap = new Map<string, string>();
  for (const block of sourceBlocks) {
    const newBlockId = newId("blk");
    idMap.set(block.id, newBlockId);
    await db.query(
      `INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, created_by, synced_from_block_id)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10)`,
      [
        newBlockId,
        copy.workspace_id,
        copy.id,
        block.parent_id ? (idMap.get(block.parent_id) ?? null) : null,
        block.type,
        JSON.stringify(block.content ?? {}),
        JSON.stringify(block.rich_text ?? []),
        block.position,
        actorId,
        block.synced_from_block_id ?? null,
      ],
    );
  }
  if (sourceBlocks.length === 0) {
    await db.query(
      `INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position, created_by) VALUES ($1, $2, $3, 'paragraph', '{}'::jsonb, '[]'::jsonb, 'V', $4)`,
      [newId("blk"), copy.workspace_id, copy.id, actorId],
    );
  }
  if (options.includeChildren) {
    const children = await db.query<PageRow>(
      "SELECT * FROM pages WHERE workspace_id = $1 AND parent_type = 'page' AND parent_id = $2 AND deleted_at IS NULL AND in_trash = false ORDER BY position",
      [sourcePage.workspace_id, sourcePage.id],
    );
    for (const child of children.rows) {
      await duplicatePageTree(db, child, actorId, {
        includeChildren: true,
        destinationParentType: "page",
        destinationParentId: copy.id,
        teamspaceId: copy.teamspace_id,
        titleSuffix: "",
      });
    }
  }
  await rebuildPageDerivedData(db, copy);
  return copy;
}

/** Applies a block patch and returns the updated row. Handles synced block propagation. */
export async function updateBlockRow(
  db: DbClient,
  block: BlockRow,
  patch: {
    content?: Record<string, unknown>;
    richText?: RichTextSpan[];
    type?: string;
    archived?: boolean;
  },
  actorId: string | null,
): Promise<BlockRow> {
  if (block.synced_from_block_id) {
    throw errors.forbidden("Synced block instances are read-only; edit the original block");
  }
  const nextType = patch.type ?? block.type;
  const mergedContent = patch.content !== undefined ? { ...block.content, ...patch.content } : block.content;
  const normalized = normalizeCodeAndEquationText(nextType, mergedContent, patch.richText ?? block.rich_text, {
    richTextProvided: patch.richText !== undefined,
    ...(patch.content !== undefined ? { contentPatch: patch.content } : {}),
  });
  const nextContent = normalized.content;
  const nextRichText = normalized.richText;
  validateBlockPayload({ type: nextType, content: nextContent, richText: nextRichText });
  const updated = await db.query<BlockRow>(
    `UPDATE blocks SET type = $2, content = $3::jsonb, rich_text = $4::jsonb, archived = COALESCE($5, archived),
       version = version + 1, updated_at = now()
     WHERE id = $1 RETURNING *`,
    [block.id, nextType, JSON.stringify(nextContent), JSON.stringify(nextRichText), patch.archived ?? null],
  );
  const row = updated.rows[0]!;
  // Propagate synced block content to all instances (FUN-026).
  if (block.type === "synced_block" || row.synced_from_block_id === null) {
    const instances = await db.query<{ id: string }>(
      "SELECT id FROM blocks WHERE synced_from_block_id = $1 AND archived = false",
      [block.id],
    );
    for (const instance of instances.rows) {
      await db.query(
        "UPDATE blocks SET content = $2::jsonb, rich_text = $3::jsonb, version = version + 1, updated_at = now() WHERE id = $1",
        [instance.id, JSON.stringify(nextContent), JSON.stringify(nextRichText)],
      );
    }
  }
  void actorId;
  return row;
}
