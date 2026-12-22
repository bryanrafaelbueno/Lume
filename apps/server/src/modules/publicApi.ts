import { createHash } from "node:crypto";
import {
  blocksToMarkdown,
  canPerform,
  markdownToBlocks,
  RICH_TEXT_COLORS,
  type RichTextSpan,
  UPLOAD_LIMITS,
} from "@lume/core";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import {
  assertPageUnlocked,
  buildWorkspaceAccessMap,
  getMembership,
  type PageRow,
  requirePageAccess,
  requirePageView,
} from "../lib/access";
import { requireAuth, SlidingWindowLimiter, type TokenAuth } from "../lib/auth";
import { AppError, errors } from "../lib/errors";
import { publishEvent, recordAudit, removeSearchDocument } from "../lib/events";
import { runIdempotent } from "../lib/idempotency";
import { newId, newToken, sha256, slugify } from "../lib/ids";
import { signFileAccess } from "../lib/storage";
import {
  buildDataSourcesMap,
  computeSourceRows,
  isValidPropertyType,
  loadDatabaseBundle,
  loadDataSource,
  type PropertyRow,
  queryDataSource,
  queryView,
  type RecordRow,
  type ViewRow,
  validateRecordInput,
  validateViewOrThrow,
} from "../services/databaseService";
import {
  type BlockRow,
  buildBlockTree,
  createPage,
  duplicatePageTree,
  getPageRow,
  listBlocksFlat,
  maybeSnapshotPage,
  nextPositionInSet,
  normalizeCodeAndEquationText,
  rebuildPageDerivedData,
  snapshotPage,
  updateBlockRow,
  validateBlockPayload,
  validateRichText,
} from "../services/pageService";
import { createDatabaseInternal } from "./databases";

export const SUPPORTED_API_VERSIONS = ["2025-09-03", "2026-03-11", "2026-12-01"] as const;
const DEFAULT_API_VERSION = "2026-12-01";

function requireApiToken(request: FastifyRequest, versions: readonly string[] = SUPPORTED_API_VERSIONS): TokenAuth {
  const auth = requireAuth(request);
  if (auth.kind !== "token") throw errors.unauthorized("Public API requires a Bearer token (PAT/OAuth/service)");
  if (!auth.workspaceId) throw errors.validation("Token must be linked to a workspace to use the public API");
  const header = request.headers["lume-version"] ?? request.headers["x-lume-version"];
  const version = (Array.isArray(header) ? header[0] : header) ?? DEFAULT_API_VERSION;
  if (typeof version !== "string" || !versions.includes(version)) {
    throw new AppError(
      400,
      "invalid_request",
      `Unsupported API version: ${version}. Supported versions: ${versions.join(", ")}`,
    );
  }
  return auth;
}

function hasCap(auth: TokenAuth, capability: import("@lume/core").Capability): boolean {
  if (auth.capabilities.includes(capability)) return true;
  if (capability === "read_user_info_without_email" && auth.capabilities.includes("read_user_info_with_email"))
    return true;
  return false;
}

function requireCap(auth: TokenAuth, capability: import("@lume/core").Capability): void {
  if (!hasCap(auth, capability)) throw errors.forbidden(`Token lacks required capability: ${capability}`);
}

function parseRequestBody(request: FastifyRequest): Record<string, unknown> {
  if (Buffer.isBuffer(request.body)) {
    const text = request.body.toString("utf8");
    if (request.headers["content-type"]?.includes("application/x-www-form-urlencoded")) {
      return Object.fromEntries(new URLSearchParams(text).entries());
    }
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw errors.validation("Invalid request body");
    }
  }
  if (typeof request.body === "string") {
    try {
      return JSON.parse(request.body) as Record<string, unknown>;
    } catch {
      return Object.fromEntries(new URLSearchParams(request.body).entries());
    }
  }
  if (typeof request.body === "object" && request.body !== null) return request.body as Record<string, unknown>;
  return {};
}

function isAllowedOAuthRedirect(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol === "https:") return true;
    if (parsed.protocol === "http:") {
      return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(parsed.hostname);
    }
    if (["javascript:", "data:", "file:", "vbscript:", "blob:"].includes(parsed.protocol)) return false;
    return /^[a-z][a-z0-9+.-]*:$/.test(parsed.protocol);
  } catch {
    return false;
  }
}

function oauthClientCredentials(
  request: FastifyRequest,
  body: Record<string, unknown>,
): { clientId: string; clientSecret: string | undefined } {
  let clientId = typeof body.client_id === "string" ? body.client_id : "";
  let clientSecret = typeof body.client_secret === "string" ? body.client_secret : undefined;
  const authorization = request.headers.authorization;
  if (authorization?.startsWith("Basic ")) {
    try {
      const decoded = Buffer.from(authorization.slice("Basic ".length).trim(), "base64").toString("utf8");
      const separator = decoded.indexOf(":");
      if (separator >= 0) {
        clientId = decodeURIComponent(decoded.slice(0, separator));
        clientSecret = decodeURIComponent(decoded.slice(separator + 1));
      }
    } catch {
      // Fall back to body credentials when Basic auth is malformed.
    }
  }
  return { clientId, clientSecret };
}

function encodeCursor(offset: number): string {
  return Buffer.from(`offset:${offset}`, "utf8").toString("base64url");
}

function decodeCursor(cursor: string | null | undefined): number {
  if (!cursor) return 0;
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const match = /^offset:(\d+)$/.exec(decoded);
    if (!match) throw new Error("invalid");
    return Number(match[1]);
  } catch {
    throw errors.validation("Invalid cursor");
  }
}

function richTextOut(spans: readonly RichTextSpan[] | undefined) {
  return (spans ?? []).map((span) => {
    const background = span.annotations?.backgroundColor;
    const hasBackground =
      typeof background === "string" &&
      background !== "default" &&
      (RICH_TEXT_COLORS as readonly string[]).includes(background);
    return {
      type: "text",
      text: { content: span.text, link: span.link ?? null },
      annotations: {
        bold: span.annotations?.bold ?? false,
        italic: span.annotations?.italic ?? false,
        strikethrough: span.annotations?.strikethrough ?? false,
        underline: span.annotations?.underline ?? false,
        code: span.annotations?.code ?? false,
        color: hasBackground ? `${background}_background` : (span.annotations?.color ?? "default"),
      },
      plain_text: span.text,
      href: span.link?.url ?? null,
    };
  });
}

function simpleRichText(text: string) {
  return text === ""
    ? []
    : [
        {
          type: "text",
          text: { content: text, link: null },
          annotations: {
            bold: false,
            italic: false,
            strikethrough: false,
            underline: false,
            code: false,
            color: "default",
          },
          plain_text: text,
          href: null,
        },
      ];
}

function formatPropertyValue(
  property: { id: string; name: string; type: string; config?: Record<string, unknown> },
  value: unknown,
): Record<string, unknown> {
  const base = { id: property.id, type: property.type };
  switch (property.type) {
    case "title":
      return { ...base, title: simpleRichText(typeof value === "string" ? value : "") };
    case "rich_text":
      return {
        ...base,
        rich_text: simpleRichText(
          typeof value === "string" ? value : value === null || value === undefined ? "" : String(value),
        ),
      };
    case "number":
      return {
        ...base,
        number:
          typeof value === "number"
            ? value
            : value === null || value === undefined || value === ""
              ? null
              : Number(value),
      };
    case "select": {
      const name =
        typeof value === "string"
          ? value
          : typeof value === "object" && value !== null && "name" in value
            ? String((value as { name: unknown }).name)
            : value === null || value === undefined
              ? null
              : String(value);
      return { ...base, select: name === null ? null : { name, color: "default" } };
    }
    case "status": {
      const name =
        typeof value === "string"
          ? value
          : typeof value === "object" && value !== null && "name" in value
            ? String((value as { name: unknown }).name)
            : value === null || value === undefined
              ? null
              : String(value);
      return { ...base, status: name === null ? null : { name, color: "default" } };
    }
    case "multi_select": {
      const values = Array.isArray(value) ? value : value ? [value] : [];
      return {
        ...base,
        multi_select: values.map((item) => ({
          name:
            typeof item === "string"
              ? item
              : typeof item === "object" && item !== null && "name" in item
                ? String((item as { name: unknown }).name)
                : String(item),
          color: "default",
        })),
      };
    }
    case "date": {
      if (!value) return { ...base, date: null };
      if (typeof value === "string") return { ...base, date: { start: value, end: null, time_zone: null } };
      const record = value as Record<string, unknown>;
      return {
        ...base,
        date: { start: record.start ?? null, end: record.end ?? null, time_zone: null },
      };
    }
    case "checkbox":
      return { ...base, checkbox: Boolean(value) };
    case "url":
      return { ...base, url: value ?? null };
    case "email":
      return { ...base, email: value ?? null };
    case "phone":
      return { ...base, phone_number: value ?? null };
    case "people":
    case "relation": {
      const ids = Array.isArray(value) ? value : [];
      return {
        ...base,
        [property.type]: ids.map((item) => ({
          id:
            typeof item === "string"
              ? item
              : typeof item === "object" && item !== null && "id" in item
                ? String((item as { id: unknown }).id)
                : String(item),
        })),
      };
    }
    case "formula": {
      const record = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
      if (record?.error) return { ...base, formula: { type: "error", error: `#${String(record.code ?? "ERROR")}` } };
      if (typeof value === "number") return { ...base, formula: { type: "number", number: value } };
      if (typeof value === "boolean") return { ...base, formula: { type: "boolean", boolean: value } };
      if (value instanceof Date) return { ...base, formula: { type: "date", date: { start: value.toISOString() } } };
      if (typeof value === "string") return { ...base, formula: { type: "string", string: value } };
      if (Array.isArray(value)) return { ...base, formula: { type: "array", array: value } };
      return {
        ...base,
        formula: {
          type: "string",
          string: value === null || value === undefined ? "" : String(value),
        },
      };
    }
    case "rollup": {
      if (typeof value === "number") return { ...base, rollup: { type: "number", number: value } };
      if (value instanceof Date) return { ...base, rollup: { type: "date", date: { start: value.toISOString() } } };
      if (Array.isArray(value)) return { ...base, rollup: { type: "array", array: value } };
      return {
        ...base,
        rollup: {
          type: "string",
          string: value === null || value === undefined ? "" : String(value),
        },
      };
    }
    case "created_time":
    case "last_edited_time":
      return { ...base, [property.type]: value ?? null };
    case "created_by":
    case "last_edited_by":
      return {
        ...base,
        [property.type]: value
          ? {
              object: "user",
              id: typeof value === "string" ? value : String((value as { id?: unknown }).id ?? ""),
            }
          : null,
      };
    case "unique_id":
      return { ...base, unique_id: { prefix: null, number: Number(value ?? 0) } };
    case "files":
      return { ...base, files: Array.isArray(value) ? value : [] };
    case "place":
      return { ...base, place: value ?? null };
    default:
      return { ...base, [property.type]: value ?? null };
  }
}

function pageObject(page: PageRow, properties?: Record<string, unknown>) {
  const parent =
    page.parent_type === "page"
      ? { type: "page_id", page_id: page.parent_id }
      : page.parent_type === "database"
        ? { type: "database_id", database_id: page.parent_id }
        : page.parent_type === "data_source"
          ? { type: "data_source_id", data_source_id: page.parent_id }
          : { type: "workspace", workspace: true };
  const titleSpans = simpleRichText(page.title);
  return {
    object: "page",
    id: page.id,
    created_time: page.created_at,
    last_edited_time: page.updated_at,
    created_by: page.created_by ? { object: "user", id: page.created_by } : null,
    last_edited_by: page.updated_by ? { object: "user", id: page.updated_by } : null,
    cover: page.cover ? { type: "external", external: { url: page.cover } } : null,
    icon: page.icon ? { type: "emoji", emoji: page.icon } : null,
    parent,
    archived: page.in_trash,
    in_trash: page.in_trash,
    is_locked: page.is_locked,
    properties: properties ?? { title: { id: "title", type: "title", title: titleSpans } },
    url: `/app/page/${page.id}`,
    public_url: page.public_slug && page.general_access === "public" ? `/p/${page.public_slug}` : null,
  };
}

function blockObject(block: BlockRow, children?: unknown[]) {
  return {
    object: "block",
    id: block.id,
    parent: { type: "page_id", page_id: block.page_id },
    created_time: block.created_at,
    last_edited_time: block.updated_at,
    created_by: block.created_by ? { object: "user", id: block.created_by } : null,
    last_edited_by: block.created_by ? { object: "user", id: block.created_by } : null,
    has_children: children ? children.length > 0 : false,
    archived: block.archived,
    in_trash: block.archived,
    type: block.type,
    [block.type]: {
      rich_text: richTextOut(block.rich_text),
      ...(block.type === "to_do" ? { checked: Boolean(block.content.checked) } : {}),
      ...(block.type === "callout" ? { icon: { type: "emoji", emoji: "💡" }, color: "default" } : {}),
      ...(block.type === "code" ? { language: block.content.language ?? "plain text", caption: [] } : {}),
      ...(block.type === "equation" ? { expression: block.content.expression ?? "" } : {}),
      ...(block.type === "image" ||
      block.type === "video" ||
      block.type === "file" ||
      block.type === "pdf" ||
      block.type === "audio"
        ? {
            type: block.content.url ? "external" : "file",
            external: block.content.url ? { url: block.content.url } : null,
            caption: simpleRichText(String(block.content.caption ?? "")),
          }
        : {}),
      ...(block.type === "embed" || block.type === "bookmark" || block.type === "link_preview"
        ? {
            url: block.content.url ?? "",
            ...(block.type === "bookmark" ? { caption: simpleRichText(String(block.content.title ?? "")) } : {}),
          }
        : {}),
      ...(block.type === "child_page" ? { title: block.content.title ?? "" } : {}),
      ...(block.type === "column_list" ||
      block.type === "column" ||
      block.type === "synced_block" ||
      block.type === "toggle" ||
      block.type === "table"
        ? { children: [] }
        : {}),
    },
    ...(children ? { children } : {}),
  };
}

function extractTextFromRichText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === "string") return item;
        if (typeof item === "object" && item !== null) {
          const record = item as Record<string, unknown>;
          if (typeof record.plain_text === "string") return record.plain_text;
          if (
            typeof record.text === "object" &&
            record.text !== null &&
            "content" in (record.text as Record<string, unknown>)
          )
            return String((record.text as { content: unknown }).content ?? "");
          if (typeof record.text === "string") return record.text;
          if (typeof record.content === "string") return record.content;
        }
        return "";
      })
      .join("");
  }
  if (typeof value === "object" && value !== null && "content" in (value as Record<string, unknown>))
    return String((value as { content: unknown }).content ?? "");
  return "";
}

function parsePropertyInput(
  properties: ReadonlyArray<Pick<PropertyRow, "id" | "name" | "type" | "config">>,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, rawInput] of Object.entries(input)) {
    const property = properties.find((item) => item.name === key || item.id === key);
    if (!property) {
      output[key] = rawInput;
      continue;
    }
    const raw =
      typeof rawInput === "object" && rawInput !== null && property.type in (rawInput as Record<string, unknown>)
        ? (rawInput as Record<string, unknown>)[property.type]
        : rawInput;
    switch (property.type) {
      case "title":
      case "rich_text":
        output[property.name] = extractTextFromRichText(raw);
        break;
      case "select":
      case "status":
        output[property.name] =
          typeof raw === "object" && raw !== null && "name" in (raw as Record<string, unknown>)
            ? (raw as { name: unknown }).name
            : raw;
        break;
      case "multi_select":
        output[property.name] = Array.isArray(raw)
          ? raw.map((item) =>
              typeof item === "object" && item !== null && "name" in (item as Record<string, unknown>)
                ? (item as { name: unknown }).name
                : item,
            )
          : raw;
        break;
      case "date":
        if (typeof raw === "object" && raw !== null && "start" in (raw as Record<string, unknown>)) {
          const record = raw as { start?: unknown; end?: unknown };
          output[property.name] = record.end ? { start: record.start, end: record.end } : { start: record.start };
        } else output[property.name] = raw;
        break;
      case "relation":
      case "people":
        output[property.name] = Array.isArray(raw)
          ? raw.map((item) =>
              typeof item === "object" && item !== null && "id" in (item as Record<string, unknown>)
                ? (item as { id: unknown }).id
                : item,
            )
          : raw;
        break;
      case "number":
        output[property.name] =
          raw === null || raw === undefined || raw === "" ? null : typeof raw === "number" ? raw : Number(raw);
        break;
      case "checkbox":
        output[property.name] = typeof raw === "boolean" ? raw : Boolean(raw);
        break;
      default:
        output[property.name] = raw;
    }
  }
  return output;
}

function parseChildrenInput(
  children: unknown,
): Array<{ type: string; content: Record<string, unknown>; richText: RichTextSpan[] }> {
  if (!Array.isArray(children)) return [];
  return children.map((child) => {
    if (typeof child !== "object" || child === null) throw errors.validation("Invalid child block");
    const record = child as Record<string, unknown>;
    const type = String(record.object === "block" ? (record.type ?? "paragraph") : (record.type ?? "paragraph"));
    if (type === "custom_block") {
      const payload = (record as Record<string, unknown>).custom_block as Record<string, unknown> | undefined;
      return {
        type,
        content: {
          customBlockId: payload?.customBlockId ?? (record as Record<string, unknown>).customBlockId,
          props: payload?.props ?? {},
        },
        richText: [],
      };
    }
    const payload = (record[type] as Record<string, unknown> | undefined) ?? {};
    const richText = richTextFromInput(payload.rich_text ?? record.rich_text ?? record.richText);
    const content: Record<string, unknown> = {};
    if (type === "to_do") content.checked = Boolean(payload.checked);
    if (type === "code") content.language = typeof payload.language === "string" ? payload.language : "plain text";
    if (type === "equation")
      content.expression =
        typeof payload.expression === "string" ? payload.expression : String(payload.expression ?? "");
    if (["image", "video", "audio", "file", "pdf"].includes(type)) {
      const external = payload.external as { url?: string } | undefined;
      const file = payload.file as { url?: string; fileId?: string } | undefined;
      content.url = external?.url ?? file?.url ?? payload.url;
      content.caption = extractTextFromRichText(payload.caption);
      if (file?.fileId) content.fileId = file.fileId;
      if (!content.url && !content.fileId) content.url = "";
    }
    if (["embed", "bookmark", "link_preview"].includes(type)) {
      content.url = payload.url;
      if (type === "bookmark") content.title = extractTextFromRichText(payload.caption);
    }
    if (type === "callout") content.text = extractTextFromRichText(payload.rich_text);
    if (type === "child_page") content.title = payload.title ?? "";
    if (type === "button") content.actions = Array.isArray(payload.actions) ? payload.actions : [];
    if (type === "table") content.rows = Array.isArray(payload.rows) ? payload.rows : [];
    const normalized = normalizeCodeAndEquationText(type, content, richText);
    return { type, content: normalized.content, richText: normalized.richText };
  });
}

function richTextFromInput(value: unknown): RichTextSpan[] {
  if (typeof value === "string") return value ? [{ text: value }] : [];
  if (!Array.isArray(value)) return [];
  const spans: RichTextSpan[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      spans.push({ text: item });
      continue;
    }
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const text =
      typeof record.plain_text === "string"
        ? record.plain_text
        : typeof record.text === "object" &&
            record.text !== null &&
            "content" in (record.text as Record<string, unknown>)
          ? String((record.text as { content: unknown }).content ?? "")
          : typeof record.text === "string"
            ? record.text
            : "";
    if (!text) continue;
    const rawAnnotations =
      record.annotations && typeof record.annotations === "object"
        ? (record.annotations as Record<string, unknown>)
        : {};
    const rawColor = typeof rawAnnotations.color === "string" ? rawAnnotations.color : undefined;
    const isBackground = Boolean(rawColor && rawColor.endsWith("_background"));
    const baseColor = isBackground ? rawColor!.slice(0, -"_background".length) : rawColor;
    const annotations: NonNullable<RichTextSpan["annotations"]> = {};
    for (const key of ["bold", "italic", "underline", "strikethrough", "code"] as const) {
      if (rawAnnotations[key] === true) annotations[key] = true;
    }
    if (baseColor && (RICH_TEXT_COLORS as readonly string[]).includes(baseColor)) {
      if (isBackground) annotations.backgroundColor = baseColor;
      else annotations.color = baseColor;
    }
    if (
      typeof rawAnnotations.backgroundColor === "string" &&
      (RICH_TEXT_COLORS as readonly string[]).includes(rawAnnotations.backgroundColor)
    ) {
      annotations.backgroundColor = rawAnnotations.backgroundColor;
    }
    const textObj =
      typeof record.text === "object" && record.text !== null
        ? (record.text as { link?: { url?: string } | null })
        : null;
    const linkUrl = textObj?.link?.url ?? (typeof record.href === "string" ? record.href : undefined);
    spans.push({ text, annotations, ...(linkUrl ? { link: { url: linkUrl } } : {}) });
  }
  return spans;
}

function translateApiFilter(filter: unknown): Record<string, unknown> | null {
  if (!filter || typeof filter !== "object") return null;
  const node = filter as Record<string, unknown>;
  if (Array.isArray(node.and)) return { and: node.and.map((item) => translateApiFilter(item)).filter(Boolean) };
  if (Array.isArray(node.or)) return { or: node.or.map((item) => translateApiFilter(item)).filter(Boolean) };
  const property = typeof node.property === "string" ? node.property : null;
  if (!property) return null;
  const operatorKeys = Object.keys(node).filter((key) => key !== "property");
  for (const typeKey of operatorKeys) {
    const condition = node[typeKey];
    if (typeof condition !== "object" || condition === null) continue;
    const entries = Object.entries(condition as Record<string, unknown>);
    for (const [operator, value] of entries) {
      if (
        [
          "equals",
          "does_not_equal",
          "contains",
          "does_not_contain",
          "greater_than",
          "greater_than_or_equal_to",
          "less_than",
          "less_than_or_equal_to",
          "before",
          "after",
          "on_or_before",
          "on_or_after",
          "is_empty",
          "is_not_empty",
          "starts_with",
          "ends_with",
        ].includes(operator)
      ) {
        if (operator === "equals" && typeKey === "checkbox") return { property, equals: Boolean(value) };
        if (
          ["date", "created_time", "last_edited_time"].includes(typeKey) &&
          ["equals", "does_not_equal", "before", "after", "on_or_before", "on_or_after"].includes(operator) &&
          typeof value === "object" &&
          value !== null &&
          "start" in (value as Record<string, unknown>)
        ) {
          return { property, [operator]: (value as { start: unknown }).start };
        }
        return { property, [operator]: value };
      }
    }
  }
  return null;
}

function translateApiSorts(
  sorts: unknown,
): Array<{ property: string; direction: "ascending" | "descending" }> | undefined {
  if (!Array.isArray(sorts)) return undefined;
  return sorts
    .filter(
      (sort): sort is Record<string, unknown> =>
        typeof sort === "object" && sort !== null && typeof (sort as Record<string, unknown>).property === "string",
    )
    .map((sort) => ({
      property: String(sort.property),
      direction: sort.direction === "descending" ? "descending" : "ascending",
    }));
}

function checkIfMatch(request: FastifyRequest, currentUpdatedAt: string | Date): void {
  const header = request.headers["if-match"];
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) throw errors.preconditionRequired();
  const trimmed = value.trim();
  if (trimmed === "*") return;
  const normalized = trimmed.replace(/^W\//, "").replace(/^"|"$/g, "");
  const currentIso = new Date(currentUpdatedAt).toISOString();
  const same =
    normalized === currentIso ||
    normalized === String(currentUpdatedAt) ||
    (!Number.isNaN(Date.parse(normalized)) && new Date(normalized).getTime() === new Date(currentUpdatedAt).getTime());
  if (!same) throw errors.preconditionFailed("Divergent ETag: resource modified");
}

function setEtag(reply: FastifyReply, updatedAt: string | Date): void {
  reply.header("etag", `"${new Date(updatedAt).toISOString()}"`);
}

export function registerPublicApiRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;
  const apiLimiter = new SlidingWindowLimiter(1200, 60_000);

  function requireApi(request: FastifyRequest): TokenAuth {
    const auth = requireApiToken(request);
    const limit = apiLimiter.consume(auth.tokenId);
    if (!limit.allowed) throw errors.rateLimited("API rate limit exceeded");
    return auth;
  }

  function oauthOrigin(request: FastifyRequest): string {
    const configured = config.webOrigin || config.publicUrl;
    if (configured) return configured.replace(/\/+$/, "");
    const host = typeof request.headers.host === "string" ? request.headers.host : `localhost:${config.port}`;
    return `${request.protocol}://${host}`;
  }

  async function requireApiWorkspace(
    request: FastifyRequest,
  ): Promise<{ auth: TokenAuth; workspaceId: string; workspace: { id: string; plan: string } }> {
    const auth = requireApi(request);
    const workspaceId = auth.workspaceId!;
    const workspace = await db.query<{ id: string; plan: string }>(
      "SELECT id, plan FROM workspaces WHERE id = $1 AND deleted_at IS NULL",
      [workspaceId],
    );
    if (!workspace.rows[0]) throw errors.notFound("Workspace not found");
    return { auth, workspaceId, workspace: workspace.rows[0] };
  }

  function requireCapability(auth: TokenAuth, capability: import("@lume/core").Capability): void {
    requireCap(auth, capability);
  }

  // -------------------------------------------------------------------------
  // Users
  // -------------------------------------------------------------------------
  app.get("/v1/users/me", async (request) => {
    const auth = requireApi(request);
    const user = await db.query<{ id: string; name: string; email: string; avatar_color: string }>(
      "SELECT id, name, email, avatar_color FROM users WHERE id = $1",
      [auth.userId],
    );
    if (!user.rows[0]) throw errors.unauthorized();
    const showEmail = hasCap(auth, "read_user_info_with_email");
    return {
      object: "user",
      id: user.rows[0].id,
      name: user.rows[0].name,
      avatar_url: null,
      type: "person",
      person: { email: showEmail ? user.rows[0].email : undefined },
      bot:
        auth.tokenKind === "internal"
          ? { owner: { type: "user", user: { id: auth.userId } }, workspace_name: null }
          : undefined,
    };
  });

  app.get("/v1/users", async (request) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    if (!hasCap(auth, "read_user_info_with_email") && !hasCap(auth, "read_user_info_without_email")) {
      throw errors.forbidden("Token lacks user read capability");
    }
    const query = z
      .object({
        page_size: z.coerce.number().int().min(1).max(100).default(50),
        start_cursor: z.string().optional(),
      })
      .parse(request.query);
    const offset = decodeCursor(query.start_cursor);
    const rows = await db.query<{ id: string; name: string; email: string; role: string }>(
      `SELECT u.id, u.name, u.email, wm.role FROM workspace_members wm JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = $1 AND wm.status = 'active' ORDER BY u.name LIMIT $2 OFFSET $3`,
      [workspaceId, query.page_size + 1, offset],
    );
    const hasMore = rows.rows.length > query.page_size;
    const page = rows.rows.slice(0, query.page_size);
    const showEmail = hasCap(auth, "read_user_info_with_email");
    return {
      object: "list",
      results: page.map((row) => ({
        object: "user",
        id: row.id,
        name: row.name,
        avatar_url: null,
        type: "person",
        person: { email: showEmail ? row.email : undefined },
        role: row.role,
      })),
      next_cursor: hasMore ? encodeCursor(offset + query.page_size) : null,
      has_more: hasMore,
    };
  });

  // -------------------------------------------------------------------------
  // Search (API by titles + accessible pages)
  // -------------------------------------------------------------------------
  app.post("/v1/search", async (request) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_content");
    const input = z
      .object({
        query: z.string().max(200).default(""),
        filter: z
          .object({
            property: z.literal("object"),
            value: z.enum(["page", "database", "data_source"]),
          })
          .optional(),
        sort: z
          .object({
            property: z.literal("last_edited_time"),
            direction: z.enum(["ascending", "descending"]),
          })
          .optional(),
        page_size: z.number().int().min(1).max(100).default(25),
        start_cursor: z.string().nullable().optional(),
      })
      .parse(request.body ?? {});
    const offset = decodeCursor(input.start_cursor ?? undefined);
    const map = await buildWorkspaceAccessMap(db, { workspaceId, auth });
    const q = input.query.trim().toLowerCase();
    const results: Array<Record<string, unknown>> = [];
    if (!input.filter || input.filter.value === "page") {
      for (const page of map.pages) {
        if ((map.levels.get(page.id) ?? "none") === "none" || page.in_trash) continue;
        if (q && !page.title.toLowerCase().includes(q)) continue;
        results.push(pageObject(page));
      }
    }
    if (!input.filter || input.filter.value === "database") {
      const databases = await db.query<{
        id: string;
        page_id: string | null;
        name: string;
        description: string;
        created_at: string;
        updated_at: string;
      }>(
        "SELECT id, page_id, name, description, created_at, updated_at FROM databases WHERE workspace_id = $1 AND archived_at IS NULL",
        [workspaceId],
      );
      for (const database of databases.rows) {
        if (!database.page_id || (map.levels.get(database.page_id) ?? "none") === "none") continue;
        if (q && !database.name.toLowerCase().includes(q)) continue;
        const bundle = await loadDatabaseBundle(db, database.id, workspaceId);
        results.push({
          object: "database",
          id: database.id,
          title: simpleRichText(database.name),
          description: simpleRichText(database.description),
          created_time: database.created_at,
          last_edited_time: database.updated_at,
          data_sources: bundle.dataSources.map((ds) => ({ id: ds.id, name: ds.name })),
          url: `/app/db/${database.id}`,
        });
      }
    }
    results.sort((a, b) => {
      const direction = input.sort?.direction === "ascending" ? 1 : -1;
      if (!input.sort) return String(b.last_edited_time ?? "").localeCompare(String(a.last_edited_time ?? ""));
      return direction * String(a.last_edited_time ?? "").localeCompare(String(b.last_edited_time ?? ""));
    });
    const slice = results.slice(offset, offset + input.page_size);
    return {
      object: "list",
      results: slice,
      next_cursor: offset + input.page_size < results.length ? encodeCursor(offset + input.page_size) : null,
      has_more: offset + input.page_size < results.length,
      type: "page_or_database",
    };
  });

  // -------------------------------------------------------------------------
  // Pages
  // -------------------------------------------------------------------------
  app.post("/v1/pages", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const raw = parseRequestBody(request);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      requireCapability(auth, "insert_content");
      const input = z
        .object({
          parent: z.union([
            z.object({ type: z.literal("workspace"), workspace: z.literal(true).optional() }),
            z.object({ type: z.literal("page_id"), page_id: z.string() }),
            z.object({ type: z.literal("database_id"), database_id: z.string() }),
            z.object({ type: z.literal("data_source_id"), data_source_id: z.string() }),
          ]),
          properties: z.record(z.string(), z.unknown()).optional(),
          title: z.string().optional(),
          icon: z.union([z.string(), z.object({ type: z.string(), emoji: z.string().optional() })]).optional(),
          cover: z.object({ external: z.object({ url: z.string() }) }).optional(),
          children: z.array(z.unknown()).optional(),
        })
        .parse(raw);
      const icon = typeof input.icon === "string" ? input.icon : (input.icon?.emoji ?? null);
      const cover = input.cover?.external.url ?? null;
      const children = parseChildrenInput(input.children ?? []);
      for (const child of children) validateBlockPayload(child);
      if (input.parent.type === "page_id") {
        const parent = await getPageRow(db, input.parent.page_id, workspaceId);
        const access = await requirePageAccess(db, {
          workspaceId,
          auth,
          pageId: parent.id,
          action: "edit_content",
        });
        assertPageUnlocked(access);
        const properties = input.properties ?? {};
        const title =
          input.title ?? extractTextFromRichText(properties.title ?? properties.Name ?? properties.name) ?? "";
        const page = await db.transaction(async (tx) => {
          const created = await createPage(tx, {
            workspaceId,
            parentType: "page",
            parentId: parent.id,
            title: title || "",
            icon,
            cover,
            teamspaceId: parent.teamspace_id,
            createdBy: auth.userId,
            ...(children.length > 0 ? { blocks: children } : {}),
          });
          await snapshotPage(tx, created, auth.userId, "created");
          return created;
        });
        await rebuildPageDerivedData(db, page);
        await publishEvent(db, {
          workspaceId,
          type: "page.created",
          aggregateType: "page",
          aggregateId: page.id,
          payload: { id: page.id, title: page.title },
        });
        reply.code(200);
        return { statusCode: 200, body: pageObject(page) };
      }
      // Database/data source parent -> create record page
      let dataSourceId: string;
      if (input.parent.type === "data_source_id") {
        const ds = await loadDataSource(db, input.parent.data_source_id, workspaceId);
        if (!ds.database.page_id) throw errors.notFound("Database has no page");
        const access = await requirePageAccess(db, {
          workspaceId,
          auth,
          pageId: ds.database.page_id,
          action: "edit_content",
        });
        assertPageUnlocked(access);
        dataSourceId = ds.dataSource.id;
      } else if (input.parent.type === "database_id") {
        const bundle = await loadDatabaseBundle(db, input.parent.database_id, workspaceId);
        if (!bundle.database.page_id) throw errors.notFound("Database has no page");
        const access = await requirePageAccess(db, {
          workspaceId,
          auth,
          pageId: bundle.database.page_id,
          action: "edit_content",
        });
        assertPageUnlocked(access);
        const ds =
          bundle.dataSources.find((item) => item.properties.some((property) => property.type === "title")) ??
          bundle.dataSources[0];
        if (!ds) throw errors.validation("Database has no data source");
        dataSourceId = ds.id;
      } else {
        const member = await getMembership(db, workspaceId, auth.userId);
        if (!member || ["guest", "restricted"].includes(member.role)) throw errors.forbidden();
        const properties = input.properties ?? {};
        const title = input.title ?? extractTextFromRichText(properties.title ?? properties.Name ?? "");
        const page = await db.transaction(async (tx) => {
          const created = await createPage(tx, {
            workspaceId,
            parentType: "workspace",
            parentId: null,
            title: title || "",
            icon,
            cover,
            createdBy: auth.userId,
            ...(children.length > 0 ? { blocks: children } : {}),
          });
          await snapshotPage(tx, created, auth.userId, "created");
          return created;
        });
        await rebuildPageDerivedData(db, page);
        reply.code(200);
        return { statusCode: 200, body: pageObject(page) };
      }
      const { database, properties } = await loadDataSource(db, dataSourceId, workspaceId);
      const parsed = parsePropertyInput(properties, input.properties ?? { title: input.title ?? "" });
      const validated = await validateRecordInput(db, workspaceId, properties, parsed);
      const titleProp = properties.find((property) => property.type === "title");
      if (titleProp && !validated[titleProp.name]) validated[titleProp.name] = "Untitled";
      const title = titleProp ? String(validated[titleProp.name] ?? "Untitled") : "Untitled";
      const created = await db.transaction(async (tx) => {
        const page = await createPage(tx, {
          workspaceId,
          parentType: database.page_id ? "page" : "database",
          parentId: database.page_id ?? database.id,
          title,
          icon: icon ?? "▤",
          createdBy: auth.userId,
          ...(children.length > 0 ? { blocks: children } : {}),
        });
        const recordId = newId("rec");
        const inserted = await tx.query<RecordRow>(
          "INSERT INTO records (id, workspace_id, data_source_id, page_id, properties, created_by, updated_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $6) RETURNING *",
          [recordId, workspaceId, dataSourceId, page.id, JSON.stringify(validated), auth.userId],
        );
        await tx.query("UPDATE pages SET layout = layout || $2::jsonb WHERE id = $1", [
          page.id,
          JSON.stringify({ databaseId: database.id, dataSourceId, recordId }),
        ]);
        return { page, record: inserted.rows[0]! };
      });
      await rebuildPageDerivedData(db, created.page);
      await publishEvent(db, {
        workspaceId,
        type: "page.created",
        aggregateType: "record",
        aggregateId: created.record.id,
        payload: { id: created.record.id, pageId: created.page.id },
      });
      const computed = await computeSourceRows(db, workspaceId, dataSourceId);
      const rendered = computed.rendered.get(created.record.id) ?? validated;
      const dbProps = Object.fromEntries(
        properties.map((property) => [property.name, formatPropertyValue(property, rendered[property.name])]),
      );
      reply.code(200);
      return { statusCode: 200, body: pageObject(created.page, dbProps) };
    });
  });

  app.get("/v1/pages/:pageId", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_content");
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const page = await getPageRow(db, pageId, workspaceId);
    await requirePageView(db, { workspaceId, auth, pageId });
    setEtag(reply, page.updated_at);
    const record = await db.query<RecordRow>(
      "SELECT * FROM records WHERE page_id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
      [pageId, workspaceId],
    );
    if (record.rows[0]) {
      const computed = await computeSourceRows(db, workspaceId, record.rows[0].data_source_id);
      const source = await loadDataSource(db, record.rows[0].data_source_id, workspaceId);
      const rendered = computed.rendered.get(record.rows[0].id) ?? record.rows[0].properties;
      const dbProps = Object.fromEntries(
        source.properties.map((property) => [property.name, formatPropertyValue(property, rendered[property.name])]),
      );
      return pageObject(page, dbProps);
    }
    return pageObject(page);
  });

  app.patch("/v1/pages/:pageId", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const raw = parseRequestBody(request);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      requireCapability(auth, "update_content");
      const page = await getPageRow(db, pageId, workspaceId);
      checkIfMatch(request, page.updated_at);
      const access = await requirePageAccess(db, {
        workspaceId,
        auth,
        pageId,
        action: "edit_content",
      });
      const input = z
        .object({
          properties: z.record(z.string(), z.unknown()).optional(),
          title: z.string().max(300).optional(),
          icon: z.union([z.string(), z.object({ emoji: z.string() }), z.null()]).optional(),
          cover: z
            .object({ external: z.object({ url: z.string() }) })
            .nullable()
            .optional(),
          archived: z.boolean().optional(),
          in_trash: z.boolean().optional(),
          is_locked: z.boolean().optional(),
        })
        .parse(raw);
      if (access.page.is_locked && (input.is_locked !== false || !canPerform(access.level, "share"))) {
        assertPageUnlocked(access);
      }
      const record = await db.query<RecordRow>(
        "SELECT * FROM records WHERE page_id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
        [pageId, workspaceId],
      );
      let nextTitle = page.title;
      if (record.rows[0]) {
        const { properties } = await loadDataSource(db, record.rows[0].data_source_id, workspaceId);
        const parsed = parsePropertyInput(properties, input.properties ?? {});
        const validated = await validateRecordInput(db, workspaceId, properties, parsed);
        const nextProps = { ...record.rows[0].properties, ...validated };
        const titleProp = properties.find((property) => property.type === "title");
        if (titleProp && typeof validated[titleProp.name] === "string") nextTitle = validated[titleProp.name] as string;
        await db.query("UPDATE records SET properties = $2::jsonb, updated_by = $3, updated_at = now() WHERE id = $1", [
          record.rows[0].id,
          JSON.stringify(nextProps),
          auth.userId,
        ]);
      } else if (input.properties && typeof input.properties.title === "string") {
        nextTitle = input.properties.title.slice(0, 300);
      } else if (input.properties && Array.isArray(input.properties.title)) {
        nextTitle = extractTextFromRichText(input.properties.title).slice(0, 300);
      }
      if (input.title !== undefined) nextTitle = input.title;
      const icon =
        input.icon === null ? null : typeof input.icon === "string" ? input.icon : (input.icon?.emoji ?? page.icon);
      const cover = input.cover === null ? null : (input.cover?.external.url ?? page.cover);
      const toTrash = input.archived === true || input.in_trash === true;
      const restore = input.archived === false || input.in_trash === false;
      if (toTrash) {
        await db.query(
          "UPDATE pages SET in_trash = true, trashed_at = now(), updated_by = $2, updated_at = now() WHERE id = $1",
          [pageId, auth.userId],
        );
        await removeSearchDocument(db, workspaceId, "page", pageId);
        await publishEvent(db, {
          workspaceId,
          type: "page.deleted",
          aggregateType: "page",
          aggregateId: pageId,
          payload: { id: pageId },
        });
      } else if (restore) {
        await db.query(
          "UPDATE pages SET in_trash = false, trashed_at = NULL, updated_by = $2, updated_at = now() WHERE id = $1",
          [pageId, auth.userId],
        );
      } else {
        await db.query(
          "UPDATE pages SET title = $2, icon = $3, cover = $4, is_locked = COALESCE($5, is_locked), updated_by = $6, updated_at = now() WHERE id = $1",
          [pageId, nextTitle, icon, cover, input.is_locked ?? null, auth.userId],
        );
      }
      const updated = await getPageRow(db, pageId, workspaceId);
      await maybeSnapshotPage(db, updated, auth.userId);
      await rebuildPageDerivedData(db, updated);
      await publishEvent(db, {
        workspaceId,
        type: "page.updated",
        aggregateType: "page",
        aggregateId: pageId,
        payload: { id: pageId, title: updated.title },
      });
      setEtag(reply, updated.updated_at);
      let body = pageObject(updated);
      if (record.rows[0]) {
        const computed = await computeSourceRows(db, workspaceId, record.rows[0].data_source_id);
        const source = await loadDataSource(db, record.rows[0].data_source_id, workspaceId);
        const rendered = computed.rendered.get(record.rows[0].id) ?? record.rows[0].properties;
        body = pageObject(
          updated,
          Object.fromEntries(
            source.properties.map((property) => [
              property.name,
              formatPropertyValue(property, rendered[property.name]),
            ]),
          ),
        );
      }
      return { statusCode: 200, body };
    });
  });

  app.delete("/v1/pages/:pageId", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    requireCapability(auth, "update_content");
    const page = await getPageRow(db, pageId, workspaceId);
    const access = await requirePageAccess(db, { workspaceId, auth, pageId, action: "edit_content" });
    assertPageUnlocked(access);
    await db.query(
      "UPDATE pages SET in_trash = true, trashed_at = now(), updated_by = $2, updated_at = now() WHERE id = $1",
      [pageId, auth.userId],
    );
    await removeSearchDocument(db, workspaceId, "page", pageId);
    await publishEvent(db, {
      workspaceId,
      type: "page.deleted",
      aggregateType: "page",
      aggregateId: pageId,
      payload: { id: pageId },
    });
    reply.code(200);
    return pageObject({ ...page, in_trash: true });
  });

  // Markdown content API (FUN-118)
  app.get("/v1/pages/:pageId/markdown", async (request) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_content");
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const page = await getPageRow(db, pageId, workspaceId);
    await requirePageView(db, { workspaceId, auth, pageId });
    const blocks = await listBlocksFlat(db, pageId);
    const markdown = blocksToMarkdown(
      blocks.map((block) => ({
        id: block.id,
        type: block.type as never,
        content: block.content,
        richText: block.rich_text,
      })),
    );
    return {
      object: "page_markdown",
      id: pageId,
      markdown: `# ${page.title}\n\n${markdown}`,
      truncated: false,
      unknown_block_ids: [],
    };
  });

  app.patch("/v1/pages/:pageId/markdown", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const raw = parseRequestBody(request);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      requireCapability(auth, "update_content");
      const input = z
        .object({
          markdown: z.string().max(500_000),
          type: z.enum(["replace_content", "insert_content", "update_content"]).default("replace_content"),
        })
        .parse(raw);
      const page = await getPageRow(db, pageId, workspaceId);
      const access = await requirePageAccess(db, {
        workspaceId,
        auth,
        pageId,
        action: "edit_content",
      });
      assertPageUnlocked(access);
      const parsed = markdownToBlocks(input.markdown);
      for (const block of parsed)
        validateBlockPayload({
          type: block.type,
          content: block.content,
          richText: block.richText,
        });
      if (input.type === "replace_content") {
        await snapshotPage(db, page, auth.userId, "before-markdown-update");
        await db.query(
          "UPDATE blocks SET archived = true, updated_at = now() WHERE page_id = $1 AND archived = false",
          [pageId],
        );
      }
      let previousPosition: string | null = null;
      if (input.type === "insert_content") {
        const last = await db.query<{ position: string }>(
          "SELECT position FROM blocks WHERE page_id = $1 AND parent_id IS NULL AND archived = false ORDER BY position DESC LIMIT 1",
          [pageId],
        );
        previousPosition = last.rows[0]?.position ?? null;
      }
      const { generateFractionalIndex } = await import("@lume/core");
      for (const block of parsed) {
        const position = generateFractionalIndex(previousPosition, null);
        previousPosition = position;
        await db.query(
          "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position, created_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)",
          [
            newId("blk"),
            workspaceId,
            pageId,
            block.type,
            JSON.stringify(block.content ?? {}),
            JSON.stringify(block.richText ?? []),
            position,
            auth.userId,
          ],
        );
      }
      await db.query("UPDATE pages SET updated_at = now(), updated_by = $2 WHERE id = $1", [pageId, auth.userId]);
      await rebuildPageDerivedData(db, await getPageRow(db, pageId, workspaceId));
      await publishEvent(db, {
        workspaceId,
        type: "page.content_updated",
        aggregateType: "page",
        aggregateId: pageId,
        payload: { id: pageId, blocks: parsed.length },
      });
      reply.code(200);
      return {
        statusCode: 200,
        body: { object: "page_markdown", id: pageId, markdown: input.markdown, truncated: false },
      };
    });
  });

  // -------------------------------------------------------------------------
  // Blocks
  // -------------------------------------------------------------------------
  app.get("/v1/blocks/:blockId", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_content");
    const { blockId } = z.object({ blockId: z.string() }).parse(request.params);
    const row = await db.query<BlockRow>("SELECT * FROM blocks WHERE id = $1 AND workspace_id = $2", [
      blockId,
      workspaceId,
    ]);
    if (!row.rows[0]) throw errors.notFound("Block not found");
    await requirePageView(db, { workspaceId, auth, pageId: row.rows[0].page_id });
    setEtag(reply, row.rows[0].updated_at);
    const children = db.query<BlockRow>(
      "SELECT * FROM blocks WHERE parent_id = $1 AND archived = false ORDER BY position",
      [blockId],
    );
    return blockObject(
      row.rows[0],
      (await children).rows.map((child) => blockObject(child)),
    );
  });

  app.get("/v1/blocks/:blockId/children", async (request, _reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_content");
    const { blockId } = z.object({ blockId: z.string() }).parse(request.params);
    const query = z
      .object({
        page_size: z.coerce.number().int().min(1).max(100).default(50),
        start_cursor: z.string().optional(),
      })
      .parse(request.query);
    const row = await db.query<BlockRow>("SELECT * FROM blocks WHERE id = $1 AND workspace_id = $2", [
      blockId,
      workspaceId,
    ]);
    if (row.rows[0]) {
      await requirePageView(db, { workspaceId, auth, pageId: row.rows[0].page_id });
      const offset = decodeCursor(query.start_cursor);
      const children = await db.query<BlockRow>(
        "SELECT * FROM blocks WHERE parent_id = $1 AND archived = false ORDER BY position LIMIT $2 OFFSET $3",
        [blockId, query.page_size + 1, offset],
      );
      const hasMore = children.rows.length > query.page_size;
      const page = children.rows.slice(0, query.page_size);
      return {
        object: "list",
        results: page.map((child) => blockObject(child)),
        next_cursor: hasMore ? encodeCursor(offset + query.page_size) : null,
        has_more: hasMore,
      };
    }
    // Allow using a page id as block id (page children are blocks with parent=page).
    const page = await getPageRow(db, blockId, workspaceId);
    await requirePageView(db, { workspaceId, auth, pageId: blockId });
    const offset = decodeCursor(query.start_cursor);
    const children = await db.query<BlockRow>(
      "SELECT * FROM blocks WHERE page_id = $1 AND parent_id IS NULL AND archived = false ORDER BY position LIMIT $2 OFFSET $3",
      [blockId, query.page_size + 1, offset],
    );
    const hasMore = children.rows.length > query.page_size;
    const pageRows = children.rows.slice(0, query.page_size);
    void page;
    return {
      object: "list",
      results: pageRows.map((child) => blockObject(child)),
      next_cursor: hasMore ? encodeCursor(offset + query.page_size) : null,
      has_more: hasMore,
    };
  });

  app.patch("/v1/blocks/:blockId", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const { blockId } = z.object({ blockId: z.string() }).parse(request.params);
    const raw = parseRequestBody(request);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      requireCapability(auth, "update_content");
      const row = await db.query<BlockRow>("SELECT * FROM blocks WHERE id = $1 AND workspace_id = $2", [
        blockId,
        workspaceId,
      ]);
      if (!row.rows[0]) throw errors.notFound("Block not found");
      const block = row.rows[0];
      const access = await requirePageAccess(db, {
        workspaceId,
        auth,
        pageId: block.page_id,
        action: "edit_content",
      });
      assertPageUnlocked(access);
      checkIfMatch(request, block.updated_at);
      const input = z
        .object({
          type: z.string().optional(),
          archived: z.boolean().optional(),
          content: z.record(z.string(), z.unknown()).optional(),
          richText: z.array(z.unknown()).optional(),
          text: z.string().optional(),
        })
        .parse(raw);
      // Accept property-shaped payloads such as {paragraph: {rich_text: [...]}}.
      const type = input.type ?? block.type;
      const rawPayload = (raw[type] ?? {}) as Record<string, unknown>;
      const richTextInput =
        input.richText ?? rawPayload.rich_text ?? (input.text !== undefined ? input.text : undefined);
      const contentPatch: Record<string, unknown> = { ...(input.content ?? {}) };
      if (type === "to_do" && rawPayload.checked !== undefined) contentPatch.checked = rawPayload.checked;
      if (type === "code" && rawPayload.language !== undefined) contentPatch.language = rawPayload.language;
      if (type === "equation" && rawPayload.expression !== undefined) contentPatch.expression = rawPayload.expression;
      if (["image", "video", "audio", "file", "pdf"].includes(type) && rawPayload.external)
        contentPatch.url = (rawPayload.external as { url?: string }).url;
      const patch: {
        content?: Record<string, unknown>;
        richText?: RichTextSpan[];
        type?: string;
        archived?: boolean;
      } = {};
      if (input.type) patch.type = input.type;
      if (Object.keys(contentPatch).length > 0) patch.content = contentPatch;
      if (input.archived !== undefined) patch.archived = input.archived;
      if (richTextInput !== undefined)
        patch.richText =
          typeof richTextInput === "string"
            ? richTextInput
              ? [{ text: richTextInput }]
              : []
            : validateRichText(richTextFromInput(richTextInput));
      const updated = await updateBlockRow(db, block, patch, auth.userId);
      await rebuildPageDerivedData(db, await getPageRow(db, block.page_id, workspaceId));
      setEtag(reply, updated.updated_at);
      return { statusCode: 200, body: blockObject(updated) };
    });
  });

  app.delete("/v1/blocks/:blockId", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const { blockId } = z.object({ blockId: z.string() }).parse(request.params);
    requireCapability(auth, "update_content");
    const row = await db.query<BlockRow>("SELECT * FROM blocks WHERE id = $1 AND workspace_id = $2", [
      blockId,
      workspaceId,
    ]);
    if (!row.rows[0]) throw errors.notFound("Block not found");
    const deleteAccess = await requirePageAccess(db, {
      workspaceId,
      auth,
      pageId: row.rows[0].page_id,
      action: "edit_content",
    });
    assertPageUnlocked(deleteAccess);
    await db.query("UPDATE blocks SET archived = true, updated_at = now(), version = version + 1 WHERE id = $1", [
      blockId,
    ]);
    await rebuildPageDerivedData(db, await getPageRow(db, row.rows[0].page_id, workspaceId));
    reply.code(200);
    return blockObject({ ...row.rows[0], archived: true });
  });

  app.patch("/v1/blocks/:blockId/children", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const { blockId } = z.object({ blockId: z.string() }).parse(request.params);
    const raw = parseRequestBody(request);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      requireCapability(auth, "insert_content");
      let pageId: string;
      let parentId: string | null;
      const blockRow = await db.query<BlockRow>(
        "SELECT * FROM blocks WHERE id = $1 AND workspace_id = $2 AND archived = false",
        [blockId, workspaceId],
      );
      if (blockRow.rows[0]) {
        pageId = blockRow.rows[0].page_id;
        parentId = blockRow.rows[0].id;
      } else {
        const page = await getPageRow(db, blockId, workspaceId);
        pageId = page.id;
        parentId = null;
      }
      const access = await requirePageAccess(db, {
        workspaceId,
        auth,
        pageId,
        action: "edit_content",
      });
      assertPageUnlocked(access);
      const input = z.object({ children: z.array(z.unknown()).min(1).max(100) }).parse(raw);
      const blocks = parseChildrenInput(input.children);
      for (const block of blocks) validateBlockPayload(block);
      const { generateFractionalIndex } = await import("@lume/core");
      const last = await db.query<{ position: string }>(
        `SELECT position FROM blocks WHERE page_id = $1 AND archived = false AND ${parentId ? "parent_id = $2" : "parent_id IS NULL"} ORDER BY position DESC LIMIT 1`,
        parentId ? [pageId, parentId] : [pageId],
      );
      let previous = last.rows[0]?.position ?? null;
      const created: BlockRow[] = [];
      for (const block of blocks) {
        const position = generateFractionalIndex(previous, null);
        previous = position;
        const inserted = await db.query<BlockRow>(
          "INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, created_by) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9) RETURNING *",
          [
            newId("blk"),
            workspaceId,
            pageId,
            parentId,
            block.type,
            JSON.stringify(block.content ?? {}),
            JSON.stringify(block.richText ?? []),
            position,
            auth.userId,
          ],
        );
        created.push(inserted.rows[0]!);
      }
      await db.query("UPDATE pages SET updated_at = now(), updated_by = $2 WHERE id = $1", [pageId, auth.userId]);
      await rebuildPageDerivedData(db, await getPageRow(db, pageId, workspaceId));
      reply.code(200);
      return {
        statusCode: 200,
        body: { object: "list", results: created.map((block) => blockObject(block)) },
      };
    });
  });

  // -------------------------------------------------------------------------
  // Databases & data sources
  // -------------------------------------------------------------------------
  function propertiesToLume(
    properties: Record<string, unknown>,
  ): Array<{ name: string; type: string; config: Record<string, unknown> }> {
    const result = [];
    for (const [name, raw] of Object.entries(properties)) {
      if (typeof raw !== "object" || raw === null) throw errors.validation(`Invalid property "${name}"`);
      const record = raw as Record<string, unknown>;
      const type = String(Object.keys(record)[0] ?? "rich_text");
      const config: Record<string, unknown> = {};
      const typeConfig = record[type] as Record<string, unknown> | undefined;
      if (typeConfig && Array.isArray(typeConfig.options)) {
        config.options = typeConfig.options.map((option) =>
          typeof option === "object" && option !== null && "name" in (option as Record<string, unknown>)
            ? String((option as { name: unknown }).name)
            : String(option),
        );
      }
      if (type === "relation" && typeConfig && typeof typeConfig.data_source_id === "string") {
        config.dataSourceId = typeConfig.data_source_id;
        config.type = typeConfig.type === "dual_property" ? "dual_property" : "single_property";
        if (typeof typeConfig.synced_property_name === "string") config.relationName = typeConfig.synced_property_name;
      }
      if (type === "formula" && typeConfig && typeof typeConfig.expression === "string")
        config.expression = typeConfig.expression;
      if (type === "rollup" && typeConfig) {
        config.relationPropertyId = typeConfig.relation_property_name ?? typeConfig.relation_property_id;
        config.targetPropertyId = typeConfig.rollup_property_name ?? typeConfig.rollup_property_id;
        config.function = typeConfig.function;
      }
      if (type === "number" && typeConfig && typeof typeConfig.format === "string") config.format = typeConfig.format;
      result.push({ name, type: isValidPropertyType(type) ? type : "rich_text", config });
    }
    return result;
  }

  async function databaseObject(databaseId: string, workspaceId: string) {
    const bundle = await loadDatabaseBundle(db, databaseId, workspaceId);
    return {
      object: "database",
      id: bundle.database.id,
      created_time: bundle.database.created_at,
      last_edited_time: bundle.database.updated_at,
      title: simpleRichText(bundle.database.name),
      description: simpleRichText(bundle.database.description),
      archived: Boolean(bundle.database.archived_at),
      in_trash: Boolean(bundle.database.archived_at),
      is_inline: false,
      parent: bundle.database.page_id
        ? { type: "page_id", page_id: bundle.database.page_id }
        : { type: "workspace", workspace: true },
      url: `/app/db/${bundle.database.id}`,
      data_sources: bundle.dataSources.map((ds) => ({
        id: ds.id,
        name: ds.name,
        properties: Object.fromEntries(
          ds.properties.map((property) => [
            property.name,
            {
              id: property.id,
              name: property.name,
              type: property.type,
              config: property.config ?? {},
            },
          ]),
        ),
        views: bundle.views.filter((view) => view.data_source_id === ds.id).map(viewJsonOut),
      })),
      properties: Object.fromEntries(
        (bundle.dataSources[0]?.properties ?? []).map((property) => [
          property.name,
          { id: property.id, name: property.name, type: property.type },
        ]),
      ),
    };
  }

  function viewJsonOut(view: ViewRow) {
    return {
      object: "view",
      id: view.id,
      database_id: view.database_id,
      data_source_id: view.data_source_id,
      name: view.name,
      type: view.type,
      configuration: view.config,
      created_time: view.created_at,
      last_edited_time: view.updated_at,
    };
  }

  app.post("/v1/databases", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const raw = parseRequestBody(request);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      requireCapability(auth, "insert_content");
      const input = z
        .object({
          parent: z.union([
            z.object({ type: z.literal("page_id"), page_id: z.string() }),
            z.object({ type: z.literal("workspace"), workspace: z.literal(true).optional() }),
          ]),
          title: z.array(z.unknown()).optional(),
          name: z.string().optional(),
          description: z.array(z.unknown()).optional(),
          properties: z.record(z.string(), z.unknown()).default({ Name: { title: {} } }),
        })
        .parse(raw);
      const name = extractTextFromRichText(input.title) || input.name || "Database";
      let parentPageId: string | null = null;
      if (input.parent.type === "page_id") {
        const parent = await getPageRow(db, input.parent.page_id, workspaceId);
        const parentAccess = await requirePageAccess(db, {
          workspaceId,
          auth,
          pageId: parent.id,
          action: "edit_content",
        });
        assertPageUnlocked(parentAccess);
        parentPageId = parent.id;
      } else {
        const member = await getMembership(db, workspaceId, auth.userId);
        if (!member || ["guest", "restricted"].includes(member.role)) throw errors.forbidden();
      }
      const properties = propertiesToLume(input.properties);
      const bundle = await createDatabaseInternal(ctx, {
        workspaceId,
        name,
        parentPageId,
        createdBy: auth.userId,
        properties,
      });
      const description = extractTextFromRichText(input.description);
      if (description)
        await db.query("UPDATE databases SET description = $2 WHERE id = $1", [
          bundle.database.id,
          description.slice(0, 2000),
        ]);
      reply.code(200);
      return { statusCode: 200, body: await databaseObject(bundle.database.id, workspaceId) };
    });
  });

  app.get("/v1/databases/:databaseId", async (request) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_content");
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const bundle = await loadDatabaseBundle(db, databaseId, workspaceId);
    if (!bundle.database.page_id) throw errors.notFound("Database not found");
    await requirePageView(db, { workspaceId, auth, pageId: bundle.database.page_id });
    return databaseObject(databaseId, workspaceId);
  });

  app.patch("/v1/databases/:databaseId", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const raw = parseRequestBody(request);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      requireCapability(auth, "update_content");
      const bundle = await loadDatabaseBundle(db, databaseId, workspaceId);
      if (!bundle.database.page_id) throw errors.notFound("Database not found");
      const databaseAccess = await requirePageAccess(db, {
        workspaceId,
        auth,
        pageId: bundle.database.page_id,
        action: "edit_structure",
      });
      assertPageUnlocked(databaseAccess);
      const input = z
        .object({
          title: z.array(z.unknown()).optional(),
          description: z.array(z.unknown()).optional(),
          archived: z.boolean().optional(),
        })
        .parse(raw);
      if (input.title) {
        const name = extractTextFromRichText(input.title);
        await db.query("UPDATE databases SET name = $2, updated_at = now() WHERE id = $1", [databaseId, name]);
        await db.query("UPDATE pages SET title = $2, updated_at = now() WHERE id = $1", [
          bundle.database.page_id,
          name,
        ]);
      }
      if (input.description)
        await db.query("UPDATE databases SET description = $2, updated_at = now() WHERE id = $1", [
          databaseId,
          extractTextFromRichText(input.description).slice(0, 2000),
        ]);
      if (input.archived !== undefined)
        await db.query(
          "UPDATE databases SET archived_at = CASE WHEN $2 THEN now() ELSE NULL END, updated_at = now() WHERE id = $1",
          [databaseId, input.archived],
        );
      reply.code(200);
      return { statusCode: 200, body: await databaseObject(databaseId, workspaceId) };
    });
  });

  app.post("/v1/data_sources", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const validation = z
      .object({
        parent: z.object({ type: z.literal("database_id"), database_id: z.string() }),
        title: z.array(z.unknown()).optional(),
        properties: z.record(z.string(), z.unknown()).default({ Name: { title: {} } }),
      })
      .safeParse(parseRequestBody(request));
    if (!validation.success) throw errors.validation("Invalid payload", validation.error.issues);
    const input = validation.data;
    requireCapability(auth, "insert_content");
    const databaseResult = await db.query<{ id: string; page_id: string | null }>(
      "SELECT id, page_id FROM databases WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL",
      [input.parent.database_id, workspaceId],
    );
    const databaseRow = databaseResult.rows[0];
    if (!databaseRow?.page_id) throw errors.notFound("Database not found");
    const dataSourceParentAccess = await requirePageAccess(db, {
      workspaceId,
      auth,
      pageId: databaseRow.page_id,
      action: "edit_structure",
    });
    assertPageUnlocked(dataSourceParentAccess);
    const name = extractTextFromRichText(input.title) || "Data source";
    const properties = propertiesToLume(input.properties);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      const dsId = newId("ds");
      const count = await db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM data_sources WHERE database_id = $1",
        [databaseRow.id],
      );
      await db.transaction(async (tx) => {
        await tx.query(
          "INSERT INTO data_sources (id, workspace_id, database_id, name, position, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
          [dsId, workspaceId, databaseRow.id, name, Number(count.rows[0]?.count ?? 0), auth.userId],
        );
        let position = 0;
        for (const property of properties) {
          await tx.query(
            "INSERT INTO database_properties (id, workspace_id, data_source_id, name, type, config, position) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
            [newId("prp"), workspaceId, dsId, property.name, property.type, JSON.stringify(property.config), position],
          );
          position += 1;
        }
      });
      const { defaultViewConfig } = await import("@lume/core");
      const props = await db.query<PropertyRow>(
        "SELECT * FROM database_properties WHERE data_source_id = $1 ORDER BY position",
        [dsId],
      );
      await db.query(
        "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by) VALUES ($1, $2, $3, $4, $5, 'table', $6::jsonb, $7, $8)",
        [
          newId("viw"),
          workspaceId,
          databaseRow.id,
          dsId,
          name,
          JSON.stringify(defaultViewConfig("table", props.rows as never)),
          `z${Date.now()}`,
          auth.userId,
        ],
      );
      reply.code(200);
      return {
        statusCode: 200,
        body: {
          object: "data_source",
          id: dsId,
          database_id: databaseRow.id,
          name: simpleRichText(name),
          properties: Object.fromEntries(
            props.rows.map((property) => [
              property.name,
              {
                id: property.id,
                name: property.name,
                type: property.type,
                config: property.config,
              },
            ]),
          ),
        },
      };
    });
  });

  app.get("/v1/data_sources/:dataSourceId", async (request) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_content");
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const { dataSource, database, properties } = await loadDataSource(db, dataSourceId, workspaceId);
    if (!database.page_id) throw errors.notFound("Data source not found");
    await requirePageView(db, { workspaceId, auth, pageId: database.page_id });
    return {
      object: "data_source",
      id: dataSource.id,
      database_id: database.id,
      name: simpleRichText(dataSource.name),
      properties: Object.fromEntries(
        properties.map((property) => [
          property.name,
          { id: property.id, name: property.name, type: property.type, config: property.config },
        ]),
      ),
    };
  });

  app.patch("/v1/data_sources/:dataSourceId", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const raw = parseRequestBody(request);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      requireCapability(auth, "update_content");
      const { database, properties } = await loadDataSource(db, dataSourceId, workspaceId);
      if (!database.page_id) throw errors.notFound("Data source not found");
      const dataSourceAccess = await requirePageAccess(db, {
        workspaceId,
        auth,
        pageId: database.page_id,
        action: "edit_structure",
      });
      assertPageUnlocked(dataSourceAccess);
      const input = z
        .object({
          title: z.array(z.unknown()).optional(),
          properties: z.record(z.string(), z.unknown()).optional(),
        })
        .parse(raw);
      if (input.title)
        await db.query("UPDATE data_sources SET name = $2, updated_at = now() WHERE id = $1", [
          dataSourceId,
          extractTextFromRichText(input.title),
        ]);
      if (input.properties) {
        for (const [name, rawProperty] of Object.entries(input.properties)) {
          const existing = properties.find((property) => property.name === name);
          if (existing) {
            const record = (typeof rawProperty === "object" && rawProperty !== null ? rawProperty : {}) as Record<
              string,
              unknown
            >;
            const type = String(Object.keys(record)[0] ?? existing.type);
            if (type !== existing.type) throw errors.validation(`Cannot change the type of property "${name}"`);
            const typeConfig = record[type] as Record<string, unknown> | undefined;
            const config = { ...existing.config };
            if (typeConfig && Array.isArray(typeConfig.options))
              config.options = typeConfig.options.map((option) =>
                typeof option === "object" && option !== null && "name" in (option as Record<string, unknown>)
                  ? String((option as { name: unknown }).name)
                  : String(option),
              );
            await db.query(
              "UPDATE database_properties SET config = $3::jsonb, updated_at = now() WHERE id = $1 AND data_source_id = $2",
              [existing.id, dataSourceId, JSON.stringify(config)],
            );
          } else {
            const specs = propertiesToLume({ [name]: rawProperty });
            const spec = specs[0]!;
            const maxPos = await db.query<{ max: number | null }>(
              "SELECT max(position) AS max FROM database_properties WHERE data_source_id = $1",
              [dataSourceId],
            );
            await db.query(
              "INSERT INTO database_properties (id, workspace_id, data_source_id, name, type, config, position) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
              [
                newId("prp"),
                workspaceId,
                dataSourceId,
                spec.name,
                spec.type,
                JSON.stringify(spec.config),
                (maxPos.rows[0]?.max ?? -1) + 1,
              ],
            );
          }
        }
      }
      const updated = await loadDataSource(db, dataSourceId, workspaceId);
      reply.code(200);
      return {
        statusCode: 200,
        body: {
          object: "data_source",
          id: dataSourceId,
          database_id: database.id,
          name: simpleRichText(updated.dataSource.name),
          properties: Object.fromEntries(
            updated.properties.map((property) => [
              property.name,
              {
                id: property.id,
                name: property.name,
                type: property.type,
                config: property.config,
              },
            ]),
          ),
        },
      };
    });
  });

  app.post("/v1/data_sources/:dataSourceId/query", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_content");
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const raw = parseRequestBody(request);
    const input = z
      .object({
        filter: z.unknown().optional(),
        sorts: z.array(z.unknown()).optional(),
        page_size: z.number().int().min(1).max(100).default(50),
        start_cursor: z.string().nullable().optional(),
      })
      .parse(raw ?? {});
    const { database, properties } = await loadDataSource(db, dataSourceId, workspaceId);
    if (!database.page_id) throw errors.notFound("Data source not found");
    await requirePageView(db, { workspaceId, auth, pageId: database.page_id });
    const filter = translateApiFilter(input.filter);
    const sorts = translateApiSorts(input.sorts);
    const result = await queryDataSource(db, {
      workspaceId,
      dataSourceId,
      ...(filter ? { filter: filter as never } : {}),
      ...(sorts ? { sorts } : {}),
      limit: input.page_size,
      ...(input.start_cursor ? { cursor: input.start_cursor } : {}),
    });
    const pageById = new Map<string, PageRow>();
    for (const record of result.records) {
      if (record.pageId) {
        const page = await getPageRow(db, record.pageId, workspaceId);
        pageById.set(record.id, page);
      }
    }
    const results = result.records.map((record) => {
      const page = pageById.get(record.id);
      const formatted = Object.fromEntries(
        properties.map((property) => [property.name, formatPropertyValue(property, record.properties[property.name])]),
      );
      return page ? pageObject(page, formatted) : { object: "page", id: record.id, properties: formatted };
    });
    reply.header("lume-total-count", String(result.total));
    return {
      object: "list",
      results,
      next_cursor: result.nextCursor,
      has_more: Boolean(result.nextCursor),
      type: "page",
    };
  });

  // -------------------------------------------------------------------------
  // Views API (FUN-119)
  // -------------------------------------------------------------------------
  app.post("/v1/views", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const raw = parseRequestBody(request);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      requireCapability(auth, "insert_content");
      const input = z
        .object({
          database_id: z.string(),
          data_source_id: z.string().optional(),
          name: z.string().trim().min(1).max(120).optional(),
          type: z.enum([
            "table",
            "board",
            "gallery",
            "list",
            "calendar",
            "timeline",
            "chart",
            "map",
            "dashboard",
            "form",
          ]),
          configuration: z.record(z.string(), z.unknown()).optional(),
        })
        .parse(raw);
      const bundle = await loadDatabaseBundle(db, input.database_id, workspaceId);
      if (!bundle.database.page_id) throw errors.notFound("Database not found");
      const viewCreateAccess = await requirePageAccess(db, {
        workspaceId,
        auth,
        pageId: bundle.database.page_id,
        action: "edit_content",
      });
      assertPageUnlocked(viewCreateAccess);
      const ds = input.data_source_id
        ? bundle.dataSources.find((item) => item.id === input.data_source_id)
        : bundle.dataSources[0];
      if (!ds) throw errors.validation("Invalid data source");
      const { defaultViewConfig, generateFractionalIndex } = await import("@lume/core");
      const base = defaultViewConfig(input.type, ds.properties as never);
      const config = validateViewOrThrow(
        { ...base, ...(input.configuration ?? {}), type: input.type } as never,
        ds.properties,
      );
      const id = newId("viw");
      const last = bundle.views[bundle.views.length - 1]?.position ?? null;
      await db.query(
        "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)",
        [
          id,
          workspaceId,
          input.database_id,
          ds.id,
          input.name ?? config.name ?? input.type,
          input.type,
          JSON.stringify(config),
          generateFractionalIndex(last, null),
          auth.userId,
        ],
      );
      await publishEvent(db, {
        workspaceId,
        type: "view.created",
        aggregateType: "view",
        aggregateId: id,
        payload: { id },
      });
      const row = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1", [id]);
      reply.code(200);
      return { statusCode: 200, body: viewJsonOut(row.rows[0]!) };
    });
  });

  app.get("/v1/views/:viewId", async (request) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_content");
    const { viewId } = z.object({ viewId: z.string() }).parse(request.params);
    const row = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1 AND workspace_id = $2", [
      viewId,
      workspaceId,
    ]);
    if (!row.rows[0]) throw errors.notFound("View not found");
    const database = await db.query<{ page_id: string | null }>("SELECT page_id FROM databases WHERE id = $1", [
      row.rows[0].database_id,
    ]);
    if (!database.rows[0]?.page_id) throw errors.notFound("View not found");
    await requirePageView(db, { workspaceId, auth, pageId: database.rows[0].page_id });
    return viewJsonOut(row.rows[0]);
  });

  app.patch("/v1/views/:viewId", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const { viewId } = z.object({ viewId: z.string() }).parse(request.params);
    const raw = parseRequestBody(request);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      requireCapability(auth, "update_content");
      const row = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1 AND workspace_id = $2", [
        viewId,
        workspaceId,
      ]);
      if (!row.rows[0]) throw errors.notFound("View not found");
      const view = row.rows[0];
      const database = await db.query<{ page_id: string | null }>("SELECT page_id FROM databases WHERE id = $1", [
        view.database_id,
      ]);
      if (!database.rows[0]?.page_id) throw errors.notFound("View not found");
      const access = await requirePageAccess(db, {
        workspaceId,
        auth,
        pageId: database.rows[0].page_id,
        action: "edit_content",
      });
      assertPageUnlocked(access);
      const input = z
        .object({
          name: z.string().trim().min(1).max(120).optional(),
          configuration: z.record(z.string(), z.unknown()).optional(),
        })
        .parse(raw);
      const bundle = await loadDatabaseBundle(db, view.database_id, workspaceId);
      const ds = bundle.dataSources.find((item) => item.id === view.data_source_id) ?? bundle.dataSources[0];
      if (!ds) throw errors.validation("Invalid data source");
      let nextConfig = view.config;
      if (input.configuration) {
        if (!canPerform(access.level, "edit_structure"))
          throw errors.forbidden("Structural view changes require full access");
        nextConfig = validateViewOrThrow(
          { ...view.config, ...input.configuration, type: view.type } as never,
          ds.properties,
        );
      }
      await db.query(
        "UPDATE views SET name = COALESCE($2, name), config = $3::jsonb, updated_at = now() WHERE id = $1",
        [viewId, input.name ?? null, JSON.stringify(nextConfig)],
      );
      const updated = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1", [viewId]);
      reply.code(200);
      return { statusCode: 200, body: viewJsonOut(updated.rows[0]!) };
    });
  });

  app.post("/v1/views/:viewId/query", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_content");
    const { viewId } = z.object({ viewId: z.string() }).parse(request.params);
    const raw = parseRequestBody(request);
    const input = z
      .object({
        page_size: z.number().int().min(1).max(100).default(50),
        start_cursor: z.string().nullable().optional(),
        filter: z.unknown().optional(),
        sorts: z.array(z.unknown()).optional(),
      })
      .parse(raw ?? {});
    const viewRow = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1 AND workspace_id = $2", [
      viewId,
      workspaceId,
    ]);
    if (!viewRow.rows[0]) throw errors.notFound("View not found");
    const database = await db.query<{ page_id: string | null }>("SELECT page_id FROM databases WHERE id = $1", [
      viewRow.rows[0].database_id,
    ]);
    if (!database.rows[0]?.page_id) throw errors.notFound("View not found");
    await requirePageView(db, { workspaceId, auth, pageId: database.rows[0].page_id });
    const filter = translateApiFilter(input.filter);
    const sorts = translateApiSorts(input.sorts);
    const result = await queryView(db, {
      workspaceId,
      viewId,
      limit: input.page_size,
      ...(input.start_cursor ? { cursor: input.start_cursor } : {}),
      ...(filter ? { filter: filter as never } : {}),
      ...(sorts ? { sorts } : {}),
    });
    const source = await loadDataSource(db, result.dataSourceId, workspaceId);
    const results = [];
    for (const record of result.result.records) {
      const page = record.pageId ? await getPageRow(db, record.pageId, workspaceId) : null;
      const formatted = Object.fromEntries(
        source.properties.map((property) => [
          property.name,
          formatPropertyValue(property, record.properties[property.name]),
        ]),
      );
      results.push(page ? pageObject(page, formatted) : { object: "page", id: record.id, properties: formatted });
    }
    reply.code(200);
    return (
      results && {
        object: "list",
        results,
        next_cursor: result.result.nextCursor,
        has_more: Boolean(result.result.nextCursor),
        type: "page",
      }
    );
  });

  // -------------------------------------------------------------------------
  // Comments
  // -------------------------------------------------------------------------
  app.get("/v1/comments", async (request) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_comments");
    const query = z
      .object({
        block_id: z.string().optional(),
        page_id: z.string().optional(),
        page_size: z.coerce.number().int().min(1).max(100).default(50),
        start_cursor: z.string().optional(),
      })
      .parse(request.query);
    if (!query.block_id && !query.page_id) throw errors.validation("Provide block_id or page_id");
    let pageId = query.page_id ?? null;
    if (query.block_id) {
      const block = await db.query<{ page_id: string }>(
        "SELECT page_id FROM blocks WHERE id = $1 AND workspace_id = $2",
        [query.block_id, workspaceId],
      );
      if (!block.rows[0]) throw errors.notFound("Block not found");
      pageId = block.rows[0].page_id;
    }
    await requirePageView(db, { workspaceId, auth, pageId: pageId! });
    const offset = decodeCursor(query.start_cursor);
    const rows = await db.query<{
      id: string;
      page_id: string;
      parent_id: string | null;
      block_id: string | null;
      content: string;
      resolved: boolean;
      created_at: string;
      author_id: string | null;
    }>(
      `SELECT id, page_id, parent_id, block_id, content, resolved, created_at, author_id FROM comments
       WHERE workspace_id = $1 AND page_id = $2 AND deleted_at IS NULL ${query.block_id ? "AND block_id = $3" : ""}
       ORDER BY created_at ASC LIMIT $${query.block_id ? 4 : 3} OFFSET $${query.block_id ? 5 : 4}`,
      query.block_id
        ? [workspaceId, pageId, query.block_id, query.page_size + 1, offset]
        : [workspaceId, pageId, query.page_size + 1, offset],
    );
    const hasMore = rows.rows.length > query.page_size;
    const page = rows.rows.slice(0, query.page_size);
    return {
      object: "list",
      results: page.map((row) => ({
        object: "comment",
        id: row.id,
        parent: row.parent_id
          ? { type: "comment_id", comment_id: row.parent_id }
          : { type: "page_id", page_id: row.page_id },
        discussion_id: row.parent_id ?? row.id,
        created_time: row.created_at,
        last_edited_time: row.created_at,
        created_by: { object: "user", id: row.author_id },
        rich_text: simpleRichText(row.content),
        resolved: row.resolved,
      })),
      next_cursor: hasMore ? encodeCursor(offset + query.page_size) : null,
      has_more: hasMore,
      type: "comment",
    };
  });

  app.post("/v1/comments", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const raw = parseRequestBody(request);
    return runIdempotent(db, request, reply, workspaceId, async () => {
      requireCapability(auth, "insert_comments");
      const input = z
        .object({
          parent: z.union([z.object({ page_id: z.string() }), z.object({ discussion_id: z.string() })]),
          rich_text: z.array(z.unknown()).min(1),
          text: z.string().optional(),
        })
        .parse(raw);
      let pageId: string;
      let parentId: string | null = null;
      let parentBlockId: string | null = null;
      if ("page_id" in input.parent) {
        pageId = input.parent.page_id;
      } else {
        const parent = await db.query<{ page_id: string; block_id: string | null }>(
          "SELECT page_id, block_id FROM comments WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
          [input.parent.discussion_id, workspaceId],
        );
        if (!parent.rows[0]) throw errors.notFound("Discussion not found");
        pageId = parent.rows[0].page_id;
        parentId = input.parent.discussion_id;
        parentBlockId = parent.rows[0].block_id;
      }
      await requirePageAccess(db, { workspaceId, auth, pageId, action: "comment" });
      if (parentBlockId === null) {
        const pageLayout = await db.query<{ layout: Record<string, unknown> | null }>(
          "SELECT layout FROM pages WHERE id = $1 AND workspace_id = $2",
          [pageId, workspaceId],
        );
        if (pageLayout.rows[0]?.layout?.pageDiscussions === false) {
          throw errors.forbidden("Page discussions are turned off for this page.");
        }
      }
      const textValue = input.text ?? extractTextFromRichText(input.rich_text);
      if (!textValue.trim()) throw errors.validation("Empty comment");
      const id = newId("cmt");
      await db.query(
        "INSERT INTO comments (id, workspace_id, page_id, parent_id, author_id, content) VALUES ($1, $2, $3, $4, $5, $6)",
        [id, workspaceId, pageId, parentId, auth.userId, textValue.slice(0, 10_000)],
      );
      await publishEvent(db, {
        workspaceId,
        type: "comment.created",
        aggregateType: "comment",
        aggregateId: id,
        payload: { id, pageId },
      });
      reply.code(200);
      return {
        statusCode: 200,
        body: {
          object: "comment",
          id,
          parent: parentId ? { type: "comment_id", comment_id: parentId } : { type: "page_id", page_id: pageId },
          discussion_id: parentId ?? id,
          rich_text: simpleRichText(textValue),
          created_by: { object: "user", id: auth.userId },
        },
      };
    });
  });

  // -------------------------------------------------------------------------
  // Files API (FUN-117)
  // -------------------------------------------------------------------------
  app.post("/v1/files", async (request, reply) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    const raw = parseRequestBody(request);
    requireCapability(auth, "insert_content");
    const input = z
      .object({
        filename: z.string().trim().min(1).max(200),
        content_type: z.string().max(120).default("application/octet-stream"),
        size_bytes: z.number().int().min(0).optional(),
        sha256: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
      })
      .parse(raw);
    const fileId = newId("fil");
    const plannedSize = input.size_bytes ?? 0;
    if (plannedSize > 20 * 1024 * 1024)
      throw errors.validation("Uploads over 20 MiB must use the multipart flow at /api/workspaces/:wid/uploads");
    await db.query(
      "INSERT INTO files (id, workspace_id, uploader_id, name, mime_type, size_bytes, sha256, storage_key, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')",
      [
        fileId,
        workspaceId,
        auth.userId,
        input.filename.replace(/[\\/]/g, "_"),
        input.content_type,
        plannedSize,
        input.sha256 ?? "0".repeat(64),
        "pending",
      ],
    );
    const expiresAt = Date.now() + 3_600_000;
    const signature = signFileAccess(config.signingSecret, `upload:${fileId}`, expiresAt);
    const host = typeof request.headers.host === "string" ? request.headers.host : `localhost:${config.port}`;
    const uploadUrl = `${request.protocol}://${host}/api/files/${fileId}/upload?expires=${expiresAt}&signature=${signature}`;
    reply.code(200);
    return {
      object: "file_upload",
      id: fileId,
      status: "pending",
      filename: input.filename,
      content_type: input.content_type,
      content_length: plannedSize,
      upload_url: uploadUrl,
      expires_at: new Date(expiresAt).toISOString(),
      url: `/v1/files/${fileId}`,
    };
  });

  app.get("/v1/files/:fileId", async (request) => {
    const { auth, workspaceId } = await requireApiWorkspace(request);
    requireCapability(auth, "read_content");
    const { fileId } = z.object({ fileId: z.string() }).parse(request.params);
    const row = await db.query<{
      id: string;
      name: string;
      mime_type: string;
      size_bytes: string;
      status: string;
      created_at: string;
    }>(
      "SELECT id, name, mime_type, size_bytes, status, created_at FROM files WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
      [fileId, workspaceId],
    );
    const file = row.rows[0];
    if (!file) throw errors.notFound("File not found");
    const expiresAt = Date.now() + UPLOAD_LIMITS.signedUrlTtlMs;
    const host = typeof request.headers.host === "string" ? request.headers.host : `localhost:${config.port}`;
    return {
      object: "file_upload",
      id: file.id,
      status: file.status === "uploaded" ? "uploaded" : file.status === "pending" ? "pending" : "failed",
      filename: file.name,
      content_type: file.mime_type,
      content_length: Number(file.size_bytes),
      created_time: file.created_at,
      download_url:
        file.status === "uploaded"
          ? `${request.protocol}://${host}/api/files/${file.id}/content?expires=${expiresAt}&signature=${signFileAccess(config.signingSecret, file.id, expiresAt)}`
          : null,
      // Avoid unused variable warning for workspaceId in some configurations.
      ...(auth ? {} : {}),
      ...(workspaceId ? {} : {}),
    };
  });

  // -------------------------------------------------------------------------
  // OAuth 2.1 / PKCE (FUN-114, FUN-152)
  // -------------------------------------------------------------------------
  app.get("/.well-known/oauth-authorization-server", async (request) => {
    const origin = oauthOrigin(request);
    return {
      issuer: origin,
      authorization_endpoint: `${origin}/v1/oauth/authorize`,
      token_endpoint: `${origin}/v1/oauth/token`,
      registration_endpoint: `${origin}/v1/oauth/register`,
      revocation_endpoint: `${origin}/v1/oauth/revoke`,
      introspection_endpoint: `${origin}/v1/oauth/introspect`,
      scopes_supported: [...VALID_CAP],
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
      code_challenge_methods_supported: ["S256"],
      service_documentation: `${origin}/app/developers?tab=mcp`,
    };
  });

  const protectedResourceMetadata = async (request: FastifyRequest) => {
    const origin = oauthOrigin(request);
    return {
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: [...VALID_CAP],
      resource_name: "Lume Workspace MCP",
    };
  };
  app.get("/.well-known/oauth-protected-resource", protectedResourceMetadata);
  app.get("/.well-known/oauth-protected-resource/mcp", protectedResourceMetadata);

  app.post("/v1/oauth/register", async (request, reply) => {
    const body = parseRequestBody(request);
    const input = z
      .object({
        client_name: z.string().trim().min(1).max(100).default("MCP client"),
        redirect_uris: z.array(z.string().url().max(2000)).min(1).max(10),
        grant_types: z.array(z.string().max(60)).optional(),
        response_types: z.array(z.string().max(60)).optional(),
        token_endpoint_auth_method: z.enum(["none", "client_secret_post", "client_secret_basic"]).default("none"),
        scope: z.string().max(500).optional(),
      })
      .parse(body);
    for (const uri of input.redirect_uris) {
      if (!isAllowedOAuthRedirect(uri)) {
        throw errors.validation("redirect_uris must use https, loopback http or a custom scheme");
      }
    }
    const grantTypes = input.grant_types ?? ["authorization_code", "refresh_token"];
    if (!grantTypes.includes("authorization_code")) {
      throw errors.validation("grant_types must include authorization_code");
    }
    const responseTypes = input.response_types ?? ["code"];
    if (!responseTypes.includes("code")) throw errors.validation("response_types must include code");
    const requestedScopes = (input.scope ?? "").split(/\s+/).filter(Boolean);
    const scopes =
      requestedScopes.length > 0
        ? [...new Set(requestedScopes)]
        : ["read_content", "insert_content", "update_content", "read_comments", "insert_comments"];
    for (const scope of scopes) {
      if (!(VALID_CAP as readonly string[]).includes(scope)) throw errors.validation(`Invalid scope: ${scope}`);
    }
    const method = input.token_endpoint_auth_method;
    const clientId = newId("client");
    const clientSecret = method === "none" ? null : newToken("lume_cs", 24);
    const id = newId("oac");
    await db.query(
      "INSERT INTO oauth_clients (id, name, client_id, client_secret_hash, redirect_uris, scopes, token_endpoint_auth_method) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)",
      [
        id,
        input.client_name,
        clientId,
        clientSecret ? sha256(clientSecret) : "",
        JSON.stringify(input.redirect_uris),
        JSON.stringify(scopes),
        method,
      ],
    );
    reply.code(201);
    return {
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
      client_name: input.client_name,
      redirect_uris: input.redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: method,
      scope: scopes.join(" "),
      client_id_issued_at: Math.floor(Date.now() / 1000),
    };
  });

  app.get("/api/oauth/clients", async (request) => {
    const auth = requireAuth(request);
    const rows = await db.query<{
      id: string;
      name: string;
      client_id: string;
      redirect_uris: string[];
      scopes: string[];
      token_endpoint_auth_method: string;
      created_at: string;
      revoked_at: string | null;
    }>(
      "SELECT id, name, client_id, redirect_uris, scopes, token_endpoint_auth_method, created_at, revoked_at FROM oauth_clients WHERE created_by = $1 ORDER BY created_at DESC",
      [auth.userId],
    );
    return {
      clients: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        clientId: row.client_id,
        redirectUris: row.redirect_uris,
        scopes: row.scopes,
        tokenEndpointAuthMethod: row.token_endpoint_auth_method,
        createdAt: row.created_at,
        revokedAt: row.revoked_at,
      })),
    };
  });

  app.post("/api/oauth/clients", async (request, reply) => {
    const auth = requireAuth(request);
    if (auth.kind !== "session") throw errors.forbidden("Developer portal requires a user session");
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        redirectUris: z.array(z.string().url().max(2000)).min(1).max(10),
        scopes: z.array(z.enum(VALID_CAP as unknown as [string, ...string[]])).min(1),
        tokenEndpointAuthMethod: z.enum(["client_secret_post", "client_secret_basic", "none"]).optional(),
      })
      .parse(request.body);
    const id = newId("oac");
    const clientId = newId("client");
    const method = input.tokenEndpointAuthMethod ?? "client_secret_post";
    const clientSecret = method === "none" ? null : newToken("lume_cs", 24);
    await db.query(
      "INSERT INTO oauth_clients (id, name, client_id, client_secret_hash, redirect_uris, scopes, created_by, token_endpoint_auth_method) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)",
      [
        id,
        input.name,
        clientId,
        clientSecret ? sha256(clientSecret) : "",
        JSON.stringify(input.redirectUris),
        JSON.stringify(input.scopes),
        auth.userId,
        method,
      ],
    );
    reply.code(201);
    return {
      client: {
        id,
        name: input.name,
        clientId,
        ...(clientSecret ? { clientSecret } : {}),
        redirectUris: input.redirectUris,
        scopes: input.scopes,
        tokenEndpointAuthMethod: method,
      },
      warning: "Save the clientSecret; it will not be shown again.",
    };
  });

  app.delete("/api/oauth/clients/:clientId", async (request) => {
    const auth = requireAuth(request);
    const { clientId } = z.object({ clientId: z.string() }).parse(request.params);
    const result = await db.query(
      "UPDATE oauth_clients SET revoked_at = now() WHERE id = $1 AND created_by = $2 AND revoked_at IS NULL RETURNING client_id",
      [clientId, auth.userId],
    );
    if (!result.rows[0]) throw errors.notFound("OAuth client not found");
    await db.query("UPDATE oauth_tokens SET revoked_at = now() WHERE client_id = $1 AND revoked_at IS NULL", [
      result.rows[0].client_id,
    ]);
    return { ok: true };
  });

  app.get("/v1/oauth/authorize", async (request, reply) => {
    const auth = requireAuth(request);
    const query = z
      .object({
        client_id: z.string(),
        redirect_uri: z.string().url(),
        response_type: z.literal("code"),
        code_challenge: z.string().min(43).max(128),
        code_challenge_method: z.literal("S256"),
        scope: z.string().default("read_content"),
        state: z.string().max(500).optional(),
        workspace_id: z.string().optional(),
      })
      .parse(request.query);
    const client = await db.query<{
      client_id: string;
      redirect_uris: string[];
      scopes: string[];
      revoked_at: string | null;
    }>("SELECT client_id, redirect_uris, scopes, revoked_at FROM oauth_clients WHERE client_id = $1", [
      query.client_id,
    ]);
    const row = client.rows[0];
    if (!row || row.revoked_at) throw errors.validation("Invalid client_id");
    if (!row.redirect_uris.includes(query.redirect_uri))
      throw errors.validation("redirect_uri not registered for the client");
    const scopes = query.scope.split(/\s+/).filter(Boolean);
    for (const scope of scopes) {
      if (!(VALID_CAP as readonly string[]).includes(scope) || !row.scopes.includes(scope))
        throw errors.validation(`Scope not allowed: ${scope}`);
    }
    let workspaceId = query.workspace_id;
    if (!workspaceId) {
      const memberships = await db.query<{ workspace_id: string }>(
        "SELECT workspace_id FROM workspace_members WHERE user_id = $1 AND status = 'active' ORDER BY created_at LIMIT 1",
        [auth.userId],
      );
      workspaceId = memberships.rows[0]?.workspace_id;
    }
    if (!workspaceId) throw errors.validation("workspace_id is required");
    const membership = await getMembership(db, workspaceId, auth.userId);
    if (!membership) throw errors.forbidden("User does not belong to the requested workspace");
    const code = newToken("lume_code", 32);
    await db.query(
      "INSERT INTO oauth_codes (code, client_id, user_id, workspace_id, redirect_uri, scopes, code_challenge, expires_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, now() + interval '5 minutes')",
      [
        sha256(code),
        query.client_id,
        auth.userId,
        workspaceId,
        query.redirect_uri,
        JSON.stringify(scopes),
        query.code_challenge,
      ],
    );
    await recordAudit(db, {
      workspaceId,
      actorId: auth.userId,
      action: "oauth.authorization_granted",
      resourceType: "oauth_client",
      resourceId: query.client_id,
      metadata: { scopes },
    });
    const redirect = new URL(query.redirect_uri);
    redirect.searchParams.set("code", code);
    if (query.state) redirect.searchParams.set("state", query.state);
    return reply.redirect(redirect.toString());
  });

  app.post("/v1/oauth/token", async (request, reply) => {
    const body = parseRequestBody(request);
    const input = z
      .object({
        grant_type: z.enum(["authorization_code", "refresh_token"]),
        client_id: z.string().optional(),
        client_secret: z.string().optional(),
        code: z.string().optional(),
        code_verifier: z.string().optional(),
        redirect_uri: z.string().optional(),
        refresh_token: z.string().optional(),
      })
      .parse(body);
    const { clientId, clientSecret } = oauthClientCredentials(request, body);
    if (!clientId) throw errors.validation("client_id is required");
    const client = await db.query<{
      client_id: string;
      client_secret_hash: string;
      token_endpoint_auth_method: string;
      revoked_at: string | null;
    }>(
      "SELECT client_id, client_secret_hash, token_endpoint_auth_method, revoked_at FROM oauth_clients WHERE client_id = $1",
      [clientId],
    );
    const clientRow = client.rows[0];
    const authMethod = clientRow?.token_endpoint_auth_method ?? "client_secret_post";
    if (
      !clientRow ||
      clientRow.revoked_at ||
      (authMethod !== "none" && (!clientSecret || clientRow.client_secret_hash !== sha256(clientSecret)))
    ) {
      reply.header("www-authenticate", 'Basic realm="lume"');
      throw new AppError(401, "unauthorized", "Invalid client credentials");
    }
    const workspaceId = async (userId: string): Promise<string | null> =>
      (
        await db.query<{ workspace_id: string }>(
          "SELECT workspace_id FROM workspace_members WHERE user_id = $1 AND status = 'active' LIMIT 1",
          [userId],
        )
      ).rows[0]?.workspace_id ?? null;
    if (input.grant_type === "authorization_code") {
      if (!input.code || !input.code_verifier) throw errors.validation("code and code_verifier are required");
      const codeHash = sha256(input.code);
      const codeRow = await db.query<{
        code: string;
        client_id: string;
        user_id: string;
        workspace_id: string | null;
        redirect_uri: string;
        scopes: string[];
        code_challenge: string | null;
        expires_at: string;
        used_at: string | null;
      }>("SELECT * FROM oauth_codes WHERE code = $1", [codeHash]);
      const code = codeRow.rows[0];
      if (!code || code.client_id !== clientId || code.used_at || new Date(code.expires_at).getTime() < Date.now())
        throw errors.validation("Invalid or expired authorization code");
      if (input.redirect_uri && input.redirect_uri !== code.redirect_uri)
        throw errors.validation("Divergent redirect_uri");
      const verifierHash = createHash("sha256").update(input.code_verifier).digest("base64url");
      if (!code.code_challenge || verifierHash !== code.code_challenge)
        throw errors.validation("Invalid PKCE code_verifier");
      await db.query("UPDATE oauth_codes SET used_at = now() WHERE code = $1", [codeHash]);
      const accessToken = newToken("lume_oauth", 32);
      const refreshToken = newToken("lume_refresh", 32);
      await db.query(
        "INSERT INTO oauth_tokens (id, client_id, user_id, workspace_id, access_token_hash, refresh_token_hash, scopes, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, now() + interval '1 hour')",
        [
          newId("otk"),
          clientId,
          code.user_id,
          code.workspace_id ?? (await workspaceId(code.user_id)),
          sha256(accessToken),
          sha256(refreshToken),
          JSON.stringify(code.scopes),
        ],
      );
      reply.header("cache-control", "no-store");
      return {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: 3600,
        refresh_token: refreshToken,
        scope: code.scopes.join(" "),
      };
    }
    if (!input.refresh_token) throw errors.validation("refresh_token is required");
    const tokenRow = await db.query<{
      id: string;
      client_id: string;
      user_id: string;
      workspace_id: string | null;
      scopes: string[];
      revoked_at: string | null;
    }>(
      "SELECT id, client_id, user_id, workspace_id, scopes, revoked_at FROM oauth_tokens WHERE refresh_token_hash = $1",
      [sha256(input.refresh_token)],
    );
    const existing = tokenRow.rows[0];
    if (!existing || existing.client_id !== clientId || existing.revoked_at)
      throw errors.validation("Invalid refresh_token");
    const accessToken = newToken("lume_oauth", 32);
    const refreshToken = newToken("lume_refresh", 32);
    await db.transaction(async (tx) => {
      await tx.query("UPDATE oauth_tokens SET revoked_at = now() WHERE id = $1", [existing.id]);
      await tx.query(
        "INSERT INTO oauth_tokens (id, client_id, user_id, workspace_id, access_token_hash, refresh_token_hash, scopes, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, now() + interval '1 hour')",
        [
          newId("otk"),
          existing.client_id,
          existing.user_id,
          existing.workspace_id,
          sha256(accessToken),
          sha256(refreshToken),
          JSON.stringify(existing.scopes),
        ],
      );
    });
    reply.header("cache-control", "no-store");
    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: refreshToken,
      scope: existing.scopes.join(" "),
    };
  });

  app.post("/v1/oauth/introspect", async (request) => {
    const body = parseRequestBody(request);
    const input = z.object({ token: z.string() }).parse(body);
    const { clientId, clientSecret } = oauthClientCredentials(request, body);
    if (!clientId) throw errors.validation("client_id is required");
    const client = await db.query<{ client_secret_hash: string; token_endpoint_auth_method: string }>(
      "SELECT client_secret_hash, token_endpoint_auth_method FROM oauth_clients WHERE client_id = $1 AND revoked_at IS NULL",
      [clientId],
    );
    const clientRow = client.rows[0];
    if (
      !clientRow ||
      (clientRow.token_endpoint_auth_method !== "none" &&
        (!clientSecret || clientRow.client_secret_hash !== sha256(clientSecret)))
    )
      throw errors.unauthorized("Invalid client credentials");
    const row = await db.query<{
      user_id: string;
      workspace_id: string | null;
      scopes: string[];
      expires_at: string;
      revoked_at: string | null;
    }>("SELECT user_id, workspace_id, scopes, expires_at, revoked_at FROM oauth_tokens WHERE access_token_hash = $1", [
      sha256(input.token),
    ]);
    const token = row.rows[0];
    if (!token || token.revoked_at || new Date(token.expires_at).getTime() < Date.now()) return { active: false };
    return {
      active: true,
      scope: token.scopes.join(" "),
      client_id: clientId,
      sub: token.user_id,
      workspace_id: token.workspace_id,
      exp: Math.floor(new Date(token.expires_at).getTime() / 1000),
    };
  });

  app.post("/v1/oauth/revoke", async (request) => {
    const body = parseRequestBody(request);
    const input = z.object({ token: z.string() }).parse(body);
    const { clientId, clientSecret } = oauthClientCredentials(request, body);
    if (!clientId) throw errors.validation("client_id is required");
    const client = await db.query<{ client_secret_hash: string; token_endpoint_auth_method: string }>(
      "SELECT client_secret_hash, token_endpoint_auth_method FROM oauth_clients WHERE client_id = $1 AND revoked_at IS NULL",
      [clientId],
    );
    const clientRow = client.rows[0];
    if (
      !clientRow ||
      (clientRow.token_endpoint_auth_method !== "none" &&
        (!clientSecret || clientRow.client_secret_hash !== sha256(clientSecret)))
    )
      throw errors.unauthorized("Invalid client credentials");
    await db.query(
      "UPDATE oauth_tokens SET revoked_at = now() WHERE client_id = $1 AND (access_token_hash = $2 OR refresh_token_hash = $2) AND revoked_at IS NULL",
      [clientId, sha256(input.token)],
    );
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Admin API (token-authenticated management endpoints) (FUN-120)
  // -------------------------------------------------------------------------
  async function requireAdminToken(request: FastifyRequest, workspaceId: string, write: boolean): Promise<TokenAuth> {
    const auth = requireApi(request);
    if (auth.workspaceId !== workspaceId) throw errors.notFound("Workspace not found");
    requireCapability(auth, write ? "update_content" : "read_content");
    const member = await getMembership(db, workspaceId, auth.userId);
    if (!member || !["owner", "admin"].includes(member.role))
      throw errors.forbidden("Admin API requires an owner or admin role");
    return auth;
  }

  app.get("/v1/admin/workspaces/:wid/analytics", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdminToken(request, wid, false);
    const counts = await db.query<{
      members: string;
      pages: string;
      records: string;
      storage_bytes: string;
      ai_messages: string;
    }>(
      `SELECT
        (SELECT count(*) FROM workspace_members WHERE workspace_id = $1 AND status = 'active')::text AS members,
        (SELECT count(*) FROM pages WHERE workspace_id = $1 AND deleted_at IS NULL AND in_trash = false)::text AS pages,
        (SELECT count(*) FROM records r JOIN data_sources ds ON ds.id = r.data_source_id WHERE ds.workspace_id = $1 AND r.deleted_at IS NULL)::text AS records,
        (SELECT COALESCE(sum(size_bytes),0) FROM files WHERE workspace_id = $1 AND deleted_at IS NULL)::text AS storage_bytes,
        (SELECT count(*) FROM ai_messages WHERE workspace_id = $1)::text AS ai_messages`,
      [wid],
    );
    const row = counts.rows[0]!;
    return {
      workspaceId: wid,
      generatedAt: new Date().toISOString(),
      members: Number(row.members),
      pages: Number(row.pages),
      records: Number(row.records),
      storageBytes: Number(row.storage_bytes),
      aiMessages: Number(row.ai_messages),
    };
  });

  app.get("/v1/admin/workspaces/:wid/members", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdminToken(request, wid, false);
    const rows = await db.query<{
      id: string;
      name: string;
      email: string;
      role: string;
      status: string;
    }>(
      "SELECT u.id, u.name, u.email, wm.role, wm.status FROM workspace_members wm JOIN users u ON u.id = wm.user_id WHERE wm.workspace_id = $1 ORDER BY u.name",
      [wid],
    );
    return {
      object: "list",
      results: rows.rows.map((row) => ({
        object: "user",
        id: row.id,
        name: row.name,
        email: row.email,
        role: row.role,
        status: row.status,
      })),
    };
  });

  app.get("/v1/admin/workspaces/:wid/legal-holds", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdminToken(request, wid, false);
    const rows = await db.query<{
      id: string;
      name: string;
      description: string;
      resource_type: string;
      resource_id: string | null;
      status: string;
      created_at: string;
    }>(
      "SELECT id, name, description, resource_type, resource_id, status, created_at FROM legal_holds WHERE workspace_id = $1 ORDER BY created_at DESC",
      [wid],
    );
    return {
      object: "list",
      results: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        resourceType: row.resource_type,
        resourceId: row.resource_id,
        status: row.status,
        createdAt: row.created_at,
      })),
    };
  });

  app.post("/v1/admin/workspaces/:wid/legal-holds", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = await requireAdminToken(request, wid, true);
    const input = z
      .object({
        name: z.string().trim().min(1).max(150),
        description: z.string().max(2000).default(""),
        resourceType: z.enum(["workspace", "page", "user"]).default("workspace"),
        resourceId: z.string().nullable().optional(),
      })
      .parse(parseRequestBody(request));
    if (input.resourceType !== "workspace" && !input.resourceId) throw errors.validation("resourceId is required");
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
    });
    reply.code(201);
    return { id, ...input, status: "active" };
  });

  app.post("/v1/admin/workspaces/:wid/legal-holds/:holdId/release", async (request) => {
    const { wid, holdId } = z.object({ wid: z.string(), holdId: z.string() }).parse(request.params);
    const auth = await requireAdminToken(request, wid, true);
    await db.query(
      "UPDATE legal_holds SET status = 'released', released_by = $3, released_at = now() WHERE id = $1 AND workspace_id = $2 AND status = 'active'",
      [holdId, wid, auth.userId],
    );
    return { ok: true };
  });

  app.get("/v1/admin/workspaces/:wid/audit", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdminToken(request, wid, false);
    const rows = await db.query<{
      id: string;
      action: string;
      actor_id: string | null;
      resource_type: string;
      resource_id: string;
      created_at: string;
    }>(
      "SELECT id, action, actor_id, resource_type, resource_id, created_at FROM audit_logs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 100",
      [wid],
    );
    return { object: "list", results: rows.rows };
  });

  app.get("/v1/admin/workspaces/:wid/groups", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdminToken(request, wid, false);
    const rows = await db.query<{ id: string; name: string; description: string }>(
      "SELECT id, name, description FROM groups WHERE workspace_id = $1 ORDER BY name",
      [wid],
    );
    return { object: "list", results: rows.rows };
  });

  app.post("/v1/admin/workspaces/:wid/groups", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireAdminToken(request, wid, true);
    const input = z
      .object({
        name: z.string().trim().min(1).max(80),
        description: z.string().max(300).default(""),
        memberIds: z.array(z.string()).default([]),
      })
      .parse(parseRequestBody(request));
    const id = newId("grp");
    await db.query("INSERT INTO groups (id, workspace_id, name, description) VALUES ($1, $2, $3, $4)", [
      id,
      wid,
      input.name,
      input.description,
    ]);
    for (const memberId of input.memberIds) {
      const member = await db.query(
        "SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'",
        [wid, memberId],
      );
      if (member.rows[0])
        await db.query("INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
          id,
          memberId,
        ]);
    }
    reply.code(201);
    return { id, name: input.name, description: input.description, memberIds: input.memberIds };
  });

  app.delete("/v1/admin/workspaces/:wid/sessions/:sessionId", async (request) => {
    const { wid, sessionId } = z.object({ wid: z.string(), sessionId: z.string() }).parse(request.params);
    await requireAdminToken(request, wid, true);
    const result = await db.query(
      "UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id IN (SELECT user_id FROM workspace_members WHERE workspace_id = $2) AND revoked_at IS NULL RETURNING id",
      [sessionId, wid],
    );
    if (!result.rows[0]) throw errors.notFound("Session not found");
    return { ok: true };
  });

  // Unused import guards removed by keeping implementation explicit.
  void slugify;
  void buildDataSourcesMap;
  void buildBlockTree;
  void duplicatePageTree;
  void nextPositionInSet;
}

const VALID_CAP = [
  "read_content",
  "insert_content",
  "update_content",
  "read_comments",
  "insert_comments",
  "read_user_info_with_email",
  "read_user_info_without_email",
  "view_agents",
  "edit_agents",
] as const;
