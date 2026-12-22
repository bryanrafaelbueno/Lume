/** Block model, rich text, fractional ordering and block validation (FUN-010..FUN-033). */

import { isValidDateMentionValue } from "./mentions";

export const BLOCK_TYPES = [
  "paragraph",
  "heading_1",
  "heading_2",
  "heading_3",
  "heading_4",
  "bulleted_list_item",
  "numbered_list_item",
  "to_do",
  "toggle",
  "callout",
  "quote",
  "divider",
  "code",
  "equation",
  "column_list",
  "column",
  "tab",
  "synced_block",
  "table",
  "table_row",
  "image",
  "video",
  "audio",
  "file",
  "pdf",
  "embed",
  "bookmark",
  "link_preview",
  "child_page",
  "child_database",
  "table_of_contents",
  "breadcrumb",
  "button",
] as const;

export type BlockType = (typeof BLOCK_TYPES)[number];

export const RICH_TEXT_COLORS = [
  "default",
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;

export type RichTextColor = (typeof RICH_TEXT_COLORS)[number];

export const CALLOUT_ICONS = [
  "lightbulb",
  "info",
  "star",
  "heart",
  "zap",
  "wrench",
  "rocket",
  "bookmark",
  "help",
  "check",
  "alert-triangle",
  "bell",
  "shield",
  "sparkles",
] as const;

export type CalloutIcon = (typeof CALLOUT_ICONS)[number];

export interface RichTextAnnotations {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  code?: boolean;
  color?: string;
  backgroundColor?: string;
}

export interface RichTextSpan {
  text: string;
  annotations?: RichTextAnnotations;
  link?: { url: string } | null;
  mention?: { type: "user" | "page" | "date"; id?: string; date?: string };
}

export interface BlockRecord {
  id: string;
  type: BlockType;
  content: Record<string, unknown>;
  richText?: RichTextSpan[];
  children?: BlockRecord[];
  position?: string;
  parentId?: string | null;
  archived?: boolean;
}

export interface SlashCommand {
  id: string;
  label: string;
  keywords: string[];
  blockType: BlockType;
  description: string;
  group: "basic" | "media" | "database" | "advanced";
  viewType?: "table" | "board" | "gallery" | "list" | "calendar" | "timeline" | "chart" | "map" | "dashboard" | "form";
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    id: "text",
    label: "Text",
    keywords: ["text", "paragraph", "p"],
    blockType: "paragraph",
    description: "Simple paragraph",
    group: "basic",
  },
  {
    id: "h1",
    label: "Heading 1",
    keywords: ["h1", "heading"],
    blockType: "heading_1",
    description: "Large heading",
    group: "basic",
  },
  {
    id: "h2",
    label: "Heading 2",
    keywords: ["h2", "heading"],
    blockType: "heading_2",
    description: "Medium heading",
    group: "basic",
  },
  {
    id: "h3",
    label: "Heading 3",
    keywords: ["h3", "heading"],
    blockType: "heading_3",
    description: "Small heading",
    group: "basic",
  },
  {
    id: "h4",
    label: "Heading 4",
    keywords: ["h4", "heading"],
    blockType: "heading_4",
    description: "Small heading",
    group: "basic",
  },
  {
    id: "bulleted",
    label: "Bulleted list",
    keywords: ["bullet", "ul", "list"],
    blockType: "bulleted_list_item",
    description: "List item",
    group: "basic",
  },
  {
    id: "numbered",
    label: "Numbered list",
    keywords: ["number", "ol", "numbered"],
    blockType: "numbered_list_item",
    description: "Numbered item",
    group: "basic",
  },
  {
    id: "todo",
    label: "To-do list",
    keywords: ["todo", "check", "task"],
    blockType: "to_do",
    description: "Task checkbox",
    group: "basic",
  },
  {
    id: "toggle",
    label: "Toggle",
    keywords: ["toggle", "expandable"],
    blockType: "toggle",
    description: "Expandable section",
    group: "basic",
  },
  {
    id: "callout",
    label: "Callout",
    keywords: ["callout", "highlight", "note"],
    blockType: "callout",
    description: "Callout block",
    group: "basic",
  },
  {
    id: "quote",
    label: "Quote",
    keywords: ["quote"],
    blockType: "quote",
    description: "Quote",
    group: "basic",
  },
  {
    id: "divider",
    label: "Divider",
    keywords: ["divider", "hr", "line"],
    blockType: "divider",
    description: "Divider line",
    group: "basic",
  },
  {
    id: "code",
    label: "Code",
    keywords: ["code", "pre"],
    blockType: "code",
    description: "Code block",
    group: "basic",
  },
  {
    id: "equation",
    label: "Equation",
    keywords: ["equation", "math", "latex"],
    blockType: "equation",
    description: "Mathematical formula",
    group: "basic",
  },
  {
    id: "columns",
    label: "Columns",
    keywords: ["column", "columns"],
    blockType: "column_list",
    description: "Column layout",
    group: "advanced",
  },
  {
    id: "tab",
    label: "Tabs",
    keywords: ["tab", "tabs"],
    blockType: "tab",
    description: "Tabbed content",
    group: "advanced",
  },
  {
    id: "table",
    label: "Simple table",
    keywords: ["table"],
    blockType: "table",
    description: "Simple table",
    group: "advanced",
  },
  {
    id: "synced",
    label: "Synced block",
    keywords: ["synced"],
    blockType: "synced_block",
    description: "Shared content",
    group: "advanced",
  },
  {
    id: "image",
    label: "Image",
    keywords: ["image", "photo"],
    blockType: "image",
    description: "Image by URL or upload",
    group: "media",
  },
  {
    id: "video",
    label: "Video",
    keywords: ["video"],
    blockType: "video",
    description: "Embedded video",
    group: "media",
  },
  {
    id: "audio",
    label: "Audio",
    keywords: ["audio"],
    blockType: "audio",
    description: "Embedded audio",
    group: "media",
  },
  {
    id: "file",
    label: "File",
    keywords: ["file", "pdf"],
    blockType: "file",
    description: "File attachment",
    group: "media",
  },
  {
    id: "pdf",
    label: "PDF",
    keywords: ["pdf", "document"],
    blockType: "pdf",
    description: "PDF document",
    group: "media",
  },
  {
    id: "embed",
    label: "Embed",
    keywords: ["embed"],
    blockType: "embed",
    description: "External content",
    group: "media",
  },
  {
    id: "bookmark",
    label: "Bookmark",
    keywords: ["bookmark", "link"],
    blockType: "bookmark",
    description: "Link card",
    group: "media",
  },
  {
    id: "link_preview",
    label: "Link preview",
    keywords: ["link", "preview", "url"],
    blockType: "link_preview",
    description: "Rich link preview",
    group: "media",
  },
  {
    id: "child_page",
    label: "Subpage",
    keywords: ["page", "subpage"],
    blockType: "child_page",
    description: "Create subpage",
    group: "basic",
  },
  {
    id: "child_database",
    label: "Database",
    keywords: ["database", "db"],
    blockType: "child_database",
    description: "Create inline database",
    group: "database",
    viewType: "table",
  },
  {
    id: "db_table",
    label: "Table view",
    keywords: ["database", "db", "table", "grid"],
    blockType: "child_database",
    description: "Database with a table view",
    group: "database",
    viewType: "table",
  },
  {
    id: "db_board",
    label: "Board view",
    keywords: ["database", "db", "board", "kanban"],
    blockType: "child_database",
    description: "Database with a board view",
    group: "database",
    viewType: "board",
  },
  {
    id: "db_gallery",
    label: "Gallery view",
    keywords: ["database", "db", "gallery", "cards"],
    blockType: "child_database",
    description: "Database with a gallery view",
    group: "database",
    viewType: "gallery",
  },
  {
    id: "db_list",
    label: "List view",
    keywords: ["database", "db", "list"],
    blockType: "child_database",
    description: "Database with a list view",
    group: "database",
    viewType: "list",
  },
  {
    id: "db_calendar",
    label: "Calendar view",
    keywords: ["database", "db", "calendar", "date"],
    blockType: "child_database",
    description: "Database with a calendar view",
    group: "database",
    viewType: "calendar",
  },
  {
    id: "db_timeline",
    label: "Timeline view",
    keywords: ["database", "db", "timeline", "gantt"],
    blockType: "child_database",
    description: "Database with a timeline view",
    group: "database",
    viewType: "timeline",
  },
  {
    id: "db_chart",
    label: "Chart view",
    keywords: ["database", "db", "chart", "graph"],
    blockType: "child_database",
    description: "Database with a chart view",
    group: "database",
    viewType: "chart",
  },
  {
    id: "db_map",
    label: "Map view",
    keywords: ["database", "db", "map", "location"],
    blockType: "child_database",
    description: "Database with a map view",
    group: "database",
    viewType: "map",
  },
  {
    id: "db_dashboard",
    label: "Dashboard view",
    keywords: ["database", "db", "dashboard", "widgets"],
    blockType: "child_database",
    description: "Database with a dashboard view",
    group: "database",
    viewType: "dashboard",
  },
  {
    id: "db_form",
    label: "Form view",
    keywords: ["database", "db", "form"],
    blockType: "child_database",
    description: "Database with a form view",
    group: "database",
    viewType: "form",
  },
  {
    id: "toc",
    label: "Table of contents",
    keywords: ["toc", "contents", "index"],
    blockType: "table_of_contents",
    description: "Table of contents",
    group: "basic",
  },
  {
    id: "breadcrumb",
    label: "Breadcrumb",
    keywords: ["breadcrumb"],
    blockType: "breadcrumb",
    description: "Breadcrumb trail",
    group: "basic",
  },
  {
    id: "button",
    label: "Button",
    keywords: ["button"],
    blockType: "button",
    description: "Button with actions",
    group: "database",
  },
];

export function searchSlashCommands(query: string): SlashCommand[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...SLASH_COMMANDS];
  return SLASH_COMMANDS.filter(
    (command) =>
      command.label.toLowerCase().includes(normalized) ||
      command.keywords.some((keyword) => keyword.includes(normalized)),
  );
}

export interface FractionalIndexOptions {
  digits?: string;
}

const DEFAULT_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * Generates a lexicographically sortable key strictly between `before` and `after`.
 * Implements the fractional indexing approach used for block positions (FUN-031).
 */
export function generateFractionalIndex(
  before: string | null | undefined,
  after: string | null | undefined,
  options: FractionalIndexOptions = {},
): string {
  const digits = options.digits ?? DEFAULT_DIGITS;
  const base = digits.length;
  if (before && after && before >= after) {
    throw new Error(`Invalid order: "${before}" must be less than "${after}"`);
  }
  if (!before && !after) return digits[Math.floor(base / 2)]!;
  if (!before) {
    // Generate a key smaller than `after`.
    const afterDigits = [...after!];
    const first = afterDigits[0]!;
    const firstIndex = digits.indexOf(first);
    if (firstIndex > 0) {
      return digits[Math.floor(firstIndex / 2)]!;
    }
    return digits[0]! + midpointBefore(afterDigits.slice(1).join(""), digits, base);
  }
  if (!after) {
    // Generate a key greater than `before`.
    const beforeDigits = [...before];
    const last = beforeDigits[beforeDigits.length - 1]!;
    const lastIndex = digits.indexOf(last);
    if (lastIndex < base - 1) {
      return before + digits[Math.floor((lastIndex + base) / 2)]!;
    }
    return before + digits[Math.floor(base / 2)]!;
  }

  const a = [...before];
  const b = [...after];
  let prefix = "";
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) {
    prefix += a[index];
    index += 1;
  }
  const aDigit = index < a.length ? a[index]! : null;
  const bDigit = index < b.length ? b[index]! : null;

  if (aDigit === null) {
    // `before` is a prefix of `after`, e.g. "a" and "ab".
    const bIndex = digits.indexOf(bDigit!);
    if (bIndex > 0) {
      return prefix + digits[Math.floor(bIndex / 2)]!;
    }
    // Need more precision than the trailing minimum digit can provide.
    return prefix + digits[0]! + generateFractionalIndex(null, b.slice(index).join("") || null, options).slice(0);
  }

  const aIndex = digits.indexOf(aDigit);
  const bIndex = bDigit === null ? base : digits.indexOf(bDigit);
  if (bIndex - aIndex > 1) {
    return prefix + digits[Math.floor((aIndex + bIndex) / 2)]!;
  }
  // Adjacent digits: descend into the left string's suffix.
  const suffix = a.slice(index + 1).join("");
  const tail = suffix === "" ? "" : suffix;
  return prefix + aDigit + midpointAfter(tail, digits, base);
}

function midpointBefore(value: string, digits: string, base: number): string {
  if (!value) return digits[0]!;
  const first = digits.indexOf(value[0]!);
  if (first > 0) return digits[Math.floor(first / 2)]!;
  return digits[0]! + midpointBefore(value.slice(1), digits, base);
}

function midpointAfter(value: string, digits: string, base: number): string {
  if (!value) return digits[Math.floor(base / 2)]!;
  const last = digits.indexOf(value[value.length - 1]!);
  if (last < base - 1) return value + digits[Math.floor((last + base) / 2)]!;
  return value + digits[Math.floor(base / 2)]!;
}

/** Rebalances a sorted list of positions into evenly spaced keys. */
export function rebalancePositions(count: number, options: FractionalIndexOptions = {}): string[] {
  const digits = options.digits ?? DEFAULT_DIGITS;
  const base = digits.length;
  if (count <= 0) return [];
  const width = Math.max(2, Math.ceil(Math.log(count * 2) / Math.log(base)) + 1);
  const positions: string[] = [];
  for (let index = 0; index < count; index += 1) {
    let value = Math.floor(((index + 1) * (base ** width - 1)) / (count + 1));
    let key = "";
    for (let digit = 0; digit < width; digit += 1) {
      key = digits[value % base]! + key;
      value = Math.floor(value / base);
    }
    positions.push(key);
  }
  return positions;
}

/** Validates a block payload against the block type's shape and safety rules (VFY-TC-013, VFY-TC-022). */
export function validateBlock(block: {
  type: string;
  content?: Record<string, unknown>;
  richText?: RichTextSpan[];
}): string[] {
  const errors: string[] = [];
  if (!BLOCK_TYPES.includes(block.type as BlockType)) {
    errors.push(`Unsupported block type: ${block.type}`);
    return errors;
  }
  const content = block.content ?? {};
  const mediaTypes = new Set(["image", "video", "audio", "file", "pdf", "embed", "bookmark", "link_preview"]);
  if (mediaTypes.has(block.type)) {
    const url = content.url;
    if (url !== undefined && url !== null && url !== "") {
      if (typeof url !== "string") {
        errors.push("URL must be a string");
      } else if (!isSafeUrl(url)) {
        errors.push("Unsafe URL: only http(s), mailto and local paths are allowed");
      }
    } else if (content.fileId !== undefined && content.fileId !== null && typeof content.fileId !== "string") {
      errors.push("fileId must be a string");
    }
  }
  if (
    block.type === "image" &&
    content.align !== undefined &&
    content.align !== null &&
    !["left", "center", "right"].includes(String(content.align))
  ) {
    errors.push("Invalid image alignment: use left, center or right");
  }
  if (block.type === "callout") {
    if (
      content.color !== undefined &&
      content.color !== null &&
      !(RICH_TEXT_COLORS as readonly unknown[]).includes(content.color)
    ) {
      errors.push("Invalid callout color: choose a supported background color");
    }
    if (
      content.icon !== undefined &&
      content.icon !== null &&
      !(CALLOUT_ICONS as readonly unknown[]).includes(content.icon)
    ) {
      errors.push("Invalid callout icon: choose a supported icon");
    }
  }
  if (block.type === "code" && typeof content.code === "string" && content.code.length > 200_000) {
    errors.push("Code block exceeds the 200,000 character limit");
  }
  if (
    content.direction !== undefined &&
    content.direction !== null &&
    !["ltr", "rtl"].includes(String(content.direction))
  ) {
    errors.push("Invalid text direction: use ltr or rtl");
  }
  if (block.type === "column_list") {
    // children must be column blocks; validated by the caller against children.
    if (content.children !== undefined && !Array.isArray(content.children)) {
      errors.push("column_list must contain a list of columns");
    }
  }
  if (block.type === "table") {
    const rows = content.rows;
    if (rows !== undefined && !Array.isArray(rows)) errors.push("table must contain rows");
    if (content.headerRow !== undefined && typeof content.headerRow !== "boolean") {
      errors.push("table headerRow must be a boolean");
    }
    if (content.headerColumn !== undefined && typeof content.headerColumn !== "boolean") {
      errors.push("table headerColumn must be a boolean");
    }
    if (
      content.columnWidths !== undefined &&
      (!Array.isArray(content.columnWidths) ||
        content.columnWidths.some(
          (width) => typeof width !== "number" || !Number.isFinite(width) || width < 80 || width > 640,
        ))
    ) {
      errors.push("table columnWidths must be an array of widths between 80 and 640");
    }
  }
  if (block.type === "synced_block") {
    if (content.originalBlockId !== undefined && typeof content.originalBlockId !== "string") {
      errors.push("Invalid originalBlockId");
    }
  }
  if (block.richText) {
    for (const span of block.richText) {
      if (typeof span.text !== "string") errors.push("Invalid rich text");
      else if (span.text.length > 2000) errors.push("Rich text exceeds 2000 characters per span");
      if (span.link && !isSafeUrl(span.link.url)) errors.push("Unsafe rich text link");
      if (span.mention !== undefined) {
        const mention = span.mention as { type?: unknown; id?: unknown; date?: unknown } | null;
        if (!mention || typeof mention !== "object" || !["user", "page", "date"].includes(String(mention.type))) {
          errors.push("Invalid rich text mention");
        } else if (mention.type === "page" && (typeof mention.id !== "string" || mention.id === "")) {
          errors.push("Page mention requires a page id");
        } else if (mention.type === "user" && (typeof mention.id !== "string" || mention.id === "")) {
          errors.push("User mention requires a user id");
        } else if (
          mention.type === "date" &&
          mention.date !== undefined &&
          (typeof mention.date !== "string" || !isValidDateMentionValue(mention.date))
        ) {
          errors.push("Invalid date mention");
        }
      }
    }
  }
  return errors;
}

export function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed === "") return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  if (trimmed.startsWith("#")) return true;
  try {
    const parsed = new URL(trimmed);
    return ["http:", "https:", "mailto:", "tel:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

export function plainText(spans: readonly RichTextSpan[] | undefined): string {
  if (!spans) return "";
  return spans.map((span) => span.text).join("");
}

export function textToRichText(text: string): RichTextSpan[] {
  return text === "" ? [] : [{ text }];
}

export function blockToPlainText(block: BlockRecord): string {
  if (block.richText && block.richText.length > 0) return plainText(block.richText);
  if (typeof block.content.text === "string") return block.content.text;
  if (block.type === "code" && typeof block.content.code === "string") return block.content.code;
  if (block.type === "equation" && typeof block.content.expression === "string") return block.content.expression;
  if (block.type === "callout" && typeof block.content.text === "string") return block.content.text;
  return "";
}

export function blockTypeLabel(type: BlockType): string {
  const command = SLASH_COMMANDS.find((item) => item.blockType === type);
  return command?.label ?? type;
}

/** Validates the children structure for container blocks (FUN-024, FUN-025, FUN-027). */
export function validateContainerChildren(parentType: BlockType, childrenTypes: readonly BlockType[]): string[] {
  const errors: string[] = [];
  if (parentType === "column_list") {
    showInvalid(childrenTypes, "column", errors);
  }
  if (parentType === "table") {
    showInvalid(childrenTypes, "table_row", errors);
  }
  if (parentType === "tab") {
    if (childrenTypes.length === 0) errors.push("tab requires content");
  }
  return errors;
}

function showInvalid(types: readonly BlockType[], expected: BlockType, errors: string[]): void {
  for (const type of types) {
    if (type !== expected) errors.push(`Container expects "${expected}" blocks, received "${type}"`);
  }
}
