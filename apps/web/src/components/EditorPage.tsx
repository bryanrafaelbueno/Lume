import {
  CALLOUT_ICONS,
  type DateMentionFormat,
  dateMentionInfo,
  isSafeUrl,
  markdownToBlocks,
  parseInlineMarkdown,
  parseVerificationValue,
  SLASH_COMMANDS,
  type SlashCommand,
  searchSlashCommands,
} from "@lume/core";
import {
  type CSSProperties,
  type Dispatch,
  Fragment,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";
import { ApiError, api } from "../api";
import { formatDate, useLocale } from "../i18n";
import { Link, navigate } from "../navigation";
import type { Block, DatabaseBundle, PageSummary, PropertyDef, RecordRow, RichTextSpan, ViewDef } from "../types";
import { type UploadProgressState, uploadWorkspaceFile } from "../upload";
import { composerShortcutHint, isComposerSendShortcut, useUserAppPreferences } from "../userPreferences";
import { AccessRequestCard } from "./AccessRequestCard";
import {
  CopyCodeButton,
  codeLanguageLabel,
  EquationDisplay,
  LinkBlock,
  MediaEmbedFrame,
  MediaFileCard,
  PdfPreview,
  resolveEmbedUrl,
} from "./BlockContent";
import { ConnectorCell, isConnectorPropertyType } from "./ConnectorCell";
import { CoverPicker } from "./CoverPicker";
import { copyTextToClipboard } from "./clipboard";
import { coverBackgroundStyleFor, coverPositionFromLayout } from "./coverDisplay";
import {
  BoardView,
  CalendarView,
  ChartView,
  DashboardView,
  FeedView,
  FormView,
  GalleryView,
  ListView,
  MapView,
  PropertyManager,
  type QueryResult,
  RecordPeek,
  TimelineView,
  ViewSettingsModal,
} from "./DatabasePage";
import { DateField } from "./DateField";
import { propertyIcon } from "./databaseIcons";
import {
  BreadcrumbBlock,
  collectTableOfContents,
  headingAnchorId,
  isHeadingBlock,
  TableOfContentsBlock,
} from "./documentNavigation";
import { FormulaProgressCell, formatFormulaValue, formulaDisplaySettings } from "./formulaDisplay";
import { Icon, type IconName, PageIcon, REACTION_EMOJIS, ReactionIcon } from "./Icon";
import { IconPicker } from "./IconPicker";
import {
  clampImageWidth,
  IMAGE_ALIGNMENT_OPTIONS,
  IMAGE_CROP_PRESETS,
  IMAGE_WIDTH_STEP,
  type ImageAlignment,
  imageAlignment,
  imageCropPreset,
  imageWidthPercent,
  MAX_IMAGE_WIDTH_PERCENT,
  MIN_IMAGE_WIDTH_PERCENT,
} from "./imageDisplay";
import { MarkdownView } from "./MarkdownView";
import { MultiSelectCell } from "./MultiSelectCell";
import { PageAiDrawer } from "./PageAiDrawer";
import { PersonHoverCard } from "./PersonHoverCard";
import { FilesPropertyCell, PlacePropertyCell, ValidatedLinkCell } from "./PropertyCells";
import { PublicBlocks } from "./PublicPages";
import { RelationCell } from "./RelationCell";
import {
  calloutColor,
  calloutIconName,
  highlightColorCss,
  isTextColor,
  richTextStyle,
  TEXT_COLORS,
  type TextColor,
} from "./richTextDisplay";
import { SelectMenu, type SelectMenuOption } from "./SelectMenu";
import {
  clampSimpleTableColumnWidth,
  SIMPLE_TABLE_DEFAULT_COLUMN_WIDTH,
  simpleTableColumnWidths,
  simpleTableRows,
} from "./SimpleTableView";
import { normalizeSelectOptions, optionColor, StatusPill, StatusPillSelect } from "./StatusPillSelect";
import { arrangeSubitemRows, type OrderedSubitemRow, readSubitemDisplayMode } from "./subitems";
import { useColumnLayout } from "./tableLayout";
import { UploadProgress } from "./UploadProgress";
import {
  Avatar,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  errorMessage,
  formatBytes,
  LoadingBlock,
  Modal,
  Spinner,
  useConfirm,
  usePrompt,
  useToast,
} from "./ui";
import { VerificationCell } from "./VerificationCell";
import { type WikiInfo, WikiView } from "./WikiView";

interface PageDetail {
  page: PageSummary & {
    accessLevel: string;
    breadcrumbs: Array<{ id: string; title: string; type: string }>;
    following: boolean;
    followMode?: "all" | "mentions" | null;
    isFavorite: boolean;
  };
  blocks: Block[];
  backlinksCount: number;
  capabilities: { canEdit: boolean; canComment: boolean; canShare: boolean; canRestore: boolean };
}

interface PageCommentItem {
  id: string;
  parentId: string | null;
  authorName: string;
  authorId: string | null;
  authorColor?: string;
  authorIcon?: string | null;
  content: string;
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
  reactions: Record<string, string[]>;
  blockId: string | null;
  attachments?: Array<{
    fileId: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    downloadUrl?: string;
  }>;
}

interface FlatBlock {
  block: Block;
  depth: number;
}

interface SuggestionPayload {
  action?: "update" | "create" | "delete" | "move" | string;
  type?: string;
  content?: Record<string, unknown>;
  richText?: RichTextSpan[];
  afterBlockId?: string | null;
  beforeBlockId?: string | null;
  parentId?: string | null;
}

interface PageSuggestion {
  id: string;
  pageId: string;
  blockId: string | null;
  authorId: string | null;
  authorName: string | null;
  original: SuggestionPayload;
  proposed: SuggestionPayload;
  status: string;
  createdAt: string;
}

const BLOCK_DRAG_MIME = "application/x-lume-block";
type BlockDropPosition = "before" | "after";

const SUGGESTED_BLOCK_TYPE_OPTIONS: SelectMenuOption[] = [
  { value: "paragraph", label: "Text", icon: "type" },
  { value: "heading_1", label: "Heading 1", icon: "heading-1" },
  { value: "heading_2", label: "Heading 2", icon: "heading-2" },
  { value: "heading_3", label: "Heading 3", icon: "heading-3" },
  { value: "to_do", label: "To-do list", icon: "todo-list" },
  { value: "bulleted_list_item", label: "Bulleted list", icon: "list" },
  { value: "numbered_list_item", label: "Numbered list", icon: "numbered-list" },
  { value: "quote", label: "Quote", icon: "quote" },
  { value: "callout", label: "Callout", icon: "lightbulb" },
  { value: "code", label: "Code", icon: "code" },
  { value: "divider", label: "Divider", icon: "minus" },
];

function isBlockDrag(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false;
  return Array.from(dataTransfer.types ?? []).includes(BLOCK_DRAG_MIME);
}

const PAGE_FONT_OPTIONS = [
  { value: "sans", label: "Default" },
  { value: "serif", label: "Serif" },
  { value: "mono", label: "Mono" },
] as const;

const CODE_LANGUAGE_OPTIONS: readonly SelectMenuOption[] = [
  { value: "plain text", label: "Plain text" },
  { value: "javascript", label: "JavaScript" },
  { value: "typescript", label: "TypeScript" },
  { value: "jsx", label: "JSX" },
  { value: "tsx", label: "TSX" },
  { value: "python", label: "Python" },
  { value: "json", label: "JSON" },
  { value: "bash", label: "Bash" },
  { value: "sql", label: "SQL" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
  { value: "markdown", label: "Markdown" },
  { value: "java", label: "Java" },
  { value: "c", label: "C" },
  { value: "cpp", label: "C++" },
  { value: "csharp", label: "C#" },
  { value: "go", label: "Go" },
  { value: "rust", label: "Rust" },
  { value: "ruby", label: "Ruby" },
  { value: "php", label: "PHP" },
  { value: "swift", label: "Swift" },
  { value: "kotlin", label: "Kotlin" },
  { value: "yaml", label: "YAML" },
  { value: "dockerfile", label: "Dockerfile" },
  { value: "graphql", label: "GraphQL" },
  { value: "xml", label: "XML" },
];

const TRANSLATION_LANGUAGES: readonly SelectMenuOption[] = [
  { value: "English", label: "English", icon: "globe" },
  { value: "Portuguese (Brazil)", label: "Portuguese (Brazil)", icon: "globe" },
  { value: "Spanish", label: "Spanish", icon: "globe" },
  { value: "French", label: "French", icon: "globe" },
  { value: "German", label: "German", icon: "globe" },
  { value: "Italian", label: "Italian", icon: "globe" },
  { value: "Japanese", label: "Japanese", icon: "globe" },
  { value: "Korean", label: "Korean", icon: "globe" },
  { value: "Chinese (Simplified)", label: "Chinese (Simplified)", icon: "globe" },
  { value: "Russian", label: "Russian", icon: "globe" },
  { value: "Arabic", label: "Arabic", icon: "globe" },
  { value: "Hindi", label: "Hindi", icon: "globe" },
];

const ACCESS_LEVEL_LABELS: Record<string, string> = {
  view: "Can view",
  comment: "Can comment",
  edit: "Can edit",
  full: "Full access",
};

const BLOCK_ICONS: Record<string, IconName> = {
  paragraph: "type",
  heading_1: "heading-1",
  heading_2: "heading-2",
  heading_3: "heading-3",
  heading_4: "heading-4",
  bulleted_list_item: "list",
  numbered_list_item: "numbered-list",
  to_do: "todo-list",
  toggle: "toggle-list",
  callout: "lightbulb",
  quote: "quote",
  divider: "minus",
  code: "code",
  equation: "sigma",
  column_list: "columns",
  column: "columns",
  tab: "tabs",
  synced_block: "synced",
  table: "table",
  image: "image",
  video: "video",
  audio: "audio",
  file: "paperclip",
  pdf: "file",
  embed: "embed",
  bookmark: "bookmark",
  link_preview: "link",
  child_page: "file-text",
  child_database: "database",
  table_of_contents: "toc",
  breadcrumb: "breadcrumb",
  button: "button",
};

const BLOCK_LABELS: Record<string, string> = {
  paragraph: "Text",
  heading_1: "Heading 1",
  heading_2: "Heading 2",
  heading_3: "Heading 3",
  heading_4: "Heading 4",
  bulleted_list_item: "Bulleted list",
  numbered_list_item: "Numbered list",
  to_do: "To-do list",
  toggle: "Toggle",
  callout: "Callout",
  quote: "Quote",
  divider: "Divider",
  code: "Code",
  equation: "Equation",
  column_list: "Columns",
  tab: "Tabs",
  synced_block: "Synced block",
  table: "Table",
  image: "Image",
  video: "Video",
  audio: "Audio",
  file: "File",
  pdf: "PDF",
  embed: "Embed",
  bookmark: "Bookmark",
  child_page: "Subpage",
  child_database: "Database",
  table_of_contents: "Table of contents",
  breadcrumb: "Breadcrumb",
  button: "Button",
};

export function iconNameForBlockType(type: string): IconName {
  return BLOCK_ICONS[type] ?? "type";
}

export function blockTypeLabel(type: string): string {
  return BLOCK_LABELS[type] ?? type.replace(/_/g, " ");
}

const TURN_INTO_TYPES = [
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
  "code",
] as const;

function flatten(blocks: Block[], depth = 0): FlatBlock[] {
  const result: FlatBlock[] = [];
  for (const block of blocks) {
    result.push({ block, depth });
    if (block.children && block.children.length > 0) result.push(...flatten(block.children, depth + 1));
  }
  return result;
}

function blockText(block: Block): string {
  return (block.richText ?? []).map((span) => span.text).join("");
}

function RichTextDisplay(props: { spans: RichTextSpan[] }) {
  const { dateFormat } = useUserAppPreferences();
  if (!props.spans || props.spans.length === 0) return null;
  return (
    <>
      {props.spans.map((span, index) => {
        const className = [
          span.annotations?.bold ? "rt-bold" : "",
          span.annotations?.italic ? "rt-italic" : "",
          span.annotations?.underline ? "rt-underline" : "",
          span.annotations?.strikethrough ? "rt-strike" : "",
          span.annotations?.code ? "rt-code" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const style = richTextStyle(span.annotations);
        const content =
          className || style ? (
            <span
              className={className || undefined}
              style={style}
              data-color={isTextColor(span.annotations?.color) ? span.annotations?.color : undefined}
              data-bg={isTextColor(span.annotations?.backgroundColor) ? span.annotations?.backgroundColor : undefined}
            >
              {span.text}
            </span>
          ) : (
            span.text
          );
        if (span.mention?.type === "page" && span.mention.id) {
          return (
            <Link key={index} to={`/app/page/${span.mention.id}`} className="inline-page-mention">
              {content}
            </Link>
          );
        }
        if (span.mention?.type === "date") {
          const info = dateMentionInfo(span.mention.date, new Date(), dateFormat);
          return (
            <span key={index} className="inline-date-mention" title={info.title}>
              {info.label}
            </span>
          );
        }
        if (span.mention?.type === "user") {
          return (
            <span key={index} className="inline-user-mention" title="Mentioned person">
              {span.text}
            </span>
          );
        }
        return span.link?.url ? (
          <a key={index} className="rt-link" href={span.link.url} target="_blank" rel="noopener noreferrer">
            {content}
          </a>
        ) : (
          <span key={index}>{content}</span>
        );
      })}
    </>
  );
}

const pageMentionMetaCache = new Map<string, { title: string; icon: string | null }>();

function internalPageIdFromUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed, window.location.origin);
    const match = /^\/app\/page\/([A-Za-z0-9_-]+)\/?$/.exec(parsed.pathname);
    if (match?.[1]) return match[1];
  } catch {
    // Fall through to raw path matching below.
  }
  const raw = /(?:^|\/)app\/page\/([A-Za-z0-9_-]+)(?:[?#].*)?$/.exec(trimmed);
  return raw?.[1] ?? null;
}

function PageMentionCard(props: { pageId: string }) {
  const [meta, setMeta] = useState<{ title: string; icon: string | null } | null>(
    () => pageMentionMetaCache.get(props.pageId) ?? null,
  );
  useEffect(() => {
    const cached = pageMentionMetaCache.get(props.pageId);
    if (cached) {
      setMeta(cached);
      return;
    }
    let cancelled = false;
    api
      .get<{ page: { title: string; icon?: string | null } }>(`/api/pages/${props.pageId}`)
      .then((detail) => {
        if (cancelled) return;
        const next = { title: detail.page.title?.trim() || "Untitled", icon: detail.page.icon ?? null };
        pageMentionMetaCache.set(props.pageId, next);
        setMeta(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [props.pageId]);
  return (
    <Link to={`/app/page/${props.pageId}`} className="block-bookmark page-mention-card">
      <PageIcon icon={meta?.icon ?? "file-text"} size={18} />
      <span className="page-mention-text">
        <strong>{meta?.title ?? "Page"}</strong>
        <span className="small">Page mention</span>
      </span>
    </Link>
  );
}

function makeOpId(): string {
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function richTextToEditableHtml(
  spans: RichTextSpan[] | undefined,
  fallbackText = "",
  dateFormat: DateMentionFormat = "relative",
): string {
  const list = spans && spans.length > 0 ? spans : fallbackText ? [{ text: fallbackText }] : [];
  return list
    .map((span) => {
      let html = escapeHtmlText(span.text).replace(/\n/g, "<br>");
      if (span.annotations?.code) html = `<code>${html}</code>`;
      if (span.annotations?.strikethrough) html = `<s>${html}</s>`;
      if (span.annotations?.underline) html = `<u>${html}</u>`;
      if (span.annotations?.italic) html = `<em>${html}</em>`;
      if (span.annotations?.bold) html = `<strong>${html}</strong>`;
      if (isTextColor(span.annotations?.backgroundColor) && span.annotations.backgroundColor !== "default") {
        const background = span.annotations.backgroundColor;
        html = `<span data-bg="${background}" style="background-color: var(--color-block-bg-${background}); border-radius: 3px">${html}</span>`;
      }
      if (isTextColor(span.annotations?.color) && span.annotations?.color !== "default") {
        const color = span.annotations.color;
        html = `<span data-color="${color}" style="color: var(--color-block-text-${color})">${html}</span>`;
      }
      if (span.mention?.type === "page" && span.mention.id) {
        const pageId = escapeHtmlText(span.mention.id);
        html = `<span class="inline-page-mention" data-mention-page-id="${pageId}" contenteditable="false">${html}</span>`;
      } else if (span.mention?.type === "date") {
        const info = dateMentionInfo(span.mention.date, new Date(), dateFormat);
        html = `<span class="inline-date-mention" data-mention-date="${escapeHtmlText(info.key)}" title="${escapeHtmlText(info.title)}" contenteditable="false">${escapeHtmlText(info.label)}</span>`;
      } else if (span.mention?.type === "user" && span.mention.id) {
        const userId = escapeHtmlText(span.mention.id);
        html = `<span class="inline-user-mention" data-mention-user-id="${userId}" contenteditable="false">${html}</span>`;
      } else if (span.link?.url && isSafeUrl(span.link.url)) {
        const url = escapeHtmlText(span.link.url);
        html = `<a href="${url}" data-url="${url}" target="_blank" rel="noopener noreferrer">${html}</a>`;
      }
      return html;
    })
    .join("");
}

function domToRichText(root: HTMLElement): RichTextSpan[] {
  const spans: RichTextSpan[] = [];
  const push = (
    text: string,
    annotations: NonNullable<RichTextSpan["annotations"]>,
    link?: RichTextSpan["link"],
    mention?: RichTextSpan["mention"],
  ) => {
    if (!text) return;
    const last = spans[spans.length - 1];
    if (
      last &&
      JSON.stringify(last.annotations ?? {}) === JSON.stringify(annotations) &&
      (last.link?.url ?? "") === (link?.url ?? "") &&
      JSON.stringify(last.mention ?? null) === JSON.stringify(mention ?? null)
    ) {
      last.text += text;
      return;
    }
    const span: RichTextSpan = { text };
    if (Object.keys(annotations).length > 0) span.annotations = annotations;
    if (link?.url) span.link = link;
    if (mention) span.mention = { ...mention };
    spans.push(span);
  };
  const walk = (
    node: Node,
    annotations: NonNullable<RichTextSpan["annotations"]>,
    link?: RichTextSpan["link"],
    mention?: RichTextSpan["mention"],
  ) => {
    if (node.nodeType === Node.TEXT_NODE) {
      push((node.textContent ?? "").replace(/\u200B/g, ""), annotations, link, mention);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as HTMLElement;
    const tag = element.tagName.toLowerCase();
    if (tag === "br") {
      push("\n", annotations, link, mention);
      return;
    }
    const nextAnnotations = { ...annotations };
    let nextLink = link;
    let nextMention = mention;
    if (tag === "strong" || tag === "b") nextAnnotations.bold = true;
    else if (tag === "em" || tag === "i") nextAnnotations.italic = true;
    else if (tag === "u") nextAnnotations.underline = true;
    else if (tag === "s" || tag === "del" || tag === "strike") nextAnnotations.strikethrough = true;
    else if (tag === "code") nextAnnotations.code = true;
    else if (tag === "span") {
      if (isTextColor(element.dataset.color)) nextAnnotations.color = element.dataset.color;
      if (isTextColor(element.dataset.bg)) nextAnnotations.backgroundColor = element.dataset.bg;
      if (element.dataset.mentionPageId) {
        nextMention = { type: "page", id: element.dataset.mentionPageId };
      } else if (element.dataset.mentionDate) {
        nextMention = { type: "date", date: element.dataset.mentionDate };
      } else if (element.dataset.mentionUserId) {
        nextMention = { type: "user", id: element.dataset.mentionUserId };
      }
    } else if (tag === "a") {
      const href = element.getAttribute("data-url") ?? element.getAttribute("href") ?? "";
      if (href && isSafeUrl(href)) nextLink = { url: href };
    }
    for (const child of Array.from(element.childNodes)) walk(child, nextAnnotations, nextLink, nextMention);
  };
  for (const child of Array.from(root.childNodes)) walk(child, {}, undefined, undefined);
  return spans;
}

function spansPlainText(spans: RichTextSpan[]): string {
  return spans.map((span) => span.text).join("");
}

function richTextSignature(span: RichTextSpan): string {
  return JSON.stringify([span.annotations ?? {}, span.link?.url ?? "", span.mention ?? null]);
}

function mergeRichTextSpans(spans: RichTextSpan[]): RichTextSpan[] {
  const merged: RichTextSpan[] = [];
  for (const span of spans) {
    if (!span.text) continue;
    const last = merged[merged.length - 1];
    if (last && richTextSignature(last) === richTextSignature(span)) {
      last.text += span.text;
    } else {
      merged.push({
        ...span,
        ...(span.annotations ? { annotations: { ...span.annotations } } : {}),
        ...(span.link ? { link: { ...span.link } } : {}),
      });
    }
  }
  return merged;
}

function cloneRichTextSpan(span: RichTextSpan): RichTextSpan {
  return {
    ...span,
    ...(span.annotations ? { annotations: { ...span.annotations } } : {}),
    ...(span.link ? { link: { ...span.link } } : {}),
    ...(span.mention ? { mention: { ...span.mention } } : {}),
  };
}

function sliceRichTextSpans(spans: RichTextSpan[], start: number, end: number): RichTextSpan[] {
  if (end <= start) return [];
  const result: RichTextSpan[] = [];
  let offset = 0;
  for (const span of spans) {
    const spanStart = offset;
    const spanEnd = offset + span.text.length;
    offset = spanEnd;
    if (spanEnd <= start) continue;
    if (spanStart >= end) break;
    const from = Math.max(spanStart, start);
    const to = Math.min(spanEnd, end);
    if (to <= from) continue;
    const part = cloneRichTextSpan(span);
    part.text = span.text.slice(from - spanStart, to - spanStart);
    if (part.text) result.push(part);
  }
  return mergeRichTextSpans(result);
}

function rangeOffsetWithin(element: HTMLElement, container: Node, offset: number): number {
  const range = document.createRange();
  range.selectNodeContents(element);
  try {
    range.setEnd(container, offset);
  } catch {
    return 0;
  }
  return range.toString().replace(/\u200B/g, "").length;
}

function editableFromSelectionNode(node: Node | null): HTMLElement | null {
  if (!node) return null;
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  return (element?.closest(".block-editable[data-block-id]") as HTMLElement | null) ?? null;
}

function caretFromPoint(x: number, y: number): { node: Node; offset: number } | null {
  const doc = document as Document & {
    caretRangeFromPoint?: (px: number, py: number) => Range | null;
    caretPositionFromPoint?: (px: number, py: number) => { offsetNode: Node; offset: number } | null;
  };
  if (typeof doc.caretRangeFromPoint === "function") {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) return { node: range.startContainer, offset: range.startOffset };
  }
  if (typeof doc.caretPositionFromPoint === "function") {
    const position = doc.caretPositionFromPoint(x, y);
    if (position) return { node: position.offsetNode, offset: position.offset };
  }
  return null;
}

function selectionPointAt(x: number, y: number): { node: Node; offset: number } | null {
  const direct = caretFromPoint(x, y);
  if (direct && editableFromSelectionNode(direct.node)) return direct;
  const editables = Array.from(document.querySelectorAll<HTMLElement>(".block-editable[data-block-id]")).filter(
    (element) => element.offsetParent !== null,
  );
  if (editables.length === 0) return null;
  let best: HTMLElement | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const element of editables) {
    const rect = element.getBoundingClientRect();
    const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
    const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    const distance = dy * 10000 + dx;
    if (distance < bestDistance) {
      best = element;
      bestDistance = distance;
    }
  }
  if (!best) return null;
  const rect = best.getBoundingClientRect();
  const clampedX = Math.min(Math.max(x, rect.left + 1), Math.max(rect.left + 1, rect.right - 1));
  const clampedY = Math.min(Math.max(y, rect.top + 2), Math.max(rect.top + 2, rect.bottom - 2));
  const fallback = caretFromPoint(clampedX, clampedY);
  if (fallback && editableFromSelectionNode(fallback.node) === best) return fallback;
  const range = document.createRange();
  range.selectNodeContents(best);
  if (y < rect.top + rect.height / 2) range.collapse(true);
  else range.collapse(false);
  return { node: range.startContainer, offset: range.startOffset };
}

function selectWordAtPoint(x: number, y: number): boolean {
  const point = caretFromPoint(x, y);
  if (!point || point.node.nodeType !== Node.TEXT_NODE) return false;
  const node = point.node;
  const text = node.textContent ?? "";
  if (!text) return false;
  const isWordChar = (char: string) => /[\p{L}\p{N}_'’-]/u.test(char);
  let index = Math.min(Math.max(point.offset, 0), text.length - 1);
  if (index < 0) return false;
  if (!isWordChar(text[index]!) && index > 0 && isWordChar(text[index - 1]!)) index -= 1;
  if (!isWordChar(text[index]!)) return false;
  let start = index;
  while (start > 0 && isWordChar(text[start - 1]!)) start -= 1;
  let end = index + 1;
  while (end < text.length && isWordChar(text[end]!)) end += 1;
  if (start === end) return false;
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection();
  if (!selection) return false;
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

function transformRichTextRange(
  spans: RichTextSpan[],
  start: number,
  end: number,
  update: (span: RichTextSpan) => RichTextSpan | null,
): RichTextSpan[] {
  const result: RichTextSpan[] = [];
  let offset = 0;
  for (const span of spans) {
    const spanStart = offset;
    const spanEnd = offset + span.text.length;
    offset = spanEnd;
    if (spanEnd <= start || spanStart >= end) {
      result.push(cloneRichTextSpan(span));
      continue;
    }
    if (spanStart < start) {
      const left = cloneRichTextSpan(span);
      left.text = span.text.slice(0, start - spanStart);
      result.push(left);
    }
    const insideStart = Math.max(spanStart, start);
    const insideEnd = Math.min(spanEnd, end);
    if (insideEnd > insideStart) {
      const middle = cloneRichTextSpan(span);
      middle.text = span.text.slice(insideStart - spanStart, insideEnd - spanStart);
      const updated = update(middle);
      if (updated) result.push(updated);
    }
    if (spanEnd > end) {
      const right = cloneRichTextSpan(span);
      right.text = span.text.slice(end - spanStart);
      result.push(right);
    }
  }
  return mergeRichTextSpans(result);
}

function selectionHasAnnotation(
  spans: RichTextSpan[],
  start: number,
  end: number,
  key: keyof NonNullable<RichTextSpan["annotations"]>,
): boolean {
  let offset = 0;
  let found = false;
  for (const span of spans) {
    const spanStart = offset;
    const spanEnd = offset + span.text.length;
    offset = spanEnd;
    if (spanEnd <= start || spanStart >= end) continue;
    found = true;
    if (!span.annotations?.[key]) return false;
  }
  return found;
}

function deleteAnnotation(span: RichTextSpan, key: keyof NonNullable<RichTextSpan["annotations"]>): RichTextSpan {
  if (!span.annotations) return span;
  const next = { ...span.annotations };
  delete next[key];
  if (Object.keys(next).length === 0) delete span.annotations;
  else span.annotations = next;
  return span;
}

function replaceRichTextRange(
  spans: RichTextSpan[],
  start: number,
  end: number,
  replacement: RichTextSpan[],
): RichTextSpan[] {
  const result: RichTextSpan[] = [];
  let offset = 0;
  let inserted = false;
  for (const span of spans) {
    const spanStart = offset;
    const spanEnd = offset + span.text.length;
    offset = spanEnd;
    if (spanEnd <= start) {
      result.push(cloneRichTextSpan(span));
      continue;
    }
    if (spanStart >= end) {
      if (!inserted) {
        result.push(...replacement.map(cloneRichTextSpan));
        inserted = true;
      }
      result.push(cloneRichTextSpan(span));
      continue;
    }
    if (spanStart < start) {
      const left = cloneRichTextSpan(span);
      left.text = span.text.slice(0, start - spanStart);
      result.push(left);
    }
    if (!inserted) {
      result.push(...replacement.map(cloneRichTextSpan));
      inserted = true;
    }
    if (spanEnd > end) {
      const right = cloneRichTextSpan(span);
      right.text = span.text.slice(end - spanStart);
      result.push(right);
    }
  }
  if (!inserted) result.push(...replacement.map(cloneRichTextSpan));
  return mergeRichTextSpans(result);
}

interface SelectionMenuState {
  blockId: string;
  text: string;
  start: number;
  end: number;
  left: number;
  top: number;
  bottom: number;
  width: number;
}

const SELECTION_AI_SKILLS = [
  { action: "improve", label: "Improve writing" },
  { action: "fix", label: "Proofread" },
  { action: "explain", label: "Explain" },
  { action: "reformat", label: "Reformat" },
] as const;

const ZERO_WIDTH = "\u200B";

function editablePlainText(element: HTMLElement): string {
  return element.innerText.replace(/\u200B/g, "");
}

function isTabGroupBlock(block: Block): boolean {
  return block.type === "tab" && (block.children ?? []).some((child) => child.type === "tab");
}

function placeCaretAtEnd(element: HTMLElement): void {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

const INLINE_MARKDOWN_END =
  /((?<!\*)\*\*\*[^*\n]+\*\*\*(?!\*)|(?<!_)___[^_\n]+___(?!_)|(?<!\*)\*\*[^*\n]+\*\*(?!\*)|(?<!_)__[^_\n]+__(?!_)|(?<!\*)\*[^*\n]+\*(?!\*)|(?<!_)_[^_\n]+_(?!_)|`[^`\n]+`|~~[^~\n]+~~|\[[^\]\n]+\]\((?:[^()\n]+|\([^)]*\))*\)|<https?:\/\/[^>\s]+>)$/;

function markdownBlockShortcut(
  text: string,
  currentType = "paragraph",
): { type: string; rest: string; content: Record<string, unknown> } | null {
  const code = /^```([A-Za-z0-9_+#.-]*)\s([\s\S]*)$/.exec(text);
  if (code) {
    return { type: "code", rest: code[2] ?? "", content: { language: code[1] || "plain text" } };
  }
  const todo = /^(?:[-*+]|\d+[.)])\s+\[([ xX]?)\]\s([\s\S]*)$/.exec(text) ?? /^\[([ xX]?)\]\s([\s\S]*)$/.exec(text);
  if (todo) {
    return { type: "to_do", rest: todo[2] ?? "", content: { checked: (todo[1] ?? "").toLowerCase() === "x" } };
  }
  if (currentType !== "paragraph") return null;
  const heading = /^(#{1,6})\s([\s\S]*)$/.exec(text);
  if (heading) {
    return { type: `heading_${Math.min(4, heading[1]!.length)}`, rest: heading[2] ?? "", content: {} };
  }
  const bullet = /^[-*+]\s([\s\S]*)$/.exec(text);
  if (bullet) return { type: "bulleted_list_item", rest: bullet[1] ?? "", content: {} };
  const numbered = /^\d+[.)]\s([\s\S]*)$/.exec(text);
  if (numbered) return { type: "numbered_list_item", rest: numbered[1] ?? "", content: {} };
  const quote = /^>\s([\s\S]*)$/.exec(text);
  if (quote) return { type: "quote", rest: quote[1] ?? "", content: {} };
  return null;
}

export function EditorPage(props: {
  pageId: string;
  workspaceId: string;
  userId: string;
  userName: string;
  onPagesChanged: () => void;
}) {
  const { t } = useLocale();
  const { enterForNewLine, dateFormat } = useUserAppPreferences();
  const { notify } = useToast();
  const confirm = useConfirm();
  const prompt = usePrompt();
  const [detail, setDetail] = useState<PageDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saved" | "saving" | "offline">("idle");
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null);
  const [draggedBlockId, setDraggedBlockId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ blockId: string; position: BlockDropPosition } | null>(null);
  const dragSourceRef = useRef<string | null>(null);
  const blockListRef = useRef<HTMLDivElement | null>(null);
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [coverPositionOpen, setCoverPositionOpen] = useState(false);
  const [coverPositionDraft, setCoverPositionDraft] = useState(0.5);
  const [toolbarBelow, setToolbarBelow] = useState(false);
  const [selectionMenu, setSelectionMenu] = useState<SelectionMenuState | null>(null);
  const [selectionMode, setSelectionMode] = useState<"menu" | "ai">("menu");
  const [selectionTurnOpen, setSelectionTurnOpen] = useState(false);
  const [selectionColorOpen, setSelectionColorOpen] = useState(false);
  const [selectionHighlightOpen, setSelectionHighlightOpen] = useState(false);
  const [selectionAiPrompt, setSelectionAiPrompt] = useState("");
  const [selectionAiBusy, setSelectionAiBusy] = useState<string | null>(null);
  const [selectionToolbarHeight, setSelectionToolbarHeight] = useState(0);
  const [hasTextSelection, setHasTextSelection] = useState(false);
  const [pointerSelecting, setPointerSelecting] = useState(false);
  const selectionToolbarRef = useRef<HTMLDivElement | null>(null);
  const deleteMultiSelectionRef = useRef<() => boolean>(() => false);
  const dragSelectionRef = useRef<{
    anchorNode: Node;
    anchorOffset: number;
    anchorEditable: HTMLElement;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const wordSelectionRef = useRef(false);
  const [slash, setSlash] = useState<{
    blockId: string;
    query: string;
    x: number;
    y: number;
  } | null>(null);
  const [blockMenu, setBlockMenu] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreMenuMaxHeight, setMoreMenuMaxHeight] = useState<number | null>(null);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [pageAiOpen, setPageAiOpen] = useState(false);
  const [pageAiPrompt, setPageAiPrompt] = useState<string | null>(null);
  const [translateOpen, setTranslateOpen] = useState(false);
  const [translateLanguage, setTranslateLanguage] = useState("English");
  const [copyingPageContents, setCopyingPageContents] = useState(false);
  const [aiSkillDraft, setAiSkillDraft] = useState<{
    name: string;
    description: string;
    instructions: string;
  } | null>(null);
  const [aiAgentDraft, setAiAgentDraft] = useState<{
    target: string;
    newName: string;
    instructions: string;
    agents: Array<{ id: string; name: string }>;
  } | null>(null);
  const [aiActionBusy, setAiActionBusy] = useState<"skill" | "agent" | "meeting" | "save" | null>(null);
  const [wikiTab, setWikiTab] = useState<"home" | "all" | "mine">("home");
  const [movePageOpen, setMovePageOpen] = useState(false);
  const [movePages, setMovePages] = useState<PageSummary[]>([]);
  const [moveParentId, setMoveParentId] = useState("");
  const [movePageLoading, setMovePageLoading] = useState(false);
  const [movePageSaving, setMovePageSaving] = useState(false);
  const [panel, setPanel] = useState<
    "comments" | "history" | "share" | "ai" | "backlinks" | "suggestions" | "insights" | null
  >(null);
  const [commentsRevision, setCommentsRevision] = useState(0);
  const [suggesting, setSuggesting] = useState(false);
  const suggestingRef = useRef(false);
  const [suggestions, setSuggestions] = useState<PageSuggestion[]>([]);
  const [pageMention, setPageMention] = useState<{
    blockId: string;
    query: string;
    start: number;
    end: number;
    x: number;
    y: number;
  } | null>(null);
  const [mentionPages, setMentionPages] = useState<PageSummary[]>([]);
  const [mentionMembers, setMentionMembers] = useState<Array<{ userId: string; name: string; email: string }>>([]);
  const [mentionDateOpen, setMentionDateOpen] = useState(false);
  const [mentionDateValue, setMentionDateValue] = useState<string | null>(null);
  const [suggestBlockDraft, setSuggestBlockDraft] = useState<{
    afterBlockId: string | null;
    parentId: string | null;
    type: string;
    text: string;
  } | null>(null);
  const [commentAnchor, setCommentAnchor] = useState<{ blockId: string; quote: string } | null>(null);
  const [commentFocusBlockId, setCommentFocusBlockId] = useState<string | null>(null);
  const [pageComments, setPageComments] = useState<PageCommentItem[]>([]);
  const [pageDiscussionText, setPageDiscussionText] = useState("");
  const [pageDiscussionBusy, setPageDiscussionBusy] = useState(false);
  const layoutQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingLayoutRef = useRef<Record<string, unknown> | null>(null);
  const [aiContext, setAiContext] = useState<{
    blockId: string | null;
    text: string;
    tab: "ask" | "write";
    instruction: string;
  }>({ blockId: null, text: "", tab: "ask", instruction: "" });
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [presence, setPresence] = useState<
    Array<{ userId: string; name: string; color: string; icon?: string | null; cursor?: { blockId?: string } }>
  >([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [queue, setQueue] = useState<Array<Record<string, unknown>>>(() => {
    try {
      return JSON.parse(localStorage.getItem(`lume_queue_${props.pageId}`) ?? "[]") as Array<Record<string, unknown>>;
    } catch {
      return [];
    }
  });
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const editableRefs = useRef(new Map<string, HTMLDivElement>());
  const lastBlockIdRef = useRef<string | null>(null);
  const cursorBlockRef = useRef<string | null>(null);
  const blockVersionsRef = useRef(new Map<string, number>());
  const blockPatchChainsRef = useRef(new Map<string, Promise<void>>());
  const blockPatchSeqRef = useRef(new Map<string, number>());
  const socketRef = useRef<WebSocket | null>(null);
  const pageLoadedRef = useRef(false);
  const ydocRef = useRef<Y.Doc | null>(null);
  const awarenessRef = useRef<Awareness | null>(null);
  const saveTimer = useRef<number | null>(null);
  const savedNoticeTimerRef = useRef<number | null>(null);
  const markSaved = useCallback(() => {
    setSaveState("saved");
    if (savedNoticeTimerRef.current) window.clearTimeout(savedNoticeTimerRef.current);
    savedNoticeTimerRef.current = window.setTimeout(() => {
      savedNoticeTimerRef.current = null;
      setSaveState((current) => (current === "saved" ? "idle" : current));
    }, 5000);
  }, []);
  useEffect(
    () => () => {
      if (savedNoticeTimerRef.current) window.clearTimeout(savedNoticeTimerRef.current);
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    },
    [],
  );
  const selectionMenuRef = useRef<SelectionMenuState | null>(null);
  const selectionModeRef = useRef<"menu" | "ai">("menu");
  const selectionAiInputRef = useRef<HTMLInputElement | null>(null);
  selectionMenuRef.current = selectionMenu;
  selectionModeRef.current = selectionMode;

  useLayoutEffect(() => {
    if (!selectionMenu || selectionMode === "ai") return;
    const element = selectionToolbarRef.current;
    if (!element) return;
    const measure = () => setSelectionToolbarHeight(element.scrollHeight);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [selectionMenu, selectionMode]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Backspace" && event.key !== "Delete") return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (deleteMultiSelectionRef.current()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // While a block is being dragged, prevent the browser from dropping its
  // payload as text into contenteditable blocks or any other field.
  useEffect(() => {
    const clear = () => {
      dragSourceRef.current = null;
      setDraggedBlockId(null);
      setDropTarget(null);
    };
    const handleDragOver = (event: DragEvent) => {
      if (!dragSourceRef.current) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    };
    const handleDrop = (event: DragEvent) => {
      if (!dragSourceRef.current) return;
      event.preventDefault();
      window.setTimeout(() => {
        if (dragSourceRef.current) clear();
      }, 0);
    };
    const handleDragEnd = () => {
      if (dragSourceRef.current) clear();
    };
    document.addEventListener("dragover", handleDragOver, true);
    document.addEventListener("drop", handleDrop, true);
    document.addEventListener("dragend", handleDragEnd, true);
    return () => {
      document.removeEventListener("dragover", handleDragOver, true);
      document.removeEventListener("drop", handleDrop, true);
      document.removeEventListener("dragend", handleDragEnd, true);
    };
  }, []);

  const updateQueue = useCallback(
    (next: Array<Record<string, unknown>>) => {
      setQueue(next);
      localStorage.setItem(`lume_queue_${props.pageId}`, JSON.stringify(next));
    },
    [props.pageId],
  );

  const rememberVersions = useCallback((blocks: Block[]) => {
    for (const block of blocks) {
      const known = blockVersionsRef.current.get(block.id) ?? 0;
      if (block.version > known) blockVersionsRef.current.set(block.id, block.version);
      if (block.children && block.children.length > 0) rememberVersions(block.children);
    }
  }, []);

  const load = useCallback(async () => {
    setError(null);
    setErrorStatus(null);
    pageLoadedRef.current = false;
    try {
      const response = await api.get<PageDetail>(`/api/pages/${props.pageId}`);
      pageLoadedRef.current = true;
      rememberVersions(response.blocks);
      setDetail(response);
      setTitle(response.page.title);
      const pageLayout = response.page.layout ?? {};
      setDescription(typeof pageLayout.description === "string" ? pageLayout.description : "");
      setSaveState("idle");
    } catch (caught) {
      setError(errorMessage(caught));
      setErrorStatus(caught instanceof ApiError ? caught.status : null);
    }
  }, [props.pageId, rememberVersions]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setWikiTab("home");
  }, [props.pageId]);

  useEffect(() => {
    const databaseId =
      detail?.page.layout && typeof detail.page.layout.databaseId === "string" ? detail.page.layout.databaseId : null;
    if (databaseId) navigate(`/app/db/${databaseId}`, true);
  }, [detail?.page.layout]);

  const toBase64 = (bytes: Uint8Array) => {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return window.btoa(binary);
  };
  const fromBase64 = (value: string) => {
    const binary = window.atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  };

  function syncLocalBlockText(blockId: string, nextText: string) {
    const doc = ydocRef.current;
    if (!doc) return;
    const ytext = doc.getText(`block:${blockId}`);
    const previous = ytext.toString();
    nextText = nextText.replace(/\u200B/g, "");
    if (previous === nextText) return;
    let start = 0;
    while (start < previous.length && start < nextText.length && previous[start] === nextText[start]) start += 1;
    let oldEnd = previous.length;
    let newEnd = nextText.length;
    while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === nextText[newEnd - 1]) {
      oldEnd -= 1;
      newEnd -= 1;
    }
    doc.transact(() => {
      if (oldEnd > start) ytext.delete(start, oldEnd - start);
      if (newEnd > start) ytext.insert(start, nextText.slice(start, newEnd));
    });
  }

  useEffect(() => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    ydocRef.current = doc;
    awarenessRef.current = awareness;
    awareness.setLocalStateField("user", {
      id: props.userId,
      name: props.userName,
      color: "#7aa2ff",
    });
    const onDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === "remote") return;
      const encoded = toBase64(update);
      const socket = socketRef.current;
      if (socket && socket.readyState === 1) {
        socket.send(JSON.stringify({ type: "yjs.update", update: encoded }));
      } else {
        void api.post(`/api/pages/${props.pageId}/yjs/update`, { update: encoded }).catch(() => undefined);
      }
    };
    const onAwarenessUpdate = (changes: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === "remote") return;
      const socket = socketRef.current;
      if (!socket || socket.readyState !== 1) return;
      const changed = [...changes.added, ...changes.updated, ...changes.removed];
      if (changed.length === 0) return;
      socket.send(
        JSON.stringify({
          type: "yjs.awareness",
          update: toBase64(encodeAwarenessUpdate(awareness, changed)),
        }),
      );
    };
    doc.on("update", onDocUpdate);
    awareness.on("update", onAwarenessUpdate);
    return () => {
      awareness.off("update", onAwarenessUpdate);
      doc.off("update", onDocUpdate);
      awareness.destroy();
      doc.destroy();
      ydocRef.current = null;
      awarenessRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pageId, props.userId, props.userName]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => {
      setOnline(false);
      setSaveState("offline");
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (!activeBlockId) {
      setToolbarBelow(false);
      return;
    }
    const updatePlacement = () => {
      const row = editableRefs.current.get(activeBlockId)?.closest(".block-row");
      if (!row) return;
      setToolbarBelow(row.getBoundingClientRect().top < 112);
    };
    updatePlacement();
    window.addEventListener("scroll", updatePlacement, true);
    window.addEventListener("resize", updatePlacement);
    return () => {
      window.removeEventListener("scroll", updatePlacement, true);
      window.removeEventListener("resize", updatePlacement);
    };
  }, [activeBlockId, detail?.blocks]);

  useEffect(() => {
    if (!props.pageId) return;
    let closed = false;
    let reconnectTimer: number | null = null;
    const connect = () => {
      if (closed) return;
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      const socket = new WebSocket(
        `${protocol}://${window.location.host}/ws?pageId=${encodeURIComponent(props.pageId)}`,
      );
      socketRef.current = socket;
      socket.onopen = () => {
        const doc = ydocRef.current;
        if (!doc) return;
        socket.send(JSON.stringify({ type: "yjs.sync", stateVector: toBase64(Y.encodeStateVector(doc)) }));
        if (cursorBlockRef.current) {
          socket.send(JSON.stringify({ type: "presence.cursor", blockId: cursorBlockRef.current }));
        }
      };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(String(event.data)) as {
            type?: string;
            presence?: typeof presence;
            actorId?: string;
            pageId?: string;
            blocks?: Block[];
            title?: string;
            icon?: string | null;
            isLocked?: boolean;
            update?: string;
          };
          if (
            message.type === "comment.created" ||
            message.type === "comment.updated" ||
            message.type === "comment.deleted" ||
            message.type === "comment.reaction"
          ) {
            setCommentsRevision((value) => value + 1);
            return;
          }
          if (message.type === "suggestion.reviewed") {
            void loadSuggestions();
            void refreshBlocks();
            return;
          }
          if (message.type === "suggestion.created") {
            void loadSuggestions();
            return;
          }
          const doc = ydocRef.current;
          if ((message.type === "yjs.sync" || message.type === "yjs.update") && message.update && doc) {
            Y.applyUpdate(doc, fromBase64(message.update), "remote");
            if (message.type === "yjs.sync") {
              // Sends local state (including offline edits) to the server for reconciliation.
              socket.send(JSON.stringify({ type: "yjs.update", update: toBase64(Y.encodeStateAsUpdate(doc)) }));
            }
            const currentFlat = flatRef.current;
            const changedBlocks = new Map<string, string>();
            for (const { block } of currentFlat) {
              const element = editableRefs.current.get(block.id);
              if (element && document.activeElement === element) continue;
              const ytext = doc.getText(`block:${block.id}`);
              const shared = ytext.toString().replace(/\u200B/g, "");
              if (shared !== "" && shared !== blockText(block)) changedBlocks.set(block.id, shared);
            }
            if (changedBlocks.size > 0) {
              setDetail((detailState) => {
                if (!detailState) return detailState;
                let blocks = detailState.blocks;
                for (const [blockId, shared] of changedBlocks) {
                  blocks = replaceBlockInTree(blocks, blockId, (existing) => ({
                    ...existing,
                    richText: [{ text: shared }],
                  }));
                  const element = editableRefs.current.get(blockId);
                  if (element && document.activeElement !== element) element.innerText = shared;
                }
                return { ...detailState, blocks };
              });
            }
            return;
          }
          if (message.type === "yjs.awareness" && message.update) {
            const awareness = awarenessRef.current;
            if (awareness) applyAwarenessUpdate(awareness, fromBase64(message.update), "remote");
            return;
          }
          if (message.type === "hello" || message.type === "presence.update") setPresence(message.presence ?? []);
          if (message.type === "page.blocks" && Array.isArray(message.blocks)) {
            setDetail((current) => (current ? { ...current, blocks: message.blocks! } : current));
          } else if (
            message.actorId &&
            message.actorId !== props.userId &&
            [
              "block.created",
              "block.updated",
              "block.deleted",
              "blocks.reordered",
              "blocks.invalidated",
              "page.restored_version",
            ].includes(message.type ?? "")
          ) {
            void refreshBlocks();
          } else if (message.type === "page.updated") {
            if (message.title !== undefined) setTitle(message.title);
          } else if (message.type === "page.locked") {
            const lockedNow = message.isLocked ?? false;
            setDetail((current) =>
              current
                ? {
                    ...current,
                    page: { ...current.page, isLocked: lockedNow },
                    capabilities: {
                      ...current.capabilities,
                      canEdit: lockedNow ? false : current.capabilities.canEdit,
                    },
                  }
                : current,
            );
            void load();
          }
        } catch {
          // ignore malformed frames
        }
      };
      socket.onclose = (event) => {
        if (event.code === 4003) {
          if (!pageLoadedRef.current) return;
          notify("Your access to this page has been revoked.", "error");
          navigate("/app");
          return;
        }
        if (!closed) reconnectTimer = window.setTimeout(connect, 2500);
      };
      socket.onerror = () => socket.close();
    };
    connect();
    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      socketRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pageId]);

  // HTTP polling fallback for environments without WebSocket support (for example Vercel serverless).
  useEffect(() => {
    if (!props.pageId) return;
    let cancelled = false;
    const poll = async () => {
      const socket = socketRef.current;
      if (socket && socket.readyState === 1) return;
      try {
        const result = await api.get<{ state: string }>(`/api/pages/${props.pageId}/yjs`);
        const doc = ydocRef.current;
        if (!doc || cancelled || !result.state) return;
        Y.applyUpdate(doc, fromBase64(result.state), "remote");
        const currentFlat = flatRef.current;
        const changed = new Map<string, string>();
        for (const { block } of currentFlat) {
          const element = editableRefs.current.get(block.id);
          if (element && document.activeElement === element) continue;
          const ytext = doc.getText(`block:${block.id}`);
          const shared = ytext.toString().replace(/\u200B/g, "");
          if (shared !== "" && shared !== blockText(block)) changed.set(block.id, shared);
        }
        if (changed.size > 0) {
          setDetail((detailState) => {
            if (!detailState) return detailState;
            let blocks = detailState.blocks;
            for (const [blockId, shared] of changed) {
              blocks = replaceBlockInTree(blocks, blockId, (existing) => ({
                ...existing,
                richText: [{ text: shared }],
              }));
              const element = editableRefs.current.get(blockId);
              if (element && document.activeElement !== element) element.innerText = shared;
            }
            return { ...detailState, blocks };
          });
        }
      } catch {
        // Ignore transient polling errors; the next tick retries.
      }
    };
    const timer = window.setInterval(() => void poll(), 1400);
    void poll();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pageId]);

  const refreshBlocks = useCallback(async () => {
    try {
      const response = await api.get<PageDetail>(`/api/pages/${props.pageId}`);
      rememberVersions(response.blocks);
      setDetail((current) =>
        current
          ? {
              ...current,
              blocks: response.blocks,
              page: response.page,
              capabilities: response.capabilities,
            }
          : current,
      );
    } catch {
      // keep local state when transient
    }
  }, [props.pageId, rememberVersions]);

  const loadSuggestions = useCallback(async () => {
    try {
      const response = await api.get<{ suggestions: PageSuggestion[] }>(`/api/pages/${props.pageId}/suggestions`);
      setSuggestions(response.suggestions);
    } catch {
      // Keep the last loaded suggestions on transient errors.
    }
  }, [props.pageId]);

  useEffect(() => {
    if (!props.pageId) return;
    void loadSuggestions();
  }, [props.pageId, loadSuggestions]);

  useEffect(() => {
    if (!props.pageId) return;
    const timer = window.setInterval(() => void loadSuggestions(), 5000);
    return () => window.clearInterval(timer);
  }, [props.pageId, loadSuggestions]);

  useEffect(() => {
    suggestingRef.current = false;
    setSuggesting(false);
    setPageMention(null);
    setSuggestBlockDraft(null);
  }, [props.pageId]);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ pages: PageSummary[] }>(`/api/workspaces/${props.workspaceId}/pages`)
      .then((response) => {
        if (!cancelled) setMentionPages(response.pages.filter((item) => !item.inTrash));
      })
      .catch(() => undefined);
    api
      .get<{ members: Array<{ userId: string; name: string; email: string }> }>(
        `/api/workspaces/${props.workspaceId}/members`,
      )
      .then((response) => {
        if (!cancelled) setMentionMembers(response.members ?? []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [props.workspaceId, props.pageId]);

  function toggleSuggesting(next: boolean) {
    if (next) setPageMention(null);
    else setSuggestBlockDraft(null);
    suggestingRef.current = next;
    setSuggesting(next);
    notify(
      next
        ? "Suggesting mode on. Text and formatting changes become suggestions."
        : "Suggesting mode off. Changes are applied directly again.",
    );
  }

  const flat = useMemo(() => flatten(detail?.blocks ?? []), [detail?.blocks]);
  const mentionCandidates = useMemo(() => {
    if (!pageMention) return [];
    const query = pageMention.query.trim().toLowerCase();
    return mentionPages
      .filter((item) => item.id !== props.pageId && !item.inTrash)
      .filter((item) => !query || (item.title || "Untitled").toLowerCase().includes(query))
      .slice(0, 6);
  }, [pageMention, mentionPages, props.pageId]);
  const mentionDateCandidates = useMemo(() => {
    if (!pageMention) return [];
    const query = pageMention.query.trim().toLowerCase();
    return (["today", "tomorrow", "yesterday"] as const)
      .map((key) => ({ key, info: dateMentionInfo(key, new Date(), dateFormat) }))
      .filter(
        (option) =>
          !query ||
          option.key.startsWith(query) ||
          option.info.label.toLowerCase().startsWith(query) ||
          option.info.formatted.toLowerCase().startsWith(query),
      );
  }, [pageMention, dateFormat]);
  const mentionCustomDateVisible = useMemo(() => {
    if (!pageMention) return false;
    const query = pageMention.query.trim().toLowerCase();
    return (
      !query ||
      "pick a date".startsWith(query) ||
      "date".startsWith(query) ||
      "custom".startsWith(query) ||
      "calendar".startsWith(query)
    );
  }, [pageMention]);
  const mentionPeopleCandidates = useMemo(() => {
    if (!pageMention) return [];
    const query = pageMention.query.trim().toLowerCase();
    return mentionMembers
      .filter(
        (member) => !query || member.name.toLowerCase().includes(query) || member.email.toLowerCase().includes(query),
      )
      .slice(0, 5);
  }, [pageMention, mentionMembers]);
  const hasMentionOptions =
    mentionDateCandidates.length > 0 ||
    mentionCustomDateVisible ||
    mentionPeopleCandidates.length > 0 ||
    mentionCandidates.length > 0;
  useEffect(() => {
    if (!pageMention) {
      setMentionDateOpen(false);
      setMentionDateValue(null);
    }
  }, [pageMention]);
  const documentHeadings = useMemo(() => collectTableOfContents(detail?.blocks ?? []), [detail?.blocks]);
  const loadedPageId = detail?.page.id ?? null;
  useEffect(() => {
    pendingLayoutRef.current = null;
    layoutQueueRef.current = Promise.resolve();
  }, [props.pageId]);
  const refreshPageComments = useCallback(async () => {
    try {
      const result = await api.get<{ comments: PageCommentItem[] }>(`/api/pages/${props.pageId}/comments`);
      setPageComments(result.comments);
    } catch {
      // Keep the last known comments when the refresh fails.
    }
  }, [props.pageId]);
  useEffect(() => {
    if (!loadedPageId) return;
    void refreshPageComments();
    const refresh = () => {
      if (document.visibilityState === "visible") void refreshPageComments();
    };
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadedPageId, commentsRevision, refreshPageComments]);
  const pageDiscussionThreads = useMemo(() => {
    const repliesByParent = new Map<string, PageCommentItem[]>();
    for (const comment of pageComments) {
      if (!comment.parentId) continue;
      const list = repliesByParent.get(comment.parentId) ?? [];
      list.push(comment);
      repliesByParent.set(comment.parentId, list);
    }
    return pageComments
      .filter((comment) => comment.blockId === null && !comment.parentId)
      .map((comment) => ({ comment, replies: repliesByParent.get(comment.id) ?? [] }));
  }, [pageComments]);
  const blockCommentThreads = useMemo(() => {
    const replyCounts = new Map<string, number>();
    for (const comment of pageComments) {
      if (comment.parentId) replyCounts.set(comment.parentId, (replyCounts.get(comment.parentId) ?? 0) + 1);
    }
    const map = new Map<string, Array<{ comment: PageCommentItem; replyCount: number }>>();
    for (const comment of pageComments) {
      if (!comment.blockId || comment.parentId) continue;
      const list = map.get(comment.blockId) ?? [];
      list.push({ comment, replyCount: replyCounts.get(comment.id) ?? 0 });
      map.set(comment.blockId, list);
    }
    return map;
  }, [pageComments]);
  const breadcrumbTrail = useMemo(() => {
    const trail = detail?.page.breadcrumbs ?? [];
    const current = trail[trail.length - 1];
    return {
      items: trail.slice(0, -1).map((crumb) => ({
        id: crumb.id,
        title: crumb.title,
        href: `/app/page/${crumb.id}`,
      })),
      currentTitle: current?.title ?? detail?.page.title ?? "Untitled",
    };
  }, [detail?.page.breadcrumbs, detail?.page.title]);
  const hiddenColumnIds = useMemo(() => {
    const hidden = new Set<string>();
    const hideDescendants = (blocks: Block[] | undefined) => {
      for (const child of blocks ?? []) {
        hidden.add(child.id);
        hideDescendants(child.children);
      }
    };
    const walk = (blocks: Block[]) => {
      for (const block of blocks) {
        if (block.type === "column_list" || isTabGroupBlock(block)) hideDescendants(block.children);
        if (block.children) walk(block.children);
      }
    };
    walk(detail?.blocks ?? []);
    return hidden;
  }, [detail?.blocks]);
  const hiddenBlockIds = useMemo(() => {
    const hidden = new Set(hiddenColumnIds);
    const hideDescendants = (blocks: Block[] | undefined) => {
      for (const child of blocks ?? []) {
        hidden.add(child.id);
        hideDescendants(child.children);
      }
    };
    const walk = (blocks: Block[] | undefined, ancestorHidden: boolean) => {
      for (const block of blocks ?? []) {
        if (ancestorHidden) hidden.add(block.id);
        const nextHidden = ancestorHidden || collapsed[block.id] === true;
        if (block.type === "toggle" && collapsed[block.id] === true) hideDescendants(block.children);
        if (block.children) walk(block.children, nextHidden);
      }
    };
    walk(detail?.blocks, false);
    return hidden;
  }, [collapsed, detail?.blocks, hiddenColumnIds]);
  const toggleIndentBoost = useMemo(() => {
    const boosts = new Map<string, number>();
    const walk = (blocks: Block[] | undefined, inherited: number) => {
      for (const block of blocks ?? []) {
        if (inherited > 0) boosts.set(block.id, inherited);
        const next = inherited + (block.type === "toggle" ? 1 : 0);
        if (block.children) walk(block.children, next);
      }
    };
    walk(detail?.blocks, 0);
    return boosts;
  }, [detail?.blocks]);
  const flatRef = useRef(flat);
  flatRef.current = flat;
  const numberedMarkers = useMemo(() => {
    const markers = new Map<string, number>();
    const walk = (blocks: Block[]) => {
      let current = 0;
      for (const block of blocks) {
        if (block.type === "numbered_list_item") {
          current += 1;
          markers.set(block.id, current);
        } else {
          current = 0;
        }
        if (block.children && block.children.length > 0) walk(block.children);
      }
    };
    walk(detail?.blocks ?? []);
    return markers;
  }, [detail?.blocks]);
  const tocHeadings = useMemo(
    () =>
      flat
        .filter(
          ({ block }) =>
            ["heading_1", "heading_2", "heading_3", "heading_4"].includes(block.type) && blockText(block).trim(),
        )
        .map(({ block }) => ({ id: block.id, text: blockText(block).trim() })),
    [flat],
  );
  const isLocked = Boolean(detail?.page.isLocked);
  const canEdit = Boolean(detail?.capabilities.canEdit) && !isLocked;
  const pageLocked = isLocked;
  useEffect(() => {
    if (!canEdit || pageLocked) return;
    let lastPointerDown = { time: 0, x: 0, y: 0, count: 0 };
    const onPointerDown = (event: PointerEvent) => {
      dragSelectionRef.current = null;
      if (event.button !== 0 || event.pointerType === "touch") return;
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      const repeated =
        lastPointerDown.count > 0 &&
        now - lastPointerDown.time < 450 &&
        Math.hypot(event.clientX - lastPointerDown.x, event.clientY - lastPointerDown.y) < 5;
      const clickCount = repeated ? lastPointerDown.count + 1 : 1;
      lastPointerDown = { time: now, x: event.clientX, y: event.clientY, count: Math.min(clickCount, 3) };
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".selection-toolbar, .selection-ai-bar, button, input, textarea, select, a")) return;
      const editable = target.closest(".block-editable[data-block-id]") as HTMLElement | null;
      if (!editable) return;
      if (clickCount >= 2) {
        wordSelectionRef.current = true;
        event.preventDefault();
        editable.focus({ preventScroll: true });
        const selection = window.getSelection();
        if (clickCount >= 3) {
          const blockRange = document.createRange();
          blockRange.selectNodeContents(editable);
          selection?.removeAllRanges();
          selection?.addRange(blockRange);
        } else if (!selectWordAtPoint(event.clientX, event.clientY)) {
          const point = selectionPointAt(event.clientX, event.clientY);
          if (point && selection) {
            const range = document.createRange();
            range.setStart(point.node, point.offset);
            range.collapse(true);
            selection.removeAllRanges();
            selection.addRange(range);
          }
        }
        return;
      }
      if (editable.getAttribute("contenteditable") !== "true") return;
      const point = selectionPointAt(event.clientX, event.clientY);
      if (!point) return;
      const anchorEditable = editableFromSelectionNode(point.node) ?? editable;
      anchorEditable.focus({ preventScroll: true });
      const selection = window.getSelection();
      if (selection) {
        try {
          selection.setBaseAndExtent(point.node, point.offset, point.node, point.offset);
        } catch {
          // Keep the browser caret if the point cannot be selected directly.
        }
      }
      event.preventDefault();
      dragSelectionRef.current = {
        anchorNode: point.node,
        anchorOffset: point.offset,
        anchorEditable,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
      };
    };
    const onPointerMove = (event: PointerEvent) => {
      const drag = dragSelectionRef.current;
      if (!drag) return;
      if (event.pointerType === "mouse" && (event.buttons & 1) === 0) {
        dragSelectionRef.current = null;
        return;
      }
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
      drag.moved = true;
      const point = selectionPointAt(event.clientX, event.clientY);
      if (!point) return;
      const selection = window.getSelection();
      if (!selection) return;
      try {
        const anchorRange = document.createRange();
        anchorRange.setStart(drag.anchorNode, drag.anchorOffset);
        anchorRange.collapse(true);
        const pointRange = document.createRange();
        pointRange.setStart(point.node, point.offset);
        pointRange.collapse(true);
        const range = document.createRange();
        if (anchorRange.compareBoundaryPoints(Range.START_TO_START, pointRange) <= 0) {
          range.setStart(drag.anchorNode, drag.anchorOffset);
          range.setEnd(point.node, point.offset);
        } else {
          range.setStart(point.node, point.offset);
          range.setEnd(drag.anchorNode, drag.anchorOffset);
        }
        selection.removeAllRanges();
        selection.addRange(range);
      } catch {
        return;
      }
      event.preventDefault();
    };
    const onMouseDown = (event: MouseEvent) => {
      if (dragSelectionRef.current || wordSelectionRef.current) event.preventDefault();
    };
    const onSelectStart = (event: Event) => {
      if (dragSelectionRef.current) event.preventDefault();
    };
    const finishDrag = () => {
      dragSelectionRef.current = null;
      wordSelectionRef.current = false;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("selectstart", onSelectStart, true);
    document.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", finishDrag, true);
    window.addEventListener("pointercancel", finishDrag, true);
    window.addEventListener("blur", finishDrag, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("selectstart", onSelectStart, true);
      document.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerup", finishDrag, true);
      window.removeEventListener("pointercancel", finishDrag, true);
      window.removeEventListener("blur", finishDrag, true);
      dragSelectionRef.current = null;
    };
  }, [canEdit, pageLocked]);

  useEffect(() => {
    let frame = 0;
    const clear = () => {
      selectionMenuRef.current = null;
      setSelectionMenu(null);
      setSelectionTurnOpen(false);
      setSelectionColorOpen(false);
      setSelectionHighlightOpen(false);
      setSelectionMode("menu");
      selectionModeRef.current = "menu";
      setSelectionAiPrompt("");
    };
    const update = () => {
      if (selectionModeRef.current === "ai") return;
      const active = document.activeElement;
      if (active instanceof Element && active.closest(".selection-toolbar, .selection-ai-bar")) return;
      if (!canEdit || isLocked) {
        clear();
        return;
      }
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        clear();
        return;
      }
      const range = selection.getRangeAt(0);
      const startContainer = range.startContainer;
      const endContainer = range.endContainer;
      const startElement =
        startContainer.nodeType === Node.TEXT_NODE ? startContainer.parentElement : (startContainer as HTMLElement);
      const endElement =
        endContainer.nodeType === Node.TEXT_NODE ? endContainer.parentElement : (endContainer as HTMLElement);
      const startEditable = startElement?.closest(".block-editable") as HTMLElement | null;
      const endEditable = endElement?.closest(".block-editable") as HTMLElement | null;
      if (!startEditable || !endEditable || startEditable !== endEditable) {
        clear();
        return;
      }
      const blockId = startEditable.dataset.blockId;
      if (!blockId) {
        clear();
        return;
      }
      const text = range.toString().replace(/\u200B/g, "");
      if (!text.trim()) {
        clear();
        return;
      }
      const spans = domToRichText(startEditable);
      const full = spansPlainText(spans);
      const pre = document.createRange();
      pre.selectNodeContents(startEditable);
      pre.setEnd(range.startContainer, range.startOffset);
      let start = pre.toString().replace(/\u200B/g, "").length;
      let end = start + text.length;
      if (full.slice(start, end) !== text) {
        const index = full.indexOf(text);
        if (index < 0) {
          clear();
          return;
        }
        start = index;
        end = index + text.length;
      }
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        clear();
        return;
      }
      const current = selectionMenuRef.current;
      if (
        current &&
        current.blockId === blockId &&
        current.text === text &&
        current.start === start &&
        current.end === end &&
        Math.abs(current.left - rect.left) < 1 &&
        Math.abs(current.top - rect.top) < 1
      ) {
        return;
      }
      if (!current || current.blockId !== blockId || current.text !== text || current.start !== start) {
        setSelectionTurnOpen(false);
        setSelectionColorOpen(false);
        setSelectionHighlightOpen(false);
        setSelectionMode("menu");
        selectionModeRef.current = "menu";
        setSelectionAiPrompt("");
      }
      const next: SelectionMenuState = {
        blockId,
        text,
        start,
        end,
        left: rect.left,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
      };
      selectionMenuRef.current = next;
      setSelectionMenu(next);
    };
    let selectingWithPointer = false;
    let selectingWithKeyboard = false;
    const cancelScheduled = () => {
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
    };
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    const hideSelectionMenu = () => {
      cancelScheduled();
      selectionMenuRef.current = null;
      setSelectionMenu(null);
      setSelectionTurnOpen(false);
      setSelectionColorOpen(false);
      setSelectionHighlightOpen(false);
      setSelectionMode("menu");
      selectionModeRef.current = "menu";
      setSelectionAiPrompt("");
    };
    const syncSelectionFlag = () => {
      const selection = window.getSelection();
      const has = Boolean(
        selection && selection.rangeCount > 0 && !selection.isCollapsed && selection.toString().trim().length > 0,
      );
      setHasTextSelection((current) => (current === has ? current : has));
    };
    const onSelectionChange = () => {
      syncSelectionFlag();
      if (selectingWithPointer || selectingWithKeyboard) return;
      schedule();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".selection-toolbar, .selection-ai-bar")) return;
      if (selectionModeRef.current === "ai") clear();
      if (event.button === 0 || event.pointerType !== "mouse") {
        selectingWithPointer = true;
        if (target instanceof Element && target.closest(".block-editable")) setPointerSelecting(true);
        if (selectionMenuRef.current) hideSelectionMenu();
      }
    };
    const onPointerUp = () => {
      setPointerSelecting(false);
      if (!selectingWithPointer) return;
      selectingWithPointer = false;
      syncSelectionFlag();
      schedule();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Shift" ||
        (event.shiftKey && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key))
      ) {
        selectingWithKeyboard = true;
      }
    };
    const onKeyUp = () => {
      if (selectingWithKeyboard) {
        selectingWithKeyboard = false;
        schedule();
        return;
      }
      schedule();
    };
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("blur", onPointerUp);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    return () => {
      cancelScheduled();
      setPointerSelecting(false);
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("blur", onPointerUp);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, [canEdit, isLocked]);

  useEffect(() => {
    if (selectionMenu && selectionMode === "ai") {
      window.setTimeout(() => selectionAiInputRef.current?.focus(), 0);
    }
  }, [selectionMenu, selectionMode]);

  useEffect(() => {
    if (!slash) return;
    const onPointerDown = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".slash-menu")) return;
      setSlash(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [slash]);

  useEffect(() => {
    if (!pageMention) return;
    const onPointerDown = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".page-mention-menu") || target.closest(".date-picker-popover")) return;
      setPageMention(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [pageMention]);

  useEffect(() => {
    if (!blockMenu) return;
    const onPointerDown = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".block-options-menu")) return;
      if (target.closest('[aria-label="Block options"]')) return;
      setBlockMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setBlockMenu(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [blockMenu]);

  useEffect(() => {
    if (!moreOpen) {
      setLayoutOpen(false);
      return;
    }
    const onPointerDown = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".editor-more-menu") || target.closest(".editor-more")) return;
      setMoreOpen(false);
      setLayoutOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMoreOpen(false);
        setLayoutOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [moreOpen]);

  async function patchPage(patch: Record<string, unknown>) {
    if (!detail) return;
    setSaveState("saving");
    try {
      const result = await api.patch<{ page: PageSummary }>(`/api/pages/${props.pageId}`, patch);
      setDetail((current) => (current ? { ...current, page: { ...current.page, ...result.page } } : current));
      markSaved();
      props.onPagesChanged();
    } catch (caught) {
      setSaveState(navigator.onLine ? "idle" : "offline");
      notify(errorMessage(caught), "error");
    }
  }

  async function applyPageCover(cover: string | null) {
    setSaveState("saving");
    try {
      const result = await api.patch<{ page: PageSummary }>(`/api/pages/${props.pageId}`, { cover });
      setDetail((current) => (current ? { ...current, page: { ...current.page, ...result.page } } : current));
      markSaved();
      props.onPagesChanged();
      notify(cover ? "Cover updated." : "Cover removed.");
    } catch (caught) {
      setSaveState(navigator.onLine ? "idle" : "offline");
      notify(errorMessage(caught), "error");
      throw caught;
    }
  }

  function openCoverPosition() {
    if (!detail?.page.cover) return;
    setCoverPositionDraft(coverPositionFromLayout(detail.page.layout));
    setCoverPositionOpen(true);
  }

  async function saveCoverPosition() {
    if (!detail) return;
    const coverPosition = Math.round(Math.min(1, Math.max(0, coverPositionDraft)) * 100) / 100;
    setSaveState("saving");
    try {
      const result = await api.patch<{ page: PageSummary }>(`/api/pages/${props.pageId}`, {
        layout: { ...(detail.page.layout ?? {}), coverPosition },
      });
      setDetail((current) => (current ? { ...current, page: { ...current.page, ...result.page } } : current));
      markSaved();
      props.onPagesChanged();
      notify("Cover position updated.");
      setCoverPositionOpen(false);
    } catch (caught) {
      setSaveState(navigator.onLine ? "idle" : "offline");
      notify(errorMessage(caught), "error");
    }
  }

  function updatePageLayout(patch: Record<string, unknown>) {
    if (!detail) return;
    const previousLayout = pendingLayoutRef.current ?? detail.page.layout ?? {};
    const nextLayout = { ...previousLayout, ...patch };
    pendingLayoutRef.current = nextLayout;
    setDetail((current) => (current ? { ...current, page: { ...current.page, layout: nextLayout } } : current));
    setSaveState("saving");
    layoutQueueRef.current = layoutQueueRef.current.then(async () => {
      const layoutToSend = pendingLayoutRef.current;
      if (!layoutToSend) return;
      try {
        const result = await api.patch<{ page: PageSummary }>(`/api/pages/${props.pageId}`, {
          layout: layoutToSend,
        });
        if (pendingLayoutRef.current !== layoutToSend) return;
        pendingLayoutRef.current = null;
        setDetail((current) => (current ? { ...current, page: { ...current.page, ...result.page } } : current));
        markSaved();
        props.onPagesChanged();
      } catch (caught) {
        if (pendingLayoutRef.current !== layoutToSend) return;
        pendingLayoutRef.current = null;
        setSaveState(navigator.onLine ? "idle" : "offline");
        notify(errorMessage(caught), "error");
        if (caught instanceof ApiError && caught.status >= 400 && caught.status < 500) {
          setDetail((current) =>
            current ? { ...current, page: { ...current.page, layout: previousLayout } } : current,
          );
        }
      }
    });
  }

  async function submitPageDiscussion() {
    if (!pageDiscussionText.trim() || pageDiscussionBusy) return;
    setPageDiscussionBusy(true);
    try {
      await api.post(`/api/pages/${props.pageId}/comments`, { content: pageDiscussionText.trim() });
      setPageDiscussionText("");
      await refreshPageComments();
      notify("Page discussion posted.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setPageDiscussionBusy(false);
    }
  }

  async function enableWiki() {
    setMoreOpen(false);
    try {
      const result = await api.post<{ wiki: WikiInfo; importedPages: number }>(`/api/pages/${props.pageId}/wiki`, {});
      setDetail((current) =>
        current
          ? {
              ...current,
              page: { ...current.page, layout: { ...(current.page.layout ?? {}), wiki: result.wiki } },
            }
          : current,
      );
      setWikiTab("home");
      props.onPagesChanged();
      notify(
        result.importedPages > 0
          ? `Page turned into a wiki. ${result.importedPages} subpage(s) added.`
          : "Page turned into a wiki.",
      );
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function disableWiki() {
    setMoreOpen(false);
    if (
      !(await confirm({
        title: "Undo wiki",
        message: "Remove the wiki views? Wiki pages stay as regular subpages under this page.",
        confirmLabel: "Undo wiki",
      }))
    )
      return;
    try {
      await api.delete(`/api/pages/${props.pageId}/wiki`);
      setDetail((current) => {
        if (!current) return current;
        const nextLayout = { ...(current.page.layout ?? {}) };
        delete nextLayout.wiki;
        return { ...current, page: { ...current.page, layout: nextLayout } };
      });
      setWikiTab("home");
      props.onPagesChanged();
      notify("Wiki removed. Pages were kept.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function loadPageMarkdownForAi(): Promise<string> {
    return api.get<string>(
      `/api/workspaces/${props.workspaceId}/export?pageId=${encodeURIComponent(props.pageId)}&format=markdown`,
    );
  }

  async function openAiSkillFromPage() {
    if (aiActionBusy) return;
    setMoreOpen(false);
    setAiActionBusy("skill");
    try {
      const markdown = (await loadPageMarkdownForAi()).trim();
      if (!markdown) {
        notify("This page has no content to use as AI instructions.", "error");
        return;
      }
      const pageTitle = detail?.page.title?.trim() || "Untitled";
      setAiSkillDraft({
        name: pageTitle.slice(0, 100),
        description: `Instructions from page "${pageTitle}"`.slice(0, 500),
        instructions: markdown.slice(0, 20_000),
      });
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setAiActionBusy(null);
    }
  }

  async function openAiAgentFromPage() {
    if (aiActionBusy) return;
    setMoreOpen(false);
    setAiActionBusy("agent");
    try {
      const [markdownResult, agentsResult] = await Promise.all([
        loadPageMarkdownForAi(),
        api.get<{ agents: Array<{ id: string; name: string }> }>(`/api/workspaces/${props.workspaceId}/ai/agents`),
      ]);
      const markdown = markdownResult.trim();
      if (!markdown) {
        notify("This page has no content to use as AI instructions.", "error");
        return;
      }
      const agents = (agentsResult.agents ?? []).map((agent) => ({ id: agent.id, name: agent.name }));
      setAiAgentDraft({
        target: agents[0]?.id ?? "__new__",
        newName: (detail?.page.title?.trim() || "Untitled").slice(0, 100),
        instructions: markdown.slice(0, 10_000),
        agents,
      });
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setAiActionBusy(null);
    }
  }

  async function applyPageAsMeetingInstructions() {
    if (aiActionBusy) return;
    setMoreOpen(false);
    setAiActionBusy("meeting");
    try {
      const markdown = (await loadPageMarkdownForAi()).trim();
      if (!markdown) {
        notify("This page has no content to use as meeting AI instructions.", "error");
        return;
      }
      const pageTitle = detail?.page.title?.trim() || "Untitled";
      await api.patch(`/api/workspaces/${props.workspaceId}`, {
        settings: {
          meetingInstructions: {
            pageId: props.pageId,
            pageTitle,
            text: markdown.slice(0, 20_000),
          },
        },
      });
      notify("This page is now used as meeting AI instructions.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setAiActionBusy(null);
    }
  }

  async function saveAiSkillFromPage() {
    if (!aiSkillDraft || aiActionBusy) return;
    if (!aiSkillDraft.name.trim() || !aiSkillDraft.instructions.trim()) {
      notify("Enter a skill name and instructions.", "error");
      return;
    }
    setAiActionBusy("save");
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/ai/skills`, {
        name: aiSkillDraft.name.trim(),
        description: aiSkillDraft.description.trim(),
        instructions: aiSkillDraft.instructions.trim(),
      });
      notify("AI skill created.");
      setAiSkillDraft(null);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setAiActionBusy(null);
    }
  }

  async function saveAiAgentFromPage() {
    if (!aiAgentDraft || aiActionBusy) return;
    if (!aiAgentDraft.instructions.trim()) {
      notify("Enter instructions for the agent.", "error");
      return;
    }
    if (aiAgentDraft.target === "__new__" && !aiAgentDraft.newName.trim()) {
      notify("Enter a name for the new agent.", "error");
      return;
    }
    setAiActionBusy("save");
    try {
      if (aiAgentDraft.target === "__new__") {
        await api.post(`/api/workspaces/${props.workspaceId}/ai/agents`, {
          name: aiAgentDraft.newName.trim(),
          description: `Instructions from page "${detail?.page.title?.trim() || "Untitled"}"`.slice(0, 1000),
          instructions: aiAgentDraft.instructions.trim(),
        });
        notify("AI agent created.");
      } else {
        await api.patch(`/api/ai/agents/${aiAgentDraft.target}`, {
          instructions: aiAgentDraft.instructions.trim(),
        });
        notify("Agent instructions updated.");
      }
      setAiAgentDraft(null);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setAiActionBusy(null);
    }
  }

  async function openMovePage() {
    if (!detail) return;
    setMoreOpen(false);
    setMoveParentId(detail.page.parentType === "page" ? (detail.page.parentId ?? "") : "");
    setMovePages([]);
    setMovePageOpen(true);
    setMovePageLoading(true);
    try {
      const response = await api.get<{ pages: PageSummary[] }>(`/api/workspaces/${props.workspaceId}/pages`);
      const allPages = response.pages.filter((item) => !item.inTrash);
      const excluded = new Set<string>([props.pageId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const item of allPages) {
          if (item.parentType === "page" && item.parentId && excluded.has(item.parentId) && !excluded.has(item.id)) {
            excluded.add(item.id);
            changed = true;
          }
        }
      }
      setMovePages(
        allPages
          .filter((item) => !excluded.has(item.id))
          .sort((left, right) => (left.title || "Untitled").localeCompare(right.title || "Untitled", "en-US")),
      );
    } catch (caught) {
      notify(errorMessage(caught), "error");
      setMovePageOpen(false);
    } finally {
      setMovePageLoading(false);
    }
  }

  async function saveMovePage() {
    if (!detail || movePageSaving) return;
    setMovePageSaving(true);
    try {
      await api.post(`/api/pages/${props.pageId}/move`, {
        parentType: moveParentId ? "page" : "workspace",
        parentId: moveParentId || null,
      });
      notify(moveParentId ? "Page moved." : "Page moved to the top level.");
      setMovePageOpen(false);
      props.onPagesChanged();
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setMovePageSaving(false);
    }
  }

  function saveTitleSoon(nextTitle: string) {
    setTitle(nextTitle);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void patchPage({ title: nextTitle });
    }, 500);
  }

  function queueOperation(op: Record<string, unknown>) {
    updateQueue([...queue, op]);
    setSaveState("offline");
  }

  async function syncQueue() {
    if (queue.length === 0) return;
    try {
      setSaveState("saving");
      const result = await api.post<{
        blocks: Block[];
        results: Array<{ opId: string; status: string; error?: string }>;
      }>(`/api/pages/${props.pageId}/blocks/batch`, {
        clientId: `web-${props.userId}`,
        ops: queue,
      });
      const rejected = result.results.filter((item) => item.status === "rejected");
      const remaining = queue.filter((op) => result.results.some((r) => r.opId === op.opId && r.status === "rejected"));
      updateQueue(remaining);
      setDetail((current) => (current ? { ...current, blocks: result.blocks } : current));
      if (navigator.onLine) markSaved();
      else setSaveState("offline");
      if (rejected.length > 0) notify(`${rejected.length} operation(s) rejected: ${rejected[0]?.error ?? ""}`, "error");
      else notify("Queue synced successfully.");
    } catch (caught) {
      setSaveState("offline");
      notify(errorMessage(caught), "error");
    }
  }

  function replaceBlockInTree(blocks: Block[], blockId: string, updater: (block: Block) => Block): Block[] {
    return blocks.map((block) => {
      const next = block.id === blockId ? updater(block) : block;
      return next.children && next.children.length > 0
        ? { ...next, children: replaceBlockInTree(next.children, blockId, updater) }
        : next;
    });
  }

  function removeBlockFromTree(blocks: Block[], blockId: string): Block[] {
    return blocks
      .filter((block) => block.id !== blockId)
      .map((block) => (block.children ? { ...block, children: removeBlockFromTree(block.children, blockId) } : block));
  }

  async function proposeSuggestion(payload: {
    action?: "update" | "create" | "delete" | "move";
    blockId?: string | null;
    proposed: Record<string, unknown>;
  }): Promise<boolean> {
    if (!navigator.onLine) {
      notify("Suggestions need a connection. Reconnect and try again.", "error");
      return false;
    }
    try {
      await api.post(`/api/pages/${props.pageId}/suggestions`, payload);
      notify("Suggestion submitted for review.");
      await loadSuggestions();
      return true;
    } catch (caught) {
      notify(errorMessage(caught), "error");
      return false;
    }
  }

  async function submitSuggestedBlock() {
    const draft = suggestBlockDraft;
    if (!draft) return;
    const type = draft.type;
    const content =
      type === "to_do"
        ? { checked: false }
        : type === "code"
          ? { language: "plain text" }
          : type === "callout"
            ? { color: "default", icon: "lightbulb" }
            : {};
    const text = draft.text.trim();
    if (type !== "divider" && !text) {
      notify("Write some text for the suggested block.", "error");
      return;
    }
    const submitted = await proposeSuggestion({
      action: "create",
      proposed: {
        type,
        content,
        richText: text ? [{ text }] : [],
        afterBlockId: draft.afterBlockId,
        parentId: draft.parentId,
      },
    });
    if (submitted) setSuggestBlockDraft(null);
  }

  async function addBlock(
    afterBlockId: string | null,
    type = "paragraph",
    parentId: string | null = null,
    openSlash = false,
  ): Promise<void> {
    if (!canEdit) return;
    if (suggestingRef.current) {
      const draftType = [
        "paragraph",
        "heading_1",
        "heading_2",
        "heading_3",
        "to_do",
        "bulleted_list_item",
        "numbered_list_item",
        "quote",
        "callout",
        "code",
        "divider",
      ].includes(type)
        ? type
        : "paragraph";
      setSuggestBlockDraft({ afterBlockId, parentId, type: draftType, text: "" });
      return;
    }
    try {
      const result = await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
        type,
        ...(afterBlockId ? { afterBlockId } : {}),
        ...(parentId ? { parentId } : {}),
        richText: [],
      });
      setDetail((current) => (current ? { ...current, blocks: [...current.blocks, result.block] } : current));
      await refreshBlocks();
      setActiveBlockId(result.block.id);
      window.setTimeout(() => {
        const element = editableRefs.current.get(result.block.id);
        if (!element) return;
        element.focus();
        if (openSlash) {
          const rect = element.getBoundingClientRect();
          setSlash({
            blockId: result.block.id,
            query: "",
            x: Math.min(rect.left, window.innerWidth - 360),
            y: Math.min(rect.bottom + 4, window.innerHeight - 360),
          });
        }
      }, 30);
    } catch (caught) {
      if (!navigator.onLine) {
        const tempId = `tmp-${Date.now()}`;
        const tempBlock: Block = {
          id: tempId,
          pageId: props.pageId,
          parentId,

          type,
          content: {},
          richText: [],
          position: "zz",
          version: 1,
          syncedFromBlockId: null,
        };
        setDetail((current) => (current ? { ...current, blocks: [...current.blocks, tempBlock] } : current));
        queueOperation({
          opId: makeOpId(),
          kind: "insert",
          type,
          ...(afterBlockId ? { afterBlockId } : {}),
          ...(parentId ? { parentId } : {}),
        });
      } else notify(errorMessage(caught), "error");
    }
  }

  async function updateBlock(
    block: Block,
    patch: {
      richText?: RichTextSpan[];
      content?: Record<string, unknown>;
      type?: string;
      archived?: boolean;
    },
  ): Promise<void> {
    if (!canEdit) return;
    if (suggestingRef.current) {
      if (block.id.startsWith("tmp-")) return;
      const proposed: SuggestionPayload = {};
      if (patch.type && patch.type !== block.type) proposed.type = patch.type;
      if (patch.content) {
        const mergedContent = { ...(block.content ?? {}), ...patch.content };
        if (JSON.stringify(mergedContent) !== JSON.stringify(block.content ?? {})) proposed.content = mergedContent;
      }
      if (patch.richText && JSON.stringify(patch.richText) !== JSON.stringify(block.richText ?? [])) {
        proposed.richText = patch.richText;
      }
      if (Object.keys(proposed).length === 0) return;
      if (!navigator.onLine) {
        notify("Suggestions need a connection. Reconnect and try again.", "error");
        return;
      }
      try {
        await api.post(`/api/pages/${props.pageId}/suggestions`, { blockId: block.id, proposed });
        notify("Suggestion submitted for review.");
        const element = editableRefs.current.get(block.id);
        if (element) {
          element.innerHTML = richTextToEditableHtml(block.richText ?? [], blockText(block), dateFormat);
        }
        await loadSuggestions();
        await refreshBlocks();
      } catch (caught) {
        notify(errorMessage(caught), "error");
        const element = editableRefs.current.get(block.id);
        if (element) {
          element.innerHTML = richTextToEditableHtml(block.richText ?? [], blockText(block), dateFormat);
        }
      }
      return;
    }
    const seq = (blockPatchSeqRef.current.get(block.id) ?? 0) + 1;
    blockPatchSeqRef.current.set(block.id, seq);
    setDetail((current) =>
      current
        ? {
            ...current,
            blocks: replaceBlockInTree(current.blocks, block.id, (existing) => ({
              ...existing,
              ...(patch.type ? { type: patch.type } : {}),
              ...(patch.content ? { content: { ...existing.content, ...patch.content } } : {}),
              ...(patch.richText ? { richText: patch.richText } : {}),
              version: existing.version + 1,
            })),
          }
        : current,
    );
    if (!navigator.onLine || block.id.startsWith("tmp-")) {
      queueOperation({ opId: makeOpId(), kind: "update", blockId: block.id, ...patch });
      return;
    }
    const previous = blockPatchChainsRef.current.get(block.id) ?? Promise.resolve();
    const task = previous
      .catch(() => undefined)
      .then(async () => {
        setSaveState("saving");
        const version = blockVersionsRef.current.get(block.id) ?? block.version;
        try {
          const result = await api.patch<{ block: Block }>(`/api/blocks/${block.id}`, {
            ...patch,
            version,
          });
          blockVersionsRef.current.set(block.id, result.block.version);
          const isLatest = blockPatchSeqRef.current.get(block.id) === seq;
          setDetail((current) =>
            current
              ? {
                  ...current,
                  blocks: replaceBlockInTree(current.blocks, block.id, (existing) =>
                    isLatest
                      ? {
                          ...result.block,
                          ...(existing.children ? { children: existing.children } : {}),
                        }
                      : { ...existing, version: Math.max(existing.version, result.block.version) },
                  ),
                }
              : current,
          );
          markSaved();
        } catch (caught) {
          setSaveState(navigator.onLine ? "idle" : "offline");
          blockVersionsRef.current.delete(block.id);
          notify(errorMessage(caught), "error");
          void refreshBlocks();
        }
      });
    blockPatchChainsRef.current.set(block.id, task);
    await task;
  }

  function pageAsPlainText(): string {
    const body = flat
      .map((item) => blockText(item.block))
      .filter(Boolean)
      .join("\n");
    return `${title}\n\n${body}`;
  }

  function openAiPanel(tab: "ask" | "write" = "ask", blockIdOverride?: string | null) {
    const selected = window.getSelection()?.toString().trim() ?? "";
    const lastId = lastBlockIdRef.current;
    const fallbackId = flat[flat.length - 1]?.block.id ?? null;
    const blockId = blockIdOverride ?? activeBlockId ?? lastId ?? fallbackId;
    const block = blockId ? flat.find((item) => item.block.id === blockId)?.block : null;
    const blockValue = block ? blockText(block) : "";
    setAiContext({
      blockId,
      text: selected || blockValue || pageAsPlainText(),
      tab,
      instruction: "",
    });
    setPanel("ai");
  }

  function openInlineAiForBlock(
    blockIdOverride?: string | null,
    options: { allowEmpty?: boolean; prompt?: string } = {},
  ) {
    const blockId =
      blockIdOverride ?? activeBlockId ?? lastBlockIdRef.current ?? flat[flat.length - 1]?.block.id ?? null;
    if (!blockId) return;
    const block = flat.find((item) => item.block.id === blockId)?.block ?? null;
    const element = editableRefs.current.get(blockId);
    const text = element ? editablePlainText(element) : block ? blockText(block) : "";
    if (!text.trim() && !options.allowEmpty) {
      notify("Write something first, then edit with AI.");
      return;
    }
    const rect = element?.getBoundingClientRect();
    const info: SelectionMenuState = {
      blockId,
      text,
      start: 0,
      end: text.length,
      left: rect?.left ?? 16,
      top: rect?.top ?? 120,
      bottom: rect?.bottom ?? 160,
      width: rect?.width ?? 300,
    };
    selectionMenuRef.current = info;
    setSelectionMenu(info);
    setSelectionMode("ai");
    selectionModeRef.current = "ai";
    setSelectionTurnOpen(false);
    setSelectionColorOpen(false);
    setSelectionHighlightOpen(false);
    setSelectionAiPrompt(options.prompt ?? "");
  }

  function openAiFromSlash() {
    if (!slash) return;
    const { blockId, query } = slash;
    const instruction = query.replace(/^(?:ask|ai)\s*/i, "").trim();
    const block = flat.find((item) => item.block.id === blockId)?.block ?? null;
    const element = editableRefs.current.get(blockId);
    if (element && editablePlainText(element).trim().startsWith("/")) {
      element.innerText = "";
      syncLocalBlockText(blockId, "");
      if (block) void updateBlock(block, { richText: [] });
    }
    setSlash(null);
    window.setTimeout(() => openInlineAiForBlock(blockId, { allowEmpty: true, prompt: instruction }), 0);
  }

  async function applyAiResult(text: string, mode: "replace" | "insert", targetBlockId: string | null) {
    if (suggestingRef.current) {
      notify("Turn off Suggesting to insert AI blocks.");
      return;
    }
    const parsed = markdownToBlocks(text);
    const items = parsed.length > 0 ? parsed : [{ type: "paragraph", richText: text ? [{ text }] : [], content: {} }];
    try {
      let anchorId = targetBlockId ?? flat[flat.length - 1]?.block.id ?? null;
      let startIndex = 0;
      if (mode === "replace" && anchorId) {
        const target = flat.find((item) => item.block.id === anchorId)?.block;
        const first = items[0];
        if (target && first) {
          await updateBlock(target, {
            type: first.type,
            richText: first.richText ?? [],
            content: first.content ?? {},
          });
          startIndex = 1;
        }
      }
      for (const item of items.slice(startIndex)) {
        const created = await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
          type: item.type,
          richText: item.richText ?? [],
          content: item.content ?? {},
          ...(anchorId ? { afterBlockId: anchorId } : {}),
        });
        anchorId = created.block.id;
      }
      await refreshBlocks();
      const inserted = Math.max(0, items.length - startIndex);
      if (mode === "replace") {
        notify(inserted > 0 ? `AI result applied (${inserted + 1} blocks).` : "AI result applied to the block.");
      } else {
        notify(`Inserted ${Math.max(1, inserted)} block(s) from AI.`);
      }
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function deleteBlock(block: Block): Promise<void> {
    if (!canEdit) return;
    if (suggestingRef.current) {
      if (block.id.startsWith("tmp-")) return;
      const submitted = await proposeSuggestion({ action: "delete", blockId: block.id, proposed: {} });
      if (submitted) setBlockMenu(null);
      return;
    }
    setDetail((current) => (current ? { ...current, blocks: removeBlockFromTree(current.blocks, block.id) } : current));
    if (!navigator.onLine || block.id.startsWith("tmp-")) {
      queueOperation({ opId: makeOpId(), kind: "delete", blockId: block.id });
      return;
    }
    try {
      await api.delete(`/api/blocks/${block.id}`);
    } catch (caught) {
      notify(errorMessage(caught), "error");
      void refreshBlocks();
    }
  }

  function deleteMultiBlockSelection(): boolean {
    if (!canEdit || locked) return false;
    if (suggestingRef.current) {
      notify("Turn off Suggesting to merge or delete multiple blocks at once.");
      return true;
    }
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
    const range = selection.getRangeAt(0);
    const startEditable = editableFromSelectionNode(range.startContainer);
    const endEditable = editableFromSelectionNode(range.endContainer);
    if (!startEditable || !endEditable || startEditable === endEditable) return false;
    const startId = startEditable.dataset.blockId;
    const endId = endEditable.dataset.blockId;
    if (!startId || !endId || startId === endId) return false;
    const editables = Array.from(document.querySelectorAll<HTMLElement>(".block-editable[data-block-id]"));
    const startIndex = editables.indexOf(startEditable);
    const endIndex = editables.indexOf(endEditable);
    if (startIndex < 0 || endIndex < 0 || startIndex === endIndex) return false;
    const ordered =
      startIndex < endIndex
        ? editables.slice(startIndex, endIndex + 1)
        : editables.slice(endIndex, startIndex + 1).reverse();
    const startBlock = flat.find((item) => item.block.id === startId)?.block;
    if (!startBlock || startBlock.syncedFromBlockId) return false;
    const startSpans = domToRichText(startEditable);
    const endSpans = domToRichText(endEditable);
    const startTotal = spansPlainText(startSpans).length;
    const endTotal = spansPlainText(endSpans).length;
    const startOffset = Math.min(
      startTotal,
      Math.max(0, rangeOffsetWithin(startEditable, range.startContainer, range.startOffset)),
    );
    const endOffset = Math.min(
      endTotal,
      Math.max(0, rangeOffsetWithin(endEditable, range.endContainer, range.endOffset)),
    );
    const prefix = sliceRichTextSpans(startSpans, 0, startOffset);
    const suffix = sliceRichTextSpans(endSpans, endOffset, endTotal);
    const merged = mergeRichTextSpans([...prefix.map(cloneRichTextSpan), ...suffix.map(cloneRichTextSpan)]);
    const blocksToDelete = ordered
      .slice(1)
      .map((element) => element.dataset.blockId)
      .filter((id): id is string => Boolean(id))
      .map((id) => flat.find((item) => item.block.id === id)?.block)
      .filter((item): item is Block => Boolean(item));
    const caretOffset = spansPlainText(prefix).length;
    window.getSelection()?.removeAllRanges();
    void (async () => {
      await updateBlock(startBlock, { richText: merged });
      await Promise.all(blocksToDelete.map((item) => deleteBlock(item)));
      window.setTimeout(() => {
        const element = editableRefs.current.get(startBlock.id);
        if (!element) return;
        const mergedText = spansPlainText(merged);
        element.innerHTML = richTextToEditableHtml(merged, mergedText, dateFormat);
        syncLocalBlockText(startBlock.id, mergedText);
        element.focus();
        if (caretOffset <= 0 && !(element.textContent ?? "").replace(/\u200B/g, "")) {
          const nextRange = document.createRange();
          nextRange.selectNodeContents(element);
          nextRange.collapse(true);
          const nextSelection = window.getSelection();
          nextSelection?.removeAllRanges();
          nextSelection?.addRange(nextRange);
          return;
        }
        setSelectionOffsets(element, caretOffset, caretOffset);
      }, 60);
    })();
    return true;
  }

  async function moveBlock(block: Block, direction: -1 | 1): Promise<void> {
    const siblings = flat.filter((item) => item.block.parentId === block.parentId).map((item) => item.block);
    const index = siblings.findIndex((item) => item.id === block.id);
    const target = siblings[index + direction];
    if (!target) return;
    if (suggestingRef.current) {
      await proposeSuggestion({
        action: "move",
        blockId: block.id,
        proposed: {
          parentId: block.parentId ?? null,
          ...(direction < 0 ? { beforeBlockId: target.id } : { afterBlockId: target.id }),
        },
      });
      return;
    }
    try {
      await api.post(
        `/api/blocks/${block.id}/move`,
        direction < 0
          ? { parentId: block.parentId, beforeBlockId: target.id }
          : { parentId: block.parentId, afterBlockId: target.id },
      );
      await refreshBlocks();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  function previousSiblingBlock(block: Block): Block | null {
    const siblings = flat.filter((item) => item.block.parentId === block.parentId).map((item) => item.block);
    const index = siblings.findIndex((item) => item.id === block.id);
    return index > 0 ? (siblings[index - 1] ?? null) : null;
  }

  async function indentListItem(block: Block, previous: Block): Promise<void> {
    if (suggestingRef.current) {
      await proposeSuggestion({
        action: "move",
        blockId: block.id,
        proposed: { parentId: previous.id },
      });
      return;
    }
    try {
      await api.post(`/api/blocks/${block.id}/move`, { parentId: previous.id });
      await refreshBlocks();
      focusBlockSoon(block.id);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function outdentListItem(block: Block): Promise<void> {
    if (!block.parentId) return;
    const parent = flat.find((item) => item.block.id === block.parentId)?.block;
    if (!parent || ["column", "tab", "column_list", "table"].includes(parent.type)) return;
    if (suggestingRef.current) {
      await proposeSuggestion({
        action: "move",
        blockId: block.id,
        proposed: { parentId: parent.parentId ?? null, afterBlockId: parent.id },
      });
      return;
    }
    try {
      await api.post(`/api/blocks/${block.id}/move`, {
        parentId: parent.parentId ?? null,
        afterBlockId: parent.id,
      });
      await refreshBlocks();
      focusBlockSoon(block.id);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  function isBlockAncestor(ancestorId: string, candidateId: string): boolean {
    let current = flat.find((item) => item.block.id === candidateId)?.block;
    const seen = new Set<string>();
    while (current?.parentId && !seen.has(current.parentId)) {
      if (current.parentId === ancestorId) return true;
      seen.add(current.parentId);
      current = flat.find((item) => item.block.id === current!.parentId)?.block;
    }
    return false;
  }

  function resetBlockDrag() {
    dragSourceRef.current = null;
    setDraggedBlockId(null);
    setDropTarget(null);
  }

  function dropTargetFor(draggedId: string, targetId: string, position: BlockDropPosition) {
    if (draggedId === targetId) return null;
    if (!flat.some((item) => item.block.id === targetId)) return null;
    if (isBlockAncestor(draggedId, targetId)) return null;
    return { blockId: targetId, position };
  }

  function updateDropTarget(blockId: string, position: BlockDropPosition) {
    const source = dragSourceRef.current;
    if (!source) return;
    const next = dropTargetFor(source, blockId, position);
    if (!next) {
      setDropTarget(null);
      return;
    }
    setDropTarget((current) =>
      current?.blockId === next.blockId && current.position === next.position ? current : next,
    );
  }

  function findDropTargetAtPoint(clientY: number): { blockId: string; position: BlockDropPosition } | null {
    const container = blockListRef.current;
    if (!container) return null;
    const rows = Array.from(container.querySelectorAll<HTMLElement>(".block-row[data-block-id]"));
    let nearest: HTMLElement | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const row of rows) {
      if (row.classList.contains("dragging")) continue;
      const rect = row.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) {
        return {
          blockId: row.dataset.blockId ?? "",
          position: clientY < rect.top + rect.height / 2 ? "before" : "after",
        };
      }
      const distance = clientY < rect.top ? rect.top - clientY : clientY - rect.bottom;
      if (distance < nearestDistance) {
        nearest = row;
        nearestDistance = distance;
      }
    }
    if (!nearest) return null;
    const rect = nearest.getBoundingClientRect();
    return {
      blockId: nearest.dataset.blockId ?? "",
      position: clientY < rect.top + rect.height / 2 ? "before" : "after",
    };
  }

  async function moveBlockRelative(draggedId: string, targetId: string, position: BlockDropPosition): Promise<void> {
    const target = flat.find((item) => item.block.id === targetId)?.block;
    if (!target || !dropTargetFor(draggedId, targetId, position)) return;
    if (suggestingRef.current) {
      await proposeSuggestion({
        action: "move",
        blockId: draggedId,
        proposed: {
          parentId: target.parentId ?? null,
          ...(position === "before" ? { beforeBlockId: target.id } : { afterBlockId: target.id }),
        },
      });
      return;
    }
    try {
      await api.post(`/api/blocks/${draggedId}/move`, {
        parentId: target.parentId ?? null,
        ...(position === "before" ? { beforeBlockId: target.id } : { afterBlockId: target.id }),
      });
      await refreshBlocks();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function duplicateBlock(block: Block): Promise<void> {
    if (suggestingRef.current) {
      if ((block.children?.length ?? 0) > 0 || block.type === "synced_block") {
        notify("Turn off Suggesting to duplicate a block with children or synced content.", "error");
        return;
      }
      await proposeSuggestion({
        action: "create",
        proposed: {
          type: block.type,
          content: block.content ?? {},
          richText: block.richText ?? [],
          afterBlockId: block.id,
          parentId: block.parentId ?? null,
        },
      });
      setBlockMenu(null);
      return;
    }
    try {
      await api.post(`/api/blocks/${block.id}/duplicate`, {});
      await refreshBlocks();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function syncDuplicateBlock(block: Block): Promise<void> {
    if (suggestingRef.current) {
      notify("Turn off Suggesting to add a synced copy.");
      return;
    }
    const sourceId = block.syncedFromBlockId ?? block.id;
    try {
      await api.post(`/api/pages/${props.pageId}/blocks`, {
        type: block.type,
        syncedFromBlockId: sourceId,
        ...(block.id ? { afterBlockId: block.id } : {}),
        ...(block.parentId ? { parentId: block.parentId } : {}),
      });
      await refreshBlocks();
      notify("Synced block created.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function unsyncBlock(block: Block): Promise<void> {
    if (suggestingRef.current) {
      notify("Turn off Suggesting to unsync blocks.");
      return;
    }
    try {
      await api.post(`/api/blocks/${block.id}/unsync`, {});
      setBlockMenu(null);
      await refreshBlocks();
      notify("Block unsynced.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function selectSlashCommand(command: SlashCommand) {
    if (!slash) return;
    if (suggestingRef.current) {
      notify("Turn off Suggesting to add blocks.");
      setSlash(null);
      return;
    }
    const current = flat.find((item) => item.block.id === slash.blockId)?.block;
    const queryLength = slash.query.length;
    setSlash(null);
    if (!current) return;
    const element = editableRefs.current.get(current.id);
    try {
      if (command.blockType === "child_database") {
        if (element) element.innerText = "";
        const viewType = command.viewType ?? "table";
        const viewLabel = command.label.replace(/ view$/i, "").trim() || "Table";
        const created = await api.post<{ database: DatabaseBundle & { pageId?: string | null } }>(
          `/api/workspaces/${props.workspaceId}/databases`,
          {
            name: "Untitled database",
            parentPageId: props.pageId,
            properties: [
              { name: "Name", type: "title" },
              { name: "Status", type: "status", config: { options: ["To do", "In progress", "Done"] } },
              { name: "Date", type: "date" },
              { name: "Location", type: "place" },
            ],
            ...(viewType !== "table"
              ? {
                  views: [
                    {
                      type: viewType,
                      name: viewLabel,
                      ...(viewType === "dashboard"
                        ? {
                            config: {
                              widgets: [{ id: "w1", type: "count", title: "Total", aggregate: "count" }],
                            },
                          }
                        : {}),
                    },
                  ],
                }
              : {}),
          },
        );
        const createdDb = created.database;
        const source = createdDb.dataSources[0];
        const view =
          createdDb.views.find((item) => item.type === viewType && item.name === viewLabel) ??
          createdDb.views.find((item) => item.type === viewType) ??
          createdDb.views[0];
        await updateBlock(current, {
          type: "child_database",
          richText: [],
          content: {
            databaseId: createdDb.database.id,
            dataSourceId: source?.id ?? null,
            viewId: view?.id ?? null,
            title: createdDb.database.name,
          },
        });
        await refreshBlocks();
        props.onPagesChanged();
        return;
      }
      if (command.blockType === "tab") {
        if (element) element.innerText = "";
        const turned = await api.post<{ block: Block }>(`/api/blocks/${current.id}/turn-into`, {
          type: "tab",
        });
        blockVersionsRef.current.set(current.id, turned.block.version);
        await updateBlock(turned.block, { content: { tabs: ["Tab 1", "Tab 2"] } });
        const firstTab = await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
          type: "tab",
          parentId: current.id,
          richText: [],
        });
        const secondTab = await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
          type: "tab",
          parentId: current.id,
          richText: [],
        });
        const firstParagraph = await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
          type: "paragraph",
          parentId: firstTab.block.id,
          richText: [],
        });
        await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
          type: "paragraph",
          parentId: secondTab.block.id,
          richText: [],
        });
        await refreshBlocks();
        focusBlockSoon(firstParagraph.block.id);
        return;
      }
      if (command.blockType === "column_list") {
        if (element) element.innerText = "";
        const turned = await api.post<{ block: Block }>(`/api/blocks/${current.id}/turn-into`, {
          type: "column_list",
        });
        blockVersionsRef.current.set(current.id, turned.block.version);
        const firstColumn = await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
          type: "column",
          parentId: current.id,
          richText: [],
        });
        const secondColumn = await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
          type: "column",
          parentId: current.id,
          richText: [],
        });
        const firstParagraph = await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
          type: "paragraph",
          parentId: firstColumn.block.id,
          richText: [],
        });
        await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
          type: "paragraph",
          parentId: secondColumn.block.id,
          richText: [],
        });
        await refreshBlocks();
        focusBlockSoon(firstParagraph.block.id);
        return;
      }
      if (command.blockType === "synced_block") {
        if (element) element.innerText = "";
        const turned = await api.post<{ block: Block }>(`/api/blocks/${current.id}/turn-into`, {
          type: "synced_block",
        });
        blockVersionsRef.current.set(current.id, turned.block.version);
        setDetail((detailState) =>
          detailState
            ? { ...detailState, blocks: replaceBlockInTree(detailState.blocks, current.id, () => turned.block) }
            : detailState,
        );
        focusBlockSoon(current.id);
        return;
      }
      if (command.blockType === "child_page") {
        if (element) element.innerText = "";
        const created = await api.post<{ page: PageSummary }>(`/api/workspaces/${props.workspaceId}/pages`, {
          title: "Untitled",
          parentType: "page",
          parentId: props.pageId,
        });
        await updateBlock(current, {
          type: "child_page",
          richText: [],
          content: { pageId: created.page.id, title: created.page.title || "Untitled" },
        });
        props.onPagesChanged();
        return;
      }
      if (
        blockText(current).trim() === "" ||
        blockText(current).trim() === `/${slash.query}` ||
        blockText(current).length <= queryLength + 1
      ) {
        // Clear the "/..." text from the DOM before transforming the block; the server response
        // has empty richText and React would not rewrite innerHTML because it is unchanged.
        if (element) element.innerText = "";
        const result = await api.post<{ block: Block }>(`/api/blocks/${current.id}/turn-into`, {
          type: command.blockType,
        });
        blockVersionsRef.current.set(current.id, result.block.version);
        setDetail((detailState) =>
          detailState
            ? { ...detailState, blocks: replaceBlockInTree(detailState.blocks, current.id, () => result.block) }
            : detailState,
        );
        window.setTimeout(() => editableRefs.current.get(current.id)?.focus(), 30);
      } else {
        const cleaned = blockText(current)
          .replace(/\/\S*$/, "")
          .trim();
        if (element) element.innerText = cleaned;
        await updateBlock(current, { richText: cleaned ? [{ text: cleaned }] : [] });
        await addBlock(current.id, command.blockType, current.parentId ?? null);
      }
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function uploadMedia(block: Block, file: File, onProgress?: (progress: UploadProgressState) => void) {
    try {
      const result = await uploadWorkspaceFile(props.workspaceId, file, { onProgress });
      await updateBlock(block, {
        content: { fileId: result.file.id, url: result.file.downloadUrl, caption: file.name },
      });
      notify("File uploaded.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
      throw caught;
    }
  }

  function focusBlockSoon(blockId: string) {
    window.setTimeout(() => {
      const element = editableRefs.current.get(blockId);
      if (!element) return;
      element.focus();
      placeCaretAtEnd(element);
    }, 50);
  }

  function onEditableKeyDown(event: ReactKeyboardEvent<HTMLDivElement>, block: Block) {
    const element = editableRefs.current.get(block.id);
    const currentText = element ? editablePlainText(element) : "";
    if (event.key === "Escape" && pageMention?.blockId === block.id) {
      event.preventDefault();
      setPageMention(null);
      return;
    }
    if (
      event.key === "Tab" &&
      canEdit &&
      (block.type === "bulleted_list_item" || block.type === "numbered_list_item" || block.type === "to_do")
    ) {
      const shiftTab = event.shiftKey;
      const previous = shiftTab ? null : previousSiblingBlock(block);
      const parent = shiftTab && block.parentId ? flat.find((item) => item.block.id === block.parentId)?.block : null;
      if (shiftTab) {
        if (!parent || ["column", "tab", "column_list", "table"].includes(parent.type)) return;
      } else if (!previous) {
        return;
      }
      event.preventDefault();
      void persistEditableText(block).then(async () => {
        if (shiftTab) await outdentListItem(block);
        else if (previous) await indentListItem(block, previous);
      });
      return;
    }
    if (suggestingRef.current) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        const nextType = ["numbered_list_item", "bulleted_list_item", "to_do"].includes(block.type)
          ? block.type
          : "paragraph";
        void addBlock(block.id, nextType, block.parentId ?? null);
        return;
      }
      if (
        event.key === "Backspace" &&
        !event.nativeEvent.isComposing &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !currentText &&
        !block.children?.length
      ) {
        event.preventDefault();
        void deleteBlock(block);
        return;
      }
      if (event.key === "Escape") {
        setSlash(null);
        setActiveBlockId(null);
      }
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (slash && slash.blockId === block.id) return;
      if (
        canEdit &&
        (block.type === "numbered_list_item" || block.type === "bulleted_list_item" || block.type === "to_do")
      ) {
        if (!currentText.trim()) {
          void updateBlock(block, { type: "paragraph", richText: [], content: {} });
          return;
        }
        void addBlock(block.id, block.type, block.parentId ?? null);
        return;
      }
      if (canEdit && block.type === "toggle") {
        setCollapsed((current) => (current[block.id] ? { ...current, [block.id]: false } : current));
        void addBlock(null, "paragraph", block.id);
        return;
      }
      if (canEdit && block.type === "paragraph") {
        const trimmed = currentText.trim();
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
          if (element) element.innerText = "";
          void updateBlock(block, { type: "divider", richText: [], content: {} }).then(() =>
            addBlock(block.id, "paragraph", block.parentId ?? null),
          );
          return;
        }
        const fence = /^```([A-Za-z0-9_+#.-]*)$/.exec(trimmed);
        if (fence) {
          if (element) element.innerText = "";
          void updateBlock(block, {
            type: "code",
            richText: [],
            content: { language: fence[1] || "plain text" },
          });
          focusBlockSoon(block.id);
          return;
        }
        const image = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
        if (image && isSafeUrl(image[2]!)) {
          if (element) element.innerText = "";
          void updateBlock(block, {
            type: "image",
            richText: [],
            content: { url: image[2], caption: image[1] ?? "" },
          }).then(() => addBlock(block.id, "paragraph", block.parentId ?? null));
          return;
        }
        const equation = /^\$\$([\s\S]+)\$\$$/.exec(trimmed);
        if (equation) {
          if (element) element.innerText = "";
          void updateBlock(block, {
            type: "equation",
            richText: [],
            content: { expression: equation[1] ?? "" },
          }).then(() => addBlock(block.id, "paragraph", block.parentId ?? null));
          return;
        }
      }
      void addBlock(block.id, "paragraph", block.parentId ?? null);
    }
    const hasLiveText = element
      ? (element.textContent ?? "").replace(/\u200B/g, "").length > 0
      : blockText(block).length > 0;
    if (
      event.key === "Backspace" &&
      !event.nativeEvent.isComposing &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !hasLiveText &&
      !block.children?.length
    ) {
      event.preventDefault();
      if (block.type === "bulleted_list_item" || block.type === "numbered_list_item" || block.type === "to_do") {
        void updateBlock(block, { type: "paragraph", richText: [], content: {} });
        return;
      }
      const index = flat.findIndex((item) => item.block.id === block.id);
      const previous = index > 0 ? flat[index - 1]?.block : null;
      void deleteBlock(block).then(() => {
        if (previous) editableRefs.current.get(previous.id)?.focus();
      });
    }
    if (event.key === "Escape") {
      setSlash(null);
      setActiveBlockId(null);
    }
  }

  function convertInlineMarkdown(element: HTMLElement, block: Block): boolean {
    if (!canEdit || block.type === "code" || block.type === "equation") return false;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let last: Text | null = null;
    let node = walker.nextNode();
    while (node) {
      if ((node.textContent ?? "").length > 0) last = node as Text;
      node = walker.nextNode();
    }
    if (!last) return false;
    const value = last.textContent ?? "";
    const match = INLINE_MARKDOWN_END.exec(value);
    if (!match || match.index === undefined) return false;
    const token = match[0];
    const spans = parseInlineMarkdown(token);
    const hasFormatting = spans.some(
      (span) => (span.annotations && Object.keys(span.annotations).length > 0) || Boolean(span.link?.url),
    );
    if (!hasFormatting) return false;
    const template = document.createElement("template");
    template.innerHTML = richTextToEditableHtml(spans, token, dateFormat);
    const fragment = template.content;
    const parent = last.parentNode;
    if (!parent) return false;
    const before = value.slice(0, match.index);
    const insertedNodes = Array.from(fragment.childNodes);
    const lastInserted = insertedNodes[insertedNodes.length - 1] ?? null;
    if (before) {
      last.textContent = before;
      parent.insertBefore(fragment, last.nextSibling);
    } else {
      parent.replaceChild(fragment, last);
    }
    if (lastInserted) {
      const tail = document.createTextNode(ZERO_WIDTH);
      parent.insertBefore(tail, lastInserted.nextSibling);
      const selection = window.getSelection();
      const range = document.createRange();
      range.setStart(tail, 1);
      range.collapse(true);
      selection?.removeAllRanges();
      selection?.addRange(range);
    } else {
      placeCaretAtEnd(element);
    }
    const domSpans = domToRichText(element);
    syncLocalBlockText(block.id, spansPlainText(domSpans));
    void updateBlock(block, { richText: domSpans });
    return true;
  }

  function pageMentionEnabled(): boolean {
    return !suggestingRef.current;
  }

  function onEditableInput(block: Block) {
    const element = editableRefs.current.get(block.id);
    if (!element) return;
    if (suggestingRef.current) {
      setSlash(null);
      return;
    }
    const text = editablePlainText(element);
    if (
      canEdit &&
      (block.type === "paragraph" || block.type === "bulleted_list_item" || block.type === "numbered_list_item")
    ) {
      const shortcut = markdownBlockShortcut(text, block.type);
      if (shortcut) {
        const spans =
          shortcut.type === "code"
            ? shortcut.rest
              ? [{ text: shortcut.rest }]
              : []
            : parseInlineMarkdown(shortcut.rest);
        const plain = spansPlainText(spans);
        element.innerHTML = richTextToEditableHtml(spans, plain, dateFormat);
        placeCaretAtEnd(element);
        setSlash(null);
        syncLocalBlockText(block.id, plain);
        void updateBlock(block, { type: shortcut.type, richText: spans, content: shortcut.content });
        return;
      }
    }
    if (convertInlineMarkdown(element, block)) return;
    if (text.startsWith("/")) {
      const query = text.slice(1);
      if (!query.includes("\n")) {
        setPageMention(null);
        const rect = element.getBoundingClientRect();
        setSlash({
          blockId: block.id,
          query,
          x: Math.min(rect.left, window.innerWidth - 360),
          y: Math.min(rect.bottom + 4, window.innerHeight - 360),
        });
        return;
      }
    }
    setSlash(null);
    if (block.type !== "code" && block.type !== "equation" && pageMentionEnabled()) {
      const selection = window.getSelection();
      let caretOffset = text.length;
      if (selection && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        if (element.contains(range.startContainer)) {
          const beforeRange = document.createRange();
          beforeRange.selectNodeContents(element);
          beforeRange.setEnd(range.startContainer, range.startOffset);
          caretOffset = beforeRange.toString().replace(/\u200B/g, "").length;
        }
      }
      const before = text.slice(0, caretOffset);
      const mentionMatch = /(^|\s)@([^@\n]{0,60})$/.exec(before);
      if (mentionMatch) {
        const query = mentionMatch[2] ?? "";
        const start = caretOffset - query.length - 1;
        const rect = element.getBoundingClientRect();
        setPageMention({
          blockId: block.id,
          query,
          start,
          end: caretOffset,
          x: Math.min(rect.left, window.innerWidth - 340),
          y: Math.min(rect.bottom + 4, window.innerHeight - 300),
        });
      } else {
        setPageMention(null);
      }
    } else {
      setPageMention(null);
    }
    // Sync the block text to Y.Text (CRDT) in real time; relational persistence
    // is still confirmed on blur/offline queue.
    syncLocalBlockText(block.id, text);
  }

  async function persistEditableText(block: Block): Promise<void> {
    const element = editableRefs.current.get(block.id);
    if (!element || !canEdit) return;
    let spans = domToRichText(element);
    let text = spansPlainText(spans);
    if (!text) text = editablePlainText(element);
    if (!text) {
      spans = [];
    } else if (spans.length === 0) {
      spans = [{ text }];
    }
    const hasInlineSyntax =
      (block.type !== "code" && block.type !== "equation" && INLINE_MARKDOWN_END.test(text)) ||
      /\*\*|__|~~|`[^`]+`|\[[^\]]+\]\([^)]+\)/.test(text);
    if (hasInlineSyntax && block.type !== "code" && block.type !== "equation") {
      const parsed = parseInlineMarkdown(text);
      const hasFormatting = parsed.some(
        (span) => (span.annotations && Object.keys(span.annotations).length > 0) || Boolean(span.link?.url),
      );
      if (hasFormatting) {
        spans = parsed;
        element.innerHTML = richTextToEditableHtml(spans, text, dateFormat);
      }
    }
    if (text.startsWith("/") && slash) return;
    if (block.id.startsWith("tmp-")) return;
    if (!suggestingRef.current) syncLocalBlockText(block.id, text);
    const nextRichText = text ? spans : [];
    if (blockText(block) === text && JSON.stringify(block.richText ?? []) === JSON.stringify(nextRichText)) return;
    await updateBlock(block, { richText: nextRichText }).then(() => {
      if (block.type === "synced_block") void refreshBlocks();
    });
  }

  function onEditableBlur(block: Block) {
    setActiveBlockId((current) => (current === block.id ? null : current));
    if (pageMention?.blockId === block.id) setPageMention(null);
    clearCursor();
    void persistEditableText(block);
  }

  function onEditablePaste(event: React.ClipboardEvent<HTMLDivElement>, block: Block) {
    if (!canEdit) return;
    if (suggestingRef.current) return;
    const pasted = event.clipboardData?.getData("text/plain") ?? "";
    const inlineOrPlain = /\n/.test(pasted)
      ? false
      : markdownToBlocks(pasted).length === 1
        ? markdownToBlocks(pasted)[0]?.type !== "paragraph"
        : false;
    if (block.type === "code" || block.type === "equation") return;
    const parsed = markdownToBlocks(pasted);
    const isMultiBlock = pasted.includes("\n") && parsed.length > 1;
    if (!isMultiBlock && !inlineOrPlain) return;
    event.preventDefault();
    if (!isMultiBlock) {
      const only = parsed[0];
      if (!only) return;
      const spans = only.richText ?? [];
      const element = editableRefs.current.get(block.id);
      if (element) {
        element.innerHTML = richTextToEditableHtml(spans, spansPlainText(spans), dateFormat);
        placeCaretAtEnd(element);
      }
      syncLocalBlockText(block.id, spansPlainText(spans));
      void updateBlock(block, {
        type: only.type,
        richText: spans,
        content: only.content ?? {},
      });
      return;
    }
    void (async () => {
      try {
        const [first, ...rest] = parsed;
        if (!first) return;
        const firstSpans = first.richText ?? [];
        const firstText = spansPlainText(firstSpans);
        const firstElement = editableRefs.current.get(block.id);
        if (firstElement) {
          firstElement.innerHTML = richTextToEditableHtml(firstSpans, firstText, dateFormat);
          syncLocalBlockText(block.id, firstText);
          placeCaretAtEnd(firstElement);
        }
        await updateBlock(block, {
          type: first.type,
          richText: firstSpans,
          content: first.content ?? {},
        });
        let afterId = block.id;
        for (const item of rest) {
          const created = await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
            type: item.type,
            richText: item.richText ?? [],
            content: item.content ?? {},
            afterBlockId: afterId,
          });
          afterId = created.block.id;
        }
        await refreshBlocks();
        notify(`Pasted ${parsed.length} Markdown blocks.`);
      } catch (caught) {
        notify(errorMessage(caught), "error");
      }
    })();
  }

  function insertMentionSpan(mentionSpan: RichTextSpan) {
    const active = pageMention;
    if (!active) return;
    const element = editableRefs.current.get(active.blockId);
    const block = flat.find((item) => item.block.id === active.blockId)?.block;
    if (!element || !block) return;
    const spans = domToRichText(element);
    const next = replaceRichTextRange(spans, active.start, active.end, [mentionSpan]);
    setPageMention(null);
    setSlash(null);
    setMentionDateOpen(false);
    element.innerHTML = richTextToEditableHtml(next, "", dateFormat);
    syncLocalBlockText(block.id, spansPlainText(next));
    element.focus();
    const nextOffset = active.start + mentionSpan.text.length;
    placeCaretAfterOffset(element, nextOffset);
    void updateBlock(block, { richText: next });
  }

  function insertPageMention(page: PageSummary) {
    const title = page.title?.trim() || "Untitled";
    insertMentionSpan({ text: `@${title}`, mention: { type: "page", id: page.id } });
  }

  function insertDateMention(dateValue: string) {
    const info = dateMentionInfo(dateValue, new Date(), dateFormat);
    if (!info.key) return;
    insertMentionSpan({ text: info.label, mention: { type: "date", date: info.key } });
  }

  function insertPersonMention(member: { userId: string; name: string }) {
    insertMentionSpan({ text: `@${member.name}`, mention: { type: "user", id: member.userId } });
  }

  function closeSelectionMenu() {
    selectionMenuRef.current = null;
    window.getSelection()?.removeAllRanges();
    setSelectionMenu(null);
    setSelectionTurnOpen(false);
    setSelectionColorOpen(false);
    setSelectionHighlightOpen(false);
    setSelectionMode("menu");
    selectionModeRef.current = "menu";
    setSelectionAiPrompt("");
  }

  function selectionTarget(info: SelectionMenuState | null = selectionMenuRef.current): {
    block: Block;
    element: HTMLDivElement;
    spans: RichTextSpan[];
  } | null {
    if (!info) return null;
    const block = flat.find((item) => item.block.id === info.blockId)?.block;
    const element = editableRefs.current.get(info.blockId);
    if (!block || !element) return null;
    const domSpans = domToRichText(element);
    const spans = domSpans.length > 0 ? domSpans : (block.richText ?? []);
    return { block, element, spans };
  }

  function resolveSelectionOffsets(spans: RichTextSpan[], info: SelectionMenuState): { start: number; end: number } {
    const full = spansPlainText(spans);
    let start = info.start;
    let end = info.end;
    if (full.slice(start, end) !== info.text) {
      const index = full.indexOf(info.text);
      if (index >= 0) {
        start = index;
        end = index + info.text.length;
      }
    }
    return { start, end };
  }

  function setSelectionOffsets(element: HTMLElement, start: number, end: number) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    let position = 0;
    let startNode: Node | null = null;
    let endNode: Node | null = null;
    let startOffset = 0;
    let endOffset = 0;
    while (node) {
      const length = node.textContent?.length ?? 0;
      if (!startNode && start <= position + length) {
        startNode = node;
        startOffset = start - position;
      }
      if (end <= position + length) {
        endNode = node;
        endOffset = end - position;
        break;
      }
      position += length;
      node = walker.nextNode();
    }
    if (!startNode || !endNode) return;
    const maxStart = Math.max(0, startNode.textContent?.length ?? 0);
    const maxEnd = Math.max(0, endNode.textContent?.length ?? 0);
    const range = document.createRange();
    range.setStart(startNode, Math.min(Math.max(0, startOffset), maxStart));
    range.setEnd(endNode, Math.min(Math.max(0, endOffset), maxEnd));
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  function placeCaretAfterOffset(element: HTMLElement, offset: number) {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    let position = 0;
    while (node) {
      const textNode = node as Text;
      const length = textNode.textContent?.length ?? 0;
      const mentionElement = textNode.parentElement?.closest<HTMLElement>('[contenteditable="false"]');
      if (mentionElement) {
        if (offset <= position + length) {
          let next = mentionElement.nextSibling;
          if (!next || next.nodeType !== Node.TEXT_NODE) {
            const spacer = document.createTextNode("\u200B");
            mentionElement.parentNode?.insertBefore(spacer, mentionElement.nextSibling);
            next = spacer;
          }
          range.setStart(next, 0);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          return;
        }
      } else if (offset <= position + length) {
        range.setStart(textNode, Math.max(0, Math.min(length, offset - position)));
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        return;
      }
      position += length;
      node = walker.nextNode();
    }
    range.selectNodeContents(element);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function commitSelectionSpans(
    block: Block,
    element: HTMLDivElement,
    spans: RichTextSpan[],
    restore?: { start: number; end: number; focus?: boolean },
  ) {
    element.innerHTML = richTextToEditableHtml(spans, "", dateFormat);
    if (!suggestingRef.current) syncLocalBlockText(block.id, spansPlainText(spans));
    void updateBlock(block, { richText: spans });
    if (restore) {
      if (restore.focus !== false) element.focus();
      setSelectionOffsets(element, restore.start, restore.end);
    }
  }

  function applyFormat(annotation: "bold" | "italic" | "underline" | "strikethrough" | "code") {
    const info = selectionMenuRef.current;
    if (!info) {
      notify("Select text in the block to format.");
      return;
    }
    const target = selectionTarget(info);
    if (!target) return;
    const { block, element, spans } = target;
    const { start, end } = resolveSelectionOffsets(spans, info);
    if (start === end) return;
    const active = selectionHasAnnotation(spans, start, end, annotation);
    const next = transformRichTextRange(spans, start, end, (span) => {
      if (active) return deleteAnnotation(span, annotation);
      span.annotations = { ...(span.annotations ?? {}), [annotation]: true };
      return span;
    });
    commitSelectionSpans(block, element, next, { start, end });
  }

  function applySelectionColor(color: TextColor) {
    const info = selectionMenuRef.current;
    if (!info) return;
    const target = selectionTarget(info);
    if (!target) return;
    const { block, element, spans } = target;
    const { start, end } = resolveSelectionOffsets(spans, info);
    const next = transformRichTextRange(spans, start, end, (span) => {
      if (color === "default") {
        if (span.annotations) {
          const annotations = { ...span.annotations };
          delete annotations.color;
          if (Object.keys(annotations).length === 0) delete span.annotations;
          else span.annotations = annotations;
        }
        return span;
      }
      span.annotations = { ...(span.annotations ?? {}), color };
      return span;
    });
    setSelectionColorOpen(false);
    setSelectionHighlightOpen(false);
    commitSelectionSpans(block, element, next, { start, end });
  }

  function applySelectionHighlight(color: TextColor) {
    const info = selectionMenuRef.current;
    if (!info) return;
    const target = selectionTarget(info);
    if (!target) return;
    const { block, element, spans } = target;
    const { start, end } = resolveSelectionOffsets(spans, info);
    const next = transformRichTextRange(spans, start, end, (span) => {
      if (color === "default") {
        if (span.annotations) {
          const annotations = { ...span.annotations };
          delete annotations.backgroundColor;
          if (Object.keys(annotations).length === 0) delete span.annotations;
          else span.annotations = annotations;
        }
        return span;
      }
      span.annotations = { ...(span.annotations ?? {}), backgroundColor: color };
      return span;
    });
    setSelectionHighlightOpen(false);
    commitSelectionSpans(block, element, next, { start, end });
  }

  function clearSelectionFormatting() {
    const info = selectionMenuRef.current;
    if (!info) return;
    const target = selectionTarget(info);
    if (!target) return;
    const { block, element, spans } = target;
    const { start, end } = resolveSelectionOffsets(spans, info);
    const next = transformRichTextRange(spans, start, end, (span) => {
      delete span.annotations;
      delete span.link;
      return span;
    });
    commitSelectionSpans(block, element, next, { start, end });
  }

  async function applySelectionLink() {
    const info = selectionMenuRef.current;
    if (!info) return;
    const target = selectionTarget(info);
    if (!target) return;
    const { block, element, spans } = target;
    const url = await prompt({
      title: "Link URL",
      label: "URL",
      defaultValue: "https://",
      confirmLabel: "Apply",
      placeholder: "https://example.com",
    });
    if (url === null) return;
    const trimmed = url.trim();
    if (trimmed && !isSafeUrl(trimmed)) {
      notify("Enter a valid URL.", "error");
      return;
    }
    const { start, end } = resolveSelectionOffsets(spans, info);
    const next = transformRichTextRange(spans, start, end, (span) => {
      if (trimmed) {
        span.link = { url: trimmed };
      } else {
        delete span.link;
      }
      return span;
    });
    commitSelectionSpans(block, element, next, { start, end });
    closeSelectionMenu();
  }

  function changeSelectionBlockType(type: string) {
    const info = selectionMenuRef.current;
    if (!info) return;
    const block = flat.find((item) => item.block.id === info.blockId)?.block;
    if (!block) return;
    closeSelectionMenu();
    void updateBlock(block, { type, content: {} });
  }

  async function runSelectionAi(action: string, instruction?: string) {
    const info = selectionMenuRef.current;
    if (!info || selectionAiBusy) return;
    const trimmedInstruction = instruction?.trim() ?? "";
    if (action === "custom" && !trimmedInstruction) return;
    setSelectionAiBusy(action);
    try {
      const response = await api.post<{ text: string }>(`/api/workspaces/${props.workspaceId}/ai/write`, {
        action,
        text: info.text,
        pageId: props.pageId,
        ...(action === "custom" ? { instruction: trimmedInstruction } : {}),
      });
      const result = response.text.trim();
      if (!result) throw new Error("AI returned an empty response.");
      const target = selectionTarget(info);
      if (!target) throw new Error("The selected text is no longer available.");
      const { block, element, spans } = target;
      const { start, end } = resolveSelectionOffsets(spans, info);
      const parsed = parseInlineMarkdown(result);
      const replacement = parsed.length > 0 ? parsed : [{ text: result }];
      const next = replaceRichTextRange(spans, start, end, replacement);
      closeSelectionMenu();
      element.focus();
      element.innerHTML = richTextToEditableHtml(next, "", dateFormat);
      if (!suggestingRef.current) syncLocalBlockText(block.id, spansPlainText(next));
      void updateBlock(block, { richText: next });
      if (!suggestingRef.current) {
        placeCaretAtEnd(element);
        notify("AI edit applied.");
      }
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSelectionAiBusy(null);
    }
  }

  function sendCursor(blockId: string) {
    lastBlockIdRef.current = blockId;
    cursorBlockRef.current = blockId;
    setActiveBlockId(blockId);
    awarenessRef.current?.setLocalStateField("cursor", { blockId });
    const socket = socketRef.current;
    if (socket && socket.readyState === 1) socket.send(JSON.stringify({ type: "presence.cursor", blockId }));
  }

  function clearCursor() {
    cursorBlockRef.current = null;
    awarenessRef.current?.setLocalStateField("cursor", null);
    const socket = socketRef.current;
    if (socket && socket.readyState === 1) socket.send(JSON.stringify({ type: "presence.cursor" }));
  }

  deleteMultiSelectionRef.current = deleteMultiBlockSelection;

  if (error)
    return (
      <div className="page-container">
        {errorStatus === 404 ? (
          <AccessRequestCard pageId={props.pageId} />
        ) : (
          <ErrorBanner message={error} onRetry={() => void load()} />
        )}
      </div>
    );
  if (!detail) return <LoadingBlock label="Loading page…" />;

  const font = String(detail.page.layout?.font ?? "sans");
  const smallText = Boolean(detail.page.layout?.smallText);
  const fullWidth = Boolean(detail.page.layout?.fullWidth);
  const outlineEnabled = detail.page.layout?.outline !== false;
  const pageDiscussionsEnabled = detail.page.layout?.pageDiscussions !== false;
  const inlineCommentsMode: "default" | "minimal" =
    detail.page.layout?.inlineComments === "minimal" ? "minimal" : "default";
  const locked = isLocked;
  const openSuggestionCount = suggestions.filter((item) => item.status === "open").length;
  const normalizedFont = font === "serif" || font === "mono" ? font : "sans";
  const currentFontLabel = PAGE_FONT_OPTIONS.find((option) => option.value === normalizedFont)?.label ?? "Default";
  const peersByBlock = new Map<string, Array<{ userId: string; name: string; color: string }>>();
  for (const peer of presence) {
    if (peer.userId === props.userId) continue;
    const cursorBlockId = peer.cursor?.blockId;
    if (!cursorBlockId) continue;
    const peers = peersByBlock.get(cursorBlockId) ?? [];
    if (!peers.some((item) => item.userId === peer.userId)) {
      peers.push({ userId: peer.userId, name: peer.name, color: peer.color });
    }
    peersByBlock.set(cursorBlockId, peers);
  }
  function isInsideTabContainer(blockId: string): boolean {
    let current = flat.find((item) => item.block.id === blockId)?.block;
    const visited = new Set<string>();
    while (current?.parentId && !visited.has(current.parentId)) {
      visited.add(current.parentId);
      const parent = flat.find((item) => item.block.id === current!.parentId)?.block;
      if (!parent) break;
      if (parent.type === "tab") return true;
      current = parent;
    }
    return false;
  }

  function renderBlockItem(block: Block, depth: number): ReactNode {
    return (
      <EditorBlock
        key={block.id}
        block={block}
        depth={depth}
        numberedIndex={numberedMarkers.get(block.id) ?? 1}
        editable={canEdit && !locked && !block.syncedFromBlockId}
        selected={activeBlockId === block.id}
        toolbar={
          activeBlockId === block.id &&
          canEdit &&
          !locked &&
          !isInsideTabContainer(block.id) &&
          !selectionMenu &&
          !hasTextSelection &&
          !pointerSelecting
            ? formattingToolbar
            : null
        }
        collapsed={Boolean(collapsed[block.id])}
        onToggleCollapse={() => setCollapsed((current) => ({ ...current, [block.id]: !current[block.id] }))}
        editableRef={(element) => {
          if (element) editableRefs.current.set(block.id, element);
          else editableRefs.current.delete(block.id);
        }}
        onFocus={() => sendCursor(block.id)}
        onKeyDown={(event) => onEditableKeyDown(event, block)}
        onInput={() => onEditableInput(block)}
        onPaste={(event) => onEditablePaste(event, block)}
        onBlur={() => onEditableBlur(block)}
        onUpdate={(patch) => updateBlock(block, patch)}
        onMove={(direction) => void moveBlock(block, direction)}
        onDuplicate={() => void duplicateBlock(block)}
        onSyncDuplicate={() => void syncDuplicateBlock(block)}
        onUnsync={() => void unsyncBlock(block)}
        collaborators={peersByBlock.get(block.id) ?? []}
        onDelete={() => {
          if (suggestingRef.current) {
            setBlockMenu(null);
            void deleteBlock(block);
          } else {
            setConfirmDelete(block.id);
          }
        }}
        canDelete={canEdit && !locked}
        onOpenMenu={() => setBlockMenu(blockMenu === block.id ? null : block.id)}
        onAddBelow={() => void addBlock(block.id, "paragraph", block.parentId ?? null, true)}
        menuOpen={blockMenu === block.id}
        tocHeadings={documentHeadings}
        breadcrumbItems={breadcrumbTrail.items}
        breadcrumbCurrentTitle={breadcrumbTrail.currentTitle}
        onTurnInto={(type) => {
          setBlockMenu(null);
          void updateBlock(block, { type, content: {} });
        }}
        onUpload={(file, onProgress) => uploadMedia(block, file, onProgress)}
        manageLayout={canEdit && !locked && !suggesting}
        workspaceId={props.workspaceId}
        dragging={draggedBlockId === block.id}
        blockDragActive={draggedBlockId !== null}
        dropPosition={dropTarget?.blockId === block.id ? dropTarget.position : null}
        onDragStart={() => {
          dragSourceRef.current = block.id;
          setDraggedBlockId(block.id);
          setDropTarget(null);
        }}
        onDragOver={(position) => updateDropTarget(block.id, position)}
        onDrop={(position) => {
          const source = dragSourceRef.current;
          resetBlockDrag();
          if (source) void moveBlockRelative(source, block.id, position);
        }}
        onDragEnd={resetBlockDrag}
        onRefresh={refreshBlocks}
        comments={blockCommentThreads.get(block.id) ?? []}
        inlineCommentsMode={inlineCommentsMode}
        onOpenComments={(blockId) => {
          setCommentFocusBlockId(blockId);
          setCommentAnchor(null);
          setPanel("comments");
        }}
        renderChildBlocks={(children, nextDepth) => children.map((child) => renderBlockItem(child, nextDepth))}
      />
    );
  }

  const formattingToolbar = (
    <div
      className={`editor-toolbar editor-toolbar-inline${toolbarBelow ? " is-below" : ""}`}
      role="toolbar"
      aria-label="Text formatting"
      onMouseDown={(event) => event.preventDefault()}
    >
      <button type="button" className="btn btn-sm btn-ghost" title="Bold" onClick={() => applyFormat("bold")}>
        <strong>B</strong>
      </button>
      <button type="button" className="btn btn-sm btn-ghost" title="Italic" onClick={() => applyFormat("italic")}>
        <em>I</em>
      </button>
      <button type="button" className="btn btn-sm btn-ghost" title="Underline" onClick={() => applyFormat("underline")}>
        <u>U</u>
      </button>
      <button
        type="button"
        className="btn btn-sm btn-ghost"
        title="Strikethrough"
        onClick={() => applyFormat("strikethrough")}
      >
        <s>S</s>
      </button>
      <button type="button" className="btn btn-sm btn-ghost" title="Inline code" onClick={() => applyFormat("code")}>
        {"</>"}
      </button>
      <button
        type="button"
        className="btn btn-sm btn-ghost"
        title="Edit with AI"
        aria-label="Edit with AI"
        onClick={() => openInlineAiForBlock()}
      >
        <Icon name="sparkles" size={13} />
      </button>
      <span className="small" style={{ marginLeft: "auto" }}>
        Tip: type “/” in a block to open commands
      </span>
    </div>
  );

  const selectionBlock = selectionMenu
    ? (flat.find((item) => item.block.id === selectionMenu.blockId)?.block ?? null)
    : null;
  const toolbarWidth = Math.min(316, window.innerWidth - 24);
  const selectionMenuLeft = selectionMenu
    ? Math.min(Math.max(selectionMenu.left - 4, 12), Math.max(12, window.innerWidth - toolbarWidth - 12))
    : 0;
  const toolbarSafeTop = 64;
  const naturalToolbarHeight = selectionToolbarHeight || 340;
  const spaceAbove = selectionMenu ? selectionMenu.top - 10 - toolbarSafeTop : 0;
  const spaceBelow = selectionMenu ? window.innerHeight - 12 - (selectionMenu.bottom + 10) : 0;
  const selectionMenuAbove = selectionMenu ? naturalToolbarHeight <= spaceAbove || spaceAbove >= spaceBelow : false;
  const selectionToolbarMaxHeight = selectionMenu
    ? Math.max(120, Math.min(naturalToolbarHeight, selectionMenuAbove ? spaceAbove : spaceBelow))
    : undefined;
  const selectionMenuTop = selectionMenu
    ? selectionMenuAbove
      ? selectionMenu.top - 10
      : selectionMenu.bottom + 10
    : 0;
  const selectionAiBelow = selectionMenu ? selectionMenu.bottom + 88 < window.innerHeight : true;
  const selectionAiTop = selectionMenu ? (selectionAiBelow ? selectionMenu.bottom + 8 : selectionMenu.top - 8) : 0;
  const selectionAiLeft = selectionMenu
    ? Math.min(Math.max(selectionMenu.left - 4, 12), Math.max(12, window.innerWidth - 388))
    : 0;
  const wikiInfo: WikiInfo | null = (() => {
    const raw = detail?.page.layout?.wiki;
    if (!raw || typeof raw !== "object") return null;
    const record = raw as Record<string, unknown>;
    if (
      typeof record.databaseId !== "string" ||
      typeof record.dataSourceId !== "string" ||
      typeof record.allPagesViewId !== "string" ||
      typeof record.ownedByViewId !== "string"
    ) {
      return null;
    }
    return {
      databaseId: record.databaseId,
      dataSourceId: record.dataSourceId,
      allPagesViewId: record.allPagesViewId,
      ownedByViewId: record.ownedByViewId,
    };
  })();

  return (
    <div
      className={`editor-page${fullWidth ? " editor-page-full" : ""}`}
      style={{
        maxWidth: fullWidth ? "1120px" : "760px",
        fontFamily:
          normalizedFont === "serif" ? "var(--font-serif)" : normalizedFont === "mono" ? "var(--font-mono)" : undefined,
        fontSize: smallText ? "0.9rem" : undefined,
      }}
    >
      {!online || queue.length > 0 ? (
        <div
          className="banner"
          role="status"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <span>
            <Icon name="wifi-off" size={15} />{" "}
            {online
              ? `${queue.length} pending change(s) in the offline queue.`
              : "You are offline. Changes will be queued locally."}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void syncQueue()}
            disabled={queue.length === 0 || !online}
          >
            {t("editor.sync")} ({queue.length})
          </button>
        </div>
      ) : null}
      {locked ? (
        <div className="banner" role="status">
          <Icon name="lock" size={14} /> {t("editor.locked")} - read-only. Use More actions to unlock.
        </div>
      ) : null}
      {outlineEnabled && tocHeadings.length > 1 ? (
        <nav className="page-toc-rail" aria-label="Page table of contents">
          {tocHeadings.map((heading) => (
            <button
              key={heading.id}
              type="button"
              aria-label={`Go to ${heading.text}`}
              title={heading.text}
              onClick={() => {
                const target = document.querySelector(`[data-block-id="${heading.id}"]`);
                target?.scrollIntoView({ behavior: "smooth", block: "center" });
              }}
            />
          ))}
        </nav>
      ) : null}
      {detail.page.cover ? (
        <div className="editor-cover-wrap">
          <div
            className="editor-cover"
            style={coverBackgroundStyleFor(detail.page.cover, detail.page.layout)}
            role="img"
            aria-label="Page cover"
          />
          {canEdit ? (
            <div className="editor-cover-actions">
              <button type="button" className="btn btn-sm editor-cover-action" onClick={() => setCoverPickerOpen(true)}>
                <Icon name="image" size={14} /> Change cover
              </button>
              <button type="button" className="btn btn-sm editor-cover-action" onClick={openCoverPosition}>
                <Icon name="sliders" size={14} /> Reposition
              </button>
              <button
                type="button"
                className="btn btn-sm editor-cover-action"
                onClick={() => void applyPageCover(null).catch(() => undefined)}
              >
                <Icon name="x" size={14} /> Remove
              </button>
            </div>
          ) : null}
        </div>
      ) : canEdit ? (
        <button
          type="button"
          className="btn btn-sm btn-ghost editor-cover-add"
          onClick={() => setCoverPickerOpen(true)}
        >
          <Icon name="image" size={14} /> Add cover
        </button>
      ) : null}

      <div className="page-meta-row">
        {saveState === "saving" ? (
          <span role="status" aria-live="polite">
            {t("editor.saving")}
          </span>
        ) : saveState === "offline" ? (
          <span role="status" aria-live="polite">
            {t("editor.offline")}
          </span>
        ) : saveState === "saved" ? (
          <span role="status" aria-live="polite" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Icon name="check" size={12} /> {t("editor.saved")}
          </span>
        ) : null}
        {wikiInfo ? (
          <span className="badge badge-muted wiki-badge">
            <Icon name="layout-template" size={12} /> Wiki
          </span>
        ) : null}
        {presence.filter((item) => item.userId !== props.userId).length > 0 ? (
          <div className="presence-stack" aria-label="People editing now">
            {presence
              .filter((item) => item.userId !== props.userId)
              .slice(0, 5)
              .map((item) => (
                <Avatar
                  key={item.userId}
                  name={item.name}
                  color={item.color}
                  icon={item.icon}
                  className="presence-avatar"
                  title={`${item.name} is on this page`}
                />
              ))}
          </div>
        ) : null}
      </div>

      <button
        type="button"
        className="page-icon-btn"
        aria-label="Change page icon"
        disabled={!canEdit}
        onClick={() => setIconPickerOpen(true)}
      >
        <PageIcon icon={detail.page.icon} size={44} />
      </button>
      <input
        className="page-title-input"
        aria-label="Page title"
        placeholder={t("editor.untitled")}
        value={title}
        readOnly={!canEdit}
        onChange={(event) => saveTitleSoon(event.target.value)}
        onBlur={() => {
          if (canEdit && title !== detail.page.title) void patchPage({ title });
        }}
      />
      <input
        className="page-description-input"
        aria-label="Page description"
        placeholder="Add a description..."
        value={description}
        readOnly={!canEdit}
        onChange={(event) => setDescription(event.target.value)}
        onBlur={() => {
          const current = typeof detail.page.layout?.description === "string" ? detail.page.layout.description : "";
          if (canEdit && description.trim() !== current) updatePageLayout({ description: description.trim() });
        }}
      />

      <div className="editor-actions">
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          aria-pressed={detail.page.isFavorite}
          onClick={async () => {
            try {
              const result = detail.page.isFavorite
                ? await api.delete<{ isFavorite: boolean }>(`/api/pages/${props.pageId}/favorite`)
                : await api.post<{ isFavorite: boolean }>(`/api/pages/${props.pageId}/favorite`, {});
              setDetail((current) =>
                current ? { ...current, page: { ...current.page, isFavorite: result.isFavorite } } : current,
              );
              props.onPagesChanged();
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          <Icon name={detail.page.isFavorite ? "star-filled" : "star"} size={14} />{" "}
          {detail.page.isFavorite ? "Favorited" : "Favorite"}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => {
            setCommentAnchor(null);
            setCommentFocusBlockId(null);
            setPanel("comments");
          }}
        >
          <Icon name="message-circle" size={14} /> {t("common.comments")}
        </button>
        {canEdit ? (
          <button
            type="button"
            className={`btn btn-sm ${suggesting ? "btn-primary" : "btn-ghost"}`}
            aria-pressed={suggesting}
            title="Suggest edits for review instead of applying them directly"
            onClick={() => toggleSuggesting(!suggesting)}
          >
            <Icon name="pencil" size={14} /> Suggesting
          </button>
        ) : null}
        {suggestions.length > 0 ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPanel("suggestions")}>
            <Icon name="check-circle" size={14} /> Suggestions{" "}
            <span className="badge badge-muted">
              {openSuggestionCount > 0 ? openSuggestionCount : suggestions.length}
            </span>
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          aria-label="Copy link"
          onClick={() => {
            void copyTextToClipboard(`${window.location.origin}/app/page/${props.pageId}`).then((copied) => {
              if (copied) notify("Link copied.");
              else notify("Could not copy link. Copy it from the address bar instead.", "error");
            });
          }}
        >
          <Icon name="link" size={14} /> Copy link
        </button>
        {detail.capabilities.canShare ? (
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setPanel("share")}>
            <Icon name="link" size={14} /> {t("common.share")}
          </button>
        ) : null}
        <div className="editor-more">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setMoreMenuMaxHeight(Math.max(220, Math.floor(window.innerHeight - rect.bottom - 24)));
              setMoreOpen((open) => !open);
            }}
          >
            <Icon name="more-horizontal" size={16} />
          </button>
          {moreOpen ? (
            <div
              className={`editor-more-menu${layoutOpen ? " layout-open" : ""}`}
              role="menu"
              aria-label="More page actions"
              style={moreMenuMaxHeight ? { maxHeight: moreMenuMaxHeight } : undefined}
            >
              <div className="menu-label">Page notifications</div>
              {(
                [
                  {
                    mode: "all" as const,
                    label: "All comments",
                    icon: "bell" as const,
                    toast: "You will be notified about all comments on this page.",
                  },
                  {
                    mode: "mentions" as const,
                    label: "Replies and mentions",
                    icon: "message-circle" as const,
                    toast: "You will be notified about replies and mentions on this page.",
                  },
                  {
                    mode: null,
                    label: "Off",
                    icon: "bell-off" as const,
                    toast: "Page notifications turned off.",
                  },
                ] as const
              ).map((option) => {
                const currentMode = detail.page.followMode ?? (detail.page.following ? "all" : null);
                const selected = currentMode === option.mode;
                return (
                  <button
                    key={option.mode ?? "off"}
                    type="button"
                    className="btn btn-sm btn-ghost"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={async () => {
                      setMoreOpen(false);
                      try {
                        if (option.mode) {
                          await api.post(`/api/pages/${props.pageId}/follow`, { mode: option.mode });
                        } else {
                          await api.delete(`/api/pages/${props.pageId}/follow`);
                        }
                        await load();
                        notify(option.toast);
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    <Icon name={option.icon} size={14} />
                    <span style={{ flex: 1 }}>{option.label}</span>
                    {selected ? <Icon name="check" size={14} /> : null}
                  </button>
                );
              })}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                disabled={copyingPageContents}
                onClick={async () => {
                  setMoreOpen(false);
                  if (copyingPageContents) return;
                  setCopyingPageContents(true);
                  try {
                    const markdown = await api.get<string>(
                      `/api/workspaces/${props.workspaceId}/export?pageId=${encodeURIComponent(props.pageId)}&format=markdown`,
                    );
                    const copied = await copyTextToClipboard(markdown);
                    if (copied) notify("Page contents copied as Markdown.");
                    else notify("Could not copy page contents. Use Export .markdown instead.", "error");
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  } finally {
                    setCopyingPageContents(false);
                  }
                }}
              >
                <Icon name="copy" size={14} /> {copyingPageContents ? "Copying page contents..." : "Copy page contents"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  setPanel("suggestions");
                }}
              >
                <Icon name="pencil" size={14} /> Suggestions ({openSuggestionCount})
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  setPanel("backlinks");
                }}
              >
                <Icon name="link" size={14} /> Backlinks ({detail.backlinksCount})
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  setPanel("history");
                }}
              >
                <Icon name="history" size={14} /> {t("common.history")}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  setPanel("insights");
                }}
              >
                <Icon name="trending-up" size={14} /> Updates and metrics
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  setPageAiPrompt(null);
                  setPageAiOpen(true);
                }}
              >
                <Icon name="sparkles" size={14} /> Edit with AI
              </button>
              <div className="menu-label">Use with AI</div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                disabled={aiActionBusy !== null}
                onClick={() => void openAiSkillFromPage()}
              >
                <Icon name="lightbulb" size={14} /> Use as AI skill
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                disabled={aiActionBusy !== null}
                onClick={() => void openAiAgentFromPage()}
              >
                <Icon name="bot" size={14} /> Use as agent instructions
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                disabled={aiActionBusy !== null}
                onClick={() => void applyPageAsMeetingInstructions()}
              >
                <Icon name="video" size={14} /> Use as meeting AI instructions
              </button>
              {canEdit && !locked ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    setTranslateOpen(true);
                  }}
                >
                  <Icon name="globe" size={14} /> Translate page
                </button>
              ) : null}
              {canEdit ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  role="menuitem"
                  onClick={() => void openMovePage()}
                >
                  <Icon name="arrow-right" size={14} /> Move page
                </button>
              ) : null}
              {canEdit ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  role="menuitem"
                  onClick={async () => {
                    setMoreOpen(false);
                    try {
                      const result = await api.post<{ page: { id: string } }>(
                        `/api/pages/${props.pageId}/duplicate`,
                        {},
                      );
                      props.onPagesChanged();
                      notify("Page duplicated.");
                      navigate(`/app/page/${result.page.id}`);
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  <Icon name="copy" size={14} /> Duplicate page
                </button>
              ) : null}
              {canEdit ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  role="menuitem"
                  onClick={async () => {
                    setMoreOpen(false);
                    try {
                      const created = wikiInfo
                        ? await api.post<{ page: { id: string } }>(`/api/pages/${props.pageId}/wiki/pages`, {})
                        : await api.post<{ page: PageSummary }>(`/api/workspaces/${props.workspaceId}/pages`, {
                            title: "",
                            parentType: "page",
                            parentId: props.pageId,
                          });
                      props.onPagesChanged();
                      notify(wikiInfo ? "Wiki page created." : "Subpage created.");
                      navigate(`/app/page/${created.page.id}`);
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  <Icon name="file-text" size={14} /> Add subpage
                </button>
              ) : null}
              {canEdit &&
              detail.page.accessLevel === "full" &&
              !wikiInfo &&
              ["workspace", "page"].includes(detail.page.parentType) ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  role="menuitem"
                  onClick={() => void enableWiki()}
                >
                  <Icon name="layout-template" size={14} /> Turn into wiki
                </button>
              ) : null}
              {wikiInfo && detail.page.accessLevel === "full" ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  role="menuitem"
                  onClick={() => void disableWiki()}
                >
                  <Icon name="x" size={14} /> Undo wiki
                </button>
              ) : null}
              {canEdit ? (
                <div className={`page-layout-picker${layoutOpen ? " open" : ""}`}>
                  <button
                    type="button"
                    className="page-layout-trigger"
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={layoutOpen}
                    aria-label={`Appearance and layout: ${currentFontLabel}, ${smallText ? "Small text" : "Normal text"}, ${fullWidth ? "Full width" : "Default width"}, Table of contents ${outlineEnabled ? "on" : "off"}, Page discussions ${pageDiscussionsEnabled ? "on" : "off"}, Inline comments ${inlineCommentsMode === "minimal" ? "Minimal" : "Default"}`}
                    onClick={() => setLayoutOpen((open) => !open)}
                  >
                    <span className="page-layout-trigger-icon" aria-hidden="true">
                      <span className={`page-font-sample page-font-${normalizedFont}`}>Ag</span>
                    </span>
                    <span className="page-layout-trigger-text">
                      <span className="page-layout-caption">Appearance and layout</span>
                      <span className="page-layout-current">
                        {currentFontLabel} · {smallText ? "Small text" : "Normal"} ·{" "}
                        {fullWidth ? "Full width" : "Default"}
                      </span>
                    </span>
                    <span className={`page-layout-chevron${layoutOpen ? " open" : ""}`} aria-hidden="true">
                      <Icon name="chevron-down" size={14} />
                    </span>
                  </button>
                  {layoutOpen ? (
                    <div className="page-layout-panel" role="group" aria-label="Appearance and layout">
                      <div className="page-layout-section-label">Font style</div>
                      <div className="page-font-grid" role="radiogroup" aria-label="Font style">
                        {PAGE_FONT_OPTIONS.map((option) => {
                          const selected = normalizedFont === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              aria-label={`${option.label} font`}
                              className={`page-font-card${selected ? " selected" : ""}`}
                              onClick={() => updatePageLayout({ font: option.value })}
                            >
                              <span className={`page-font-sample page-font-${option.value}`} aria-hidden="true">
                                Ag
                              </span>
                              <span className="page-font-label">{option.label}</span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="page-layout-divider" />
                      <div className="page-layout-section-label">Appearance</div>
                      <div className="page-layout-toggles">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={smallText}
                          aria-label="Small text"
                          className="page-layout-toggle-row"
                          onClick={() => updatePageLayout({ smallText: !smallText })}
                        >
                          <span className="page-layout-row-icon" aria-hidden="true">
                            <Icon name="type" size={15} />
                          </span>
                          <span className="page-layout-row-title">Small text</span>
                          <span className={`page-layout-switch${smallText ? " on" : ""}`} aria-hidden="true">
                            <span />
                          </span>
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={fullWidth}
                          aria-label="Full width"
                          className="page-layout-toggle-row"
                          onClick={() => updatePageLayout({ fullWidth: !fullWidth })}
                        >
                          <span className="page-layout-row-icon" aria-hidden="true">
                            <Icon name="panel-left" size={15} />
                          </span>
                          <span className="page-layout-row-title">Full width</span>
                          <span className={`page-layout-switch${fullWidth ? " on" : ""}`} aria-hidden="true">
                            <span />
                          </span>
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={outlineEnabled}
                          aria-label="Table of contents"
                          className="page-layout-toggle-row"
                          onClick={() => updatePageLayout({ outline: !outlineEnabled })}
                        >
                          <span className="page-layout-row-icon" aria-hidden="true">
                            <Icon name="toc" size={15} />
                          </span>
                          <span className="page-layout-row-title">Table of contents</span>
                          <span className={`page-layout-switch${outlineEnabled ? " on" : ""}`} aria-hidden="true">
                            <span />
                          </span>
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={pageDiscussionsEnabled}
                          aria-label="Page discussions"
                          className="page-layout-toggle-row"
                          onClick={() => updatePageLayout({ pageDiscussions: !pageDiscussionsEnabled })}
                        >
                          <span className="page-layout-row-icon" aria-hidden="true">
                            <Icon name="message-circle" size={15} />
                          </span>
                          <span className="page-layout-row-title">Page discussions</span>
                          <span
                            className={`page-layout-switch${pageDiscussionsEnabled ? " on" : ""}`}
                            aria-hidden="true"
                          >
                            <span />
                          </span>
                        </button>
                      </div>
                      <div className="page-layout-inline-comments">
                        <div className="page-layout-inline-label">
                          <span className="page-layout-row-icon" aria-hidden="true">
                            <Icon name="message-circle" size={15} />
                          </span>
                          <span className="page-layout-row-title">Inline comments</span>
                        </div>
                        <div className="page-layout-segmented" role="radiogroup" aria-label="Inline comments">
                          {(["default", "minimal"] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              role="radio"
                              aria-checked={inlineCommentsMode === mode}
                              className={`page-layout-segment${inlineCommentsMode === mode ? " selected" : ""}`}
                              onClick={() => updatePageLayout({ inlineComments: mode })}
                            >
                              {mode === "default" ? "Default" : "Minimal"}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {detail.capabilities.canShare ? (
                <>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    role="menuitem"
                    onClick={async () => {
                      setMoreOpen(false);
                      try {
                        await api.post(`/api/pages/${props.pageId}/${detail.page.isLocked ? "unlock" : "lock"}`, {});
                        await load();
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    <Icon name={detail.page.isLocked ? "unlock" : "lock"} size={14} />{" "}
                    {detail.page.isLocked ? "Unlock page" : "Lock page"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      setCoverPickerOpen(true);
                    }}
                  >
                    <Icon name="image" size={14} /> {detail.page.cover ? "Change cover" : "Add cover"}
                  </button>
                  <div className="row">
                    <span className="small">Export:</span>
                    {(["markdown", "html", "pdf", "json"] as const).map((format) => (
                      <a
                        key={format}
                        className="btn btn-sm btn-ghost"
                        href={`/api/workspaces/${props.workspaceId}/export?pageId=${props.pageId}&format=${format}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        .{format}
                      </a>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    role="menuitem"
                    onClick={async () => {
                      setMoreOpen(false);
                      if (
                        !(await confirm({
                          title: "Move to trash",
                          message: "Move this page to trash?",
                          confirmLabel: "Move to trash",
                          danger: true,
                        }))
                      )
                        return;
                      try {
                        await api.delete(`/api/pages/${props.pageId}`);
                        props.onPagesChanged();
                        navigate("/app/trash");
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    <Icon name="trash" size={14} /> Delete
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {!wikiInfo && pageDiscussionsEnabled && pageDiscussionThreads.length > 0 ? (
        <section className="page-discussions" aria-label="Page discussions">
          <div className="page-discussions-header">
            <h2>Page discussions</h2>
            <span className="small">
              {pageDiscussionThreads.length} {pageDiscussionThreads.length === 1 ? "thread" : "threads"}
            </span>
          </div>
          <div className="page-discussions-list">
            {pageDiscussionThreads.map(({ comment, replies }) => (
              <article key={comment.id} className="page-discussion-thread">
                <div className="page-discussion-meta">
                  <Avatar name={comment.authorName} color={comment.authorColor} icon={comment.authorIcon} size={22} />
                  <strong>{comment.authorName}</strong>
                  <span>{formatDate(comment.createdAt)}</span>
                </div>
                <p className="page-discussion-content">{comment.content}</p>
                {replies.length > 0 ? (
                  <div className="page-discussion-replies">
                    {replies.map((reply) => (
                      <div key={reply.id} className="page-discussion-reply">
                        <strong>{reply.authorName}</strong>
                        <span>{reply.content}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
          {detail.capabilities.canComment ? (
            <div className="page-discussion-composer">
              <textarea
                className="textarea"
                aria-label="Add a page comment"
                placeholder={`Add a comment to this page... (${composerShortcutHint(enterForNewLine)})`}
                value={pageDiscussionText}
                onChange={(event) => setPageDiscussionText(event.target.value)}
                onKeyDown={(event) => {
                  if (isComposerSendShortcut(event, enterForNewLine) && pageDiscussionText.trim()) {
                    event.preventDefault();
                    void submitPageDiscussion();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void submitPageDiscussion()}
                disabled={!pageDiscussionText.trim() || pageDiscussionBusy}
              >
                {pageDiscussionBusy ? "Posting..." : "Comment"}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {suggesting ? (
        <div className="suggesting-banner" role="status">
          <div className="suggesting-banner-copy">
            <span className="suggesting-banner-icon" aria-hidden="true">
              <Icon name="pencil" size={15} />
            </span>
            <div>
              <strong>Suggesting mode</strong>
              <div className="small">
                Text, formatting and block setting changes become suggestions for review. Adding, deleting or moving
                blocks is paused.
              </div>
            </div>
          </div>
          <div className="row suggesting-banner-actions">
            <button type="button" className="btn btn-sm" onClick={() => setPanel("suggestions")}>
              Review suggestions{openSuggestionCount > 0 ? ` (${openSuggestionCount})` : ""}
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => toggleSuggesting(false)}>
              Stop suggesting
            </button>
          </div>
        </div>
      ) : null}

      {wikiInfo ? (
        <div className="tabs wiki-tabs" role="tablist" aria-label="Wiki views">
          {(
            [
              ["home", "Home", "home"],
              ["all", "All pages", "file-text"],
              ["mine", "Pages I own", "user"],
            ] as const
          ).map(([key, label, icon]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={wikiTab === key}
              className={`tab${wikiTab === key ? " active" : ""}`}
              onClick={() => setWikiTab(key)}
            >
              <Icon name={icon} size={14} /> {label}
            </button>
          ))}
        </div>
      ) : null}

      {!wikiInfo || wikiTab === "home" ? (
        <>
          <div
            className="block-list"
            role="list"
            aria-label="Page blocks"
            ref={blockListRef}
            onDragOver={(event) => {
              if (!dragSourceRef.current || !isBlockDrag(event.dataTransfer)) return;
              event.preventDefault();
              if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
              const target = findDropTargetAtPoint(event.clientY);
              if (target?.blockId) updateDropTarget(target.blockId, target.position);
            }}
            onDrop={(event) => {
              if (!dragSourceRef.current || !isBlockDrag(event.dataTransfer)) return;
              event.preventDefault();
              const source = dragSourceRef.current;
              const target = findDropTargetAtPoint(event.clientY);
              resetBlockDrag();
              if (source && target?.blockId) void moveBlockRelative(source, target.blockId, target.position);
            }}
          >
            {flat.length === 0 ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void addBlock(null, "paragraph")}
                disabled={!canEdit}
              >
                {t("editor.addBlock")}
              </button>
            ) : null}
            {flat
              .filter(({ block }) => !hiddenBlockIds.has(block.id))
              .map(({ block, depth }) => renderBlockItem(block, depth + (toggleIndentBoost.get(block.id) ?? 0)))}
          </div>
          {canEdit && !locked && flat.length > 0 ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ marginTop: 8 }}
              onClick={() => void addBlock(flat[flat.length - 1]?.block.id ?? null)}
            >
              <Icon name="plus" size={14} /> Add block
            </button>
          ) : null}
        </>
      ) : wikiInfo ? (
        <WikiView
          key={`${wikiInfo.databaseId}:${wikiTab}`}
          pageId={props.pageId}
          workspaceId={props.workspaceId}
          userId={props.userId}
          wiki={wikiInfo}
          scope={wikiTab === "mine" ? "mine" : "all"}
          canEdit={canEdit}
        />
      ) : null}

      {slash ? (
        <div className="slash-menu" style={{ left: slash.x, top: slash.y }} role="listbox" aria-label="Block commands">
          <input
            className="input input-sm"
            autoFocus
            aria-label="Filter commands"
            placeholder="Filter commands…"
            value={slash.query}
            onChange={(event) => {
              setSlash({ ...slash, query: event.target.value });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (/^(?:ai|ask)(?:\s|$)/i.test(slash.query.trim())) {
                  openAiFromSlash();
                  return;
                }
                const first = searchSlashCommands(slash.query)[0];
                if (first) void selectSlashCommand(first);
              }
              if (event.key === "Escape") {
                setSlash(null);
                editableRefs.current.get(slash.blockId)?.focus();
              }
            }}
          />
          {(["basic", "media", "database", "advanced"] as const).map((group) => {
            const commands = searchSlashCommands(slash.query).filter((command) => command.group === group);
            if (commands.length === 0) return null;
            return (
              <div key={group}>
                <div className="slash-group">
                  {group === "basic"
                    ? "Basic"
                    : group === "media"
                      ? "Media"
                      : group === "database"
                        ? "Database"
                        : "Advanced"}
                </div>
                {commands.map((command) => (
                  <button
                    key={command.id}
                    type="button"
                    className="menu-item"
                    role="option"
                    aria-selected={false}
                    onClick={() => void selectSlashCommand(command)}
                  >
                    <span className="slash-icon">
                      <Icon name={iconNameForBlockType(command.blockType)} size={18} />
                    </span>
                    <span style={{ flex: 1 }}>
                      {command.label}
                      <br />
                      <span className="small">{command.description}</span>
                    </span>
                  </button>
                ))}
              </div>
            );
          })}
          {(() => {
            const normalized = slash.query.trim().toLowerCase();
            const showAi =
              normalized === "" ||
              normalized.startsWith("ai") ||
              normalized.startsWith("ask") ||
              "ask ai".includes(normalized);
            if (!showAi) return null;
            return (
              <div>
                <div className="slash-group">AI</div>
                <button
                  type="button"
                  className="menu-item"
                  role="option"
                  aria-selected={false}
                  onClick={openAiFromSlash}
                >
                  <span className="slash-icon slash-icon-ai">
                    <Icon name="sparkles" size={18} />
                  </span>
                  <span style={{ flex: 1 }}>
                    Ask AI
                    <br />
                    <span className="small">Write, edit, summarize or answer about this page</span>
                  </span>
                </button>
              </div>
            );
          })()}
        </div>
      ) : null}

      {pageMention && hasMentionOptions ? (
        <div
          className="slash-menu page-mention-menu"
          style={{ left: pageMention.x, top: pageMention.y }}
          role="listbox"
          aria-label="Page mentions"
        >
          {mentionDateCandidates.length > 0 || mentionCustomDateVisible ? (
            <>
              <div className="slash-group">Dates</div>
              {mentionDateCandidates.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className="menu-item"
                  role="option"
                  aria-selected={false}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insertDateMention(option.key)}
                >
                  <Icon name="calendar" size={16} />
                  <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>{option.info.label}</span>
                  <span className="small muted">{option.info.formatted}</span>
                </button>
              ))}
              {mentionCustomDateVisible ? (
                <>
                  <button
                    type="button"
                    className="menu-item"
                    role="option"
                    aria-selected={mentionDateOpen}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setMentionDateOpen((open) => !open)}
                  >
                    <Icon name="calendar" size={16} />
                    <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>Pick a date…</span>
                    <Icon name={mentionDateOpen ? "chevron-down" : "chevron-right"} size={13} />
                  </button>
                  {mentionDateOpen ? (
                    <div className="mention-date-picker">
                      <DateField
                        value={mentionDateValue}
                        onChange={(value) => {
                          setMentionDateValue(value);
                          if (value) insertDateMention(value);
                        }}
                        ariaLabel="Mention date"
                        preserveFocus
                      />
                    </div>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          {mentionPeopleCandidates.length > 0 ? (
            <>
              <div className="slash-group">People</div>
              {mentionPeopleCandidates.map((member) => (
                <button
                  key={member.userId}
                  type="button"
                  className="menu-item"
                  role="option"
                  aria-selected={false}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insertPersonMention(member)}
                >
                  <Icon name="user" size={16} />
                  <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>{member.name}</span>
                  <span className="small muted">{member.email}</span>
                </button>
              ))}
            </>
          ) : null}
          {mentionCandidates.length > 0 ? (
            <>
              <div className="slash-group">Pages</div>
              {mentionCandidates.map((page) => (
                <button
                  key={page.id}
                  type="button"
                  className="menu-item"
                  role="option"
                  aria-selected={false}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insertPageMention(page)}
                >
                  <PageIcon icon={page.icon ?? "file-text"} size={16} />
                  <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>{page.title || "Untitled"}</span>
                  <span className="small muted">{page.parentType === "page" ? "Inside a page" : "Top-level"}</span>
                </button>
              ))}
            </>
          ) : null}
        </div>
      ) : null}

      {movePageOpen && detail ? (
        <Modal
          title="Move page"
          onClose={() => setMovePageOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setMovePageOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  movePageSaving ||
                  movePageLoading ||
                  moveParentId === (detail.page.parentType === "page" ? (detail.page.parentId ?? "") : "")
                }
                onClick={() => void saveMovePage()}
              >
                {movePageSaving ? "Moving..." : "Move"}
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Choose a new location for &quot;{detail.page.title || "Untitled"}&quot;. Page contents and permissions move
            with it.
          </p>
          {movePageLoading ? (
            <LoadingBlock />
          ) : (
            <div className="field" style={{ marginBottom: 0 }}>
              <span className="label">Destination</span>
              <SelectMenu
                value={moveParentId}
                options={[
                  { value: "", label: "Top level", icon: "arrow-up" },
                  ...movePages.map((item) => ({
                    value: item.id,
                    label: item.title || "Untitled",
                    icon: "file-text" as const,
                    description: item.parentType === "page" ? "Inside a page" : "Top-level page",
                  })),
                ]}
                onChange={setMoveParentId}
                ariaLabel="Move page destination"
              />
            </div>
          )}
        </Modal>
      ) : null}

      {translateOpen ? (
        <Modal
          title="Translate page"
          onClose={() => setTranslateOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setTranslateOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!translateLanguage}
                onClick={() => {
                  const language = translateLanguage;
                  setTranslateOpen(false);
                  setPageAiPrompt(
                    `Translate this page into ${language}. Keep the Markdown structure, headings, lists, tables, toggles, code blocks, equations and links. Preserve names, numbers and URLs. Return only the translated Markdown for the whole page so it can replace the current content.`,
                  );
                  setPageAiOpen(true);
                }}
              >
                <Icon name="globe" size={14} /> Translate with AI
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Lume AI translates the page content into the language you choose and shows a Markdown preview. The page is
            only changed when you select <strong>Replace page</strong> in the review panel.
          </p>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label" htmlFor="translate-language">
              Translate to
            </label>
            <SelectMenu
              id="translate-language"
              value={translateLanguage}
              options={TRANSLATION_LANGUAGES}
              onChange={setTranslateLanguage}
              ariaLabel="Target language"
            />
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>
            AI must be configured for this workspace. Complex formatting may be simplified to Markdown; review the
            preview before replacing the page.
          </p>
        </Modal>
      ) : null}

      {aiSkillDraft ? (
        <Modal
          title="Use as AI skill"
          onClose={() => {
            if (aiActionBusy !== "save") setAiSkillDraft(null);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn"
                disabled={aiActionBusy === "save"}
                onClick={() => setAiSkillDraft(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={aiActionBusy === "save" || !aiSkillDraft.name.trim() || !aiSkillDraft.instructions.trim()}
                onClick={() => void saveAiSkillFromPage()}
              >
                {aiActionBusy === "save" ? <Spinner /> : "Create skill"}
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Save this page as a reusable AI skill. The page content is prefilled as the skill instructions and can be
            edited before creating it.
          </p>
          <div className="field">
            <label className="label" htmlFor="page-ai-skill-name">
              Name
            </label>
            <input
              id="page-ai-skill-name"
              className="input"
              data-autofocus
              maxLength={100}
              value={aiSkillDraft.name}
              onChange={(event) => setAiSkillDraft({ ...aiSkillDraft, name: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="page-ai-skill-description">
              Description
            </label>
            <input
              id="page-ai-skill-description"
              className="input"
              maxLength={500}
              value={aiSkillDraft.description}
              onChange={(event) => setAiSkillDraft({ ...aiSkillDraft, description: event.target.value })}
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label" htmlFor="page-ai-skill-instructions">
              Instructions
            </label>
            <textarea
              id="page-ai-skill-instructions"
              className="textarea"
              rows={10}
              maxLength={20_000}
              value={aiSkillDraft.instructions}
              onChange={(event) => setAiSkillDraft({ ...aiSkillDraft, instructions: event.target.value })}
            />
            <p className="small muted" style={{ marginTop: 4 }}>
              Up to 20,000 characters. Skills are available to everyone in this workspace.
            </p>
          </div>
        </Modal>
      ) : null}

      {aiAgentDraft ? (
        <Modal
          title="Use as agent instructions"
          onClose={() => {
            if (aiActionBusy !== "save") setAiAgentDraft(null);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn"
                disabled={aiActionBusy === "save"}
                onClick={() => setAiAgentDraft(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={aiActionBusy === "save" || !aiAgentDraft.instructions.trim()}
                onClick={() => void saveAiAgentFromPage()}
              >
                {aiActionBusy === "save" ? (
                  <Spinner />
                ) : aiAgentDraft.target === "__new__" ? (
                  "Create agent"
                ) : (
                  "Save instructions"
                )}
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Choose an existing agent or create a new one using this page as its instructions. The page content is
            prefilled and can be edited before saving.
          </p>
          <div className="field">
            <span className="label">Agent</span>
            <SelectMenu
              value={aiAgentDraft.target}
              ariaLabel="Agent"
              options={[
                ...aiAgentDraft.agents.map((agent) => ({
                  value: agent.id,
                  label: agent.name,
                  icon: "bot" as const,
                })),
                { value: "__new__", label: "New agent", icon: "plus" as const },
              ]}
              onChange={(value) => setAiAgentDraft({ ...aiAgentDraft, target: value })}
            />
          </div>
          {aiAgentDraft.target === "__new__" ? (
            <div className="field">
              <label className="label" htmlFor="page-ai-agent-name">
                Agent name
              </label>
              <input
                id="page-ai-agent-name"
                className="input"
                data-autofocus
                maxLength={100}
                value={aiAgentDraft.newName}
                onChange={(event) => setAiAgentDraft({ ...aiAgentDraft, newName: event.target.value })}
              />
            </div>
          ) : null}
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label" htmlFor="page-ai-agent-instructions">
              Instructions
            </label>
            <textarea
              id="page-ai-agent-instructions"
              className="textarea"
              rows={10}
              maxLength={10_000}
              value={aiAgentDraft.instructions}
              onChange={(event) => setAiAgentDraft({ ...aiAgentDraft, instructions: event.target.value })}
            />
            <p className="small muted" style={{ marginTop: 4 }}>
              Up to 10,000 characters. This replaces the selected agent&apos;s current instructions.
            </p>
          </div>
        </Modal>
      ) : null}

      {suggestBlockDraft ? (
        <Modal
          title="Suggest block"
          onClose={() => setSuggestBlockDraft(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setSuggestBlockDraft(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void submitSuggestedBlock()}>
                Suggest block
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Propose a new block for review. It appears on the page only after an editor accepts the suggestion.
          </p>
          <div className="field">
            <span className="label">Block type</span>
            <SelectMenu
              value={suggestBlockDraft.type}
              options={SUGGESTED_BLOCK_TYPE_OPTIONS}
              onChange={(value) => setSuggestBlockDraft((current) => (current ? { ...current, type: value } : current))}
              ariaLabel="Suggested block type"
            />
          </div>
          {suggestBlockDraft.type !== "divider" ? (
            <div className="field">
              <label className="label" htmlFor="suggest-block-text">
                Block text
              </label>
              <textarea
                id="suggest-block-text"
                className="textarea"
                value={suggestBlockDraft.text}
                placeholder="Write the text for the suggested block..."
                onChange={(event) =>
                  setSuggestBlockDraft((current) => (current ? { ...current, text: event.target.value } : current))
                }
              />
            </div>
          ) : null}
          <p className="small" style={{ marginBottom: 0 }}>
            Placement:{" "}
            {suggestBlockDraft.afterBlockId
              ? (() => {
                  const anchor = flat.find((item) => item.block.id === suggestBlockDraft.afterBlockId)?.block;
                  const anchorText = anchor ? blockText(anchor).replace(/\s+/g, " ").trim() : "";
                  const label = anchorText
                    ? `after "${anchorText.length > 60 ? `${anchorText.slice(0, 57)}...` : anchorText}"`
                    : anchor
                      ? `after the ${blockTypeLabel(anchor.type)} block`
                      : "after the selected block";
                  return label;
                })()
              : "at the end of the page"}
          </p>
        </Modal>
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title="Delete block"
          message="The block and its children will be archived."
          danger
          confirmLabel="Delete"
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            const target = flat.find((item) => item.block.id === confirmDelete)?.block;
            setConfirmDelete(null);
            if (target) void deleteBlock(target);
          }}
        />
      ) : null}

      {panel === "comments" ? (
        <CommentsPanel
          pageId={props.pageId}
          workspaceId={props.workspaceId}
          canComment={detail.capabilities.canComment}
          currentUserId={props.userId}
          blocks={flat.map((item) => item.block)}
          anchor={commentAnchor}
          revision={commentsRevision}
          pageDiscussionsEnabled={pageDiscussionsEnabled}
          focusBlockId={commentFocusBlockId}
          onClearFocus={() => setCommentFocusBlockId(null)}
          onCommentsChanged={() => void refreshPageComments()}
          onClearAnchor={() => setCommentAnchor(null)}
          onJumpToBlock={(blockId) => {
            setPanel(null);
            window.setTimeout(() => {
              const row = Array.from(document.querySelectorAll<HTMLElement>(".block-row")).find(
                (element) => element.dataset.blockId === blockId,
              );
              if (!row) {
                notify("That block is no longer on the page.", "error");
                return;
              }
              row.scrollIntoView({ behavior: "smooth", block: "center" });
              row.classList.add("block-row-flash");
              window.setTimeout(() => row.classList.remove("block-row-flash"), 1800);
            }, 80);
          }}
          onClose={() => {
            setCommentAnchor(null);
            setCommentFocusBlockId(null);
            setPanel(null);
          }}
        />
      ) : null}
      {panel === "suggestions" ? (
        <SuggestionsPanel
          suggestions={suggestions}
          blocks={flat.map((item) => item.block)}
          canReview={detail.capabilities.canEdit && !isLocked}
          onClose={() => setPanel(null)}
          onReview={async (suggestionId, action) => {
            try {
              await api.post(`/api/suggestions/${suggestionId}/${action}`, {});
              notify(action === "accept" ? "Suggestion accepted." : "Suggestion rejected.");
              await loadSuggestions();
              if (action === "accept") {
                await refreshBlocks();
                props.onPagesChanged();
              }
              return true;
            } catch (caught) {
              notify(errorMessage(caught), "error");
              return false;
            }
          }}
        />
      ) : null}
      {panel === "history" ? (
        <HistoryPanel
          pageId={props.pageId}
          canRestore={detail.capabilities.canEdit}
          onClose={() => setPanel(null)}
          onRestored={() => {
            void load();
            props.onPagesChanged();
          }}
        />
      ) : null}
      {panel === "insights" ? <PageInsightsPanel pageId={props.pageId} onClose={() => setPanel(null)} /> : null}
      {panel === "backlinks" ? <BacklinksPanel pageId={props.pageId} onClose={() => setPanel(null)} /> : null}
      {panel === "share" ? (
        <SharePanel
          pageId={props.pageId}
          workspaceId={props.workspaceId}
          onClose={() => setPanel(null)}
          onChanged={() => void load()}
        />
      ) : null}
      {panel === "ai" ? (
        <AiPanel
          pageId={props.pageId}
          workspaceId={props.workspaceId}
          pageTitle={title}
          initialBlockId={aiContext.blockId}
          initialTab={aiContext.tab}
          initialText={aiContext.text}
          initialInstruction={aiContext.instruction}
          onInsert={async (text, mode, blockId) => {
            await applyAiResult(text, mode, blockId);
            setPanel(null);
          }}
          onClose={() => setPanel(null)}
        />
      ) : null}
      {pageAiOpen ? (
        <PageAiDrawer
          key={pageAiPrompt ?? "page-ai"}
          pageId={props.pageId}
          workspaceId={props.workspaceId}
          pageTitle={title}
          canEdit={canEdit && !locked}
          initialQuestion={pageAiPrompt ?? undefined}
          autoSend={Boolean(pageAiPrompt)}
          onClose={() => {
            setPageAiOpen(false);
            setPageAiPrompt(null);
          }}
          onApplied={async () => {
            await refreshBlocks();
            props.onPagesChanged();
          }}
        />
      ) : null}
      {selectionMenu ? (
        selectionMode === "ai" ? (
          <div
            className="selection-ai-bar"
            style={{
              left: selectionAiLeft,
              top: selectionAiTop,
              transform: selectionAiBelow ? undefined : "translateY(-100%)",
            }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <span className="selection-ai-avatar">
              <Icon name="sparkles" size={15} />
            </span>
            <input
              ref={selectionAiInputRef}
              className="selection-ai-input"
              aria-label="Edit with AI"
              placeholder="Edit with AI"
              value={selectionAiPrompt}
              disabled={Boolean(selectionAiBusy)}
              onChange={(event) => setSelectionAiPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (isComposerSendShortcut(event, enterForNewLine)) {
                  event.preventDefault();
                  void runSelectionAi("custom", selectionAiPrompt);
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  closeSelectionMenu();
                }
              }}
            />
            <button
              type="button"
              className="selection-ai-send"
              aria-label="Apply AI edit"
              disabled={!selectionAiPrompt.trim() || Boolean(selectionAiBusy)}
              onClick={() => void runSelectionAi("custom", selectionAiPrompt)}
            >
              {selectionAiBusy ? <Spinner /> : <Icon name="arrow-up" size={15} />}
            </button>
          </div>
        ) : (
          <div
            ref={selectionToolbarRef}
            className="selection-toolbar"
            role="toolbar"
            aria-label="Selection menu"
            style={{
              left: selectionMenuLeft,
              top: selectionMenuTop,
              width: toolbarWidth,
              maxHeight: selectionToolbarMaxHeight,
              transform: selectionMenuAbove ? "translateY(-100%)" : undefined,
            }}
            onMouseDown={(event) => event.preventDefault()}
          >
            <div className="selection-row">
              <button
                type="button"
                className="selection-type-button"
                aria-label={`Turn into ${blockTypeLabel(selectionBlock?.type ?? "paragraph")}`}
                aria-expanded={selectionTurnOpen}
                onClick={() => {
                  setSelectionTurnOpen((open) => !open);
                  setSelectionColorOpen(false);
                  setSelectionHighlightOpen(false);
                }}
              >
                <Icon name={iconNameForBlockType(selectionBlock?.type ?? "paragraph")} size={15} />
                <span>{blockTypeLabel(selectionBlock?.type ?? "paragraph")}</span>
                <Icon name="chevron-right" size={13} />
              </button>
            </div>
            {selectionTurnOpen ? (
              <div className="selection-turn-menu" role="menu" aria-label="Turn into">
                {TURN_INTO_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    role="menuitem"
                    className="selection-menu-item"
                    onClick={() => changeSelectionBlockType(type)}
                  >
                    <Icon name={iconNameForBlockType(type)} size={15} />
                    {blockTypeLabel(type)}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="selection-row selection-format-row">
              <button
                type="button"
                className="selection-icon-btn"
                title="Text color"
                aria-label="Text color"
                aria-expanded={selectionColorOpen}
                onClick={() => {
                  setSelectionColorOpen((open) => !open);
                  setSelectionHighlightOpen(false);
                  setSelectionTurnOpen(false);
                }}
              >
                <span className="selection-color-a">A</span>
              </button>
              <button
                type="button"
                className="selection-icon-btn"
                title="Background color"
                aria-label="Background color"
                aria-expanded={selectionHighlightOpen}
                onClick={() => {
                  setSelectionHighlightOpen((open) => !open);
                  setSelectionColorOpen(false);
                  setSelectionTurnOpen(false);
                }}
              >
                <Icon name="highlight" size={15} />
              </button>
              <button
                type="button"
                className="selection-icon-btn"
                title="Bold"
                aria-label="Bold"
                onClick={() => applyFormat("bold")}
              >
                <strong>B</strong>
              </button>
              <button
                type="button"
                className="selection-icon-btn"
                title="Italic"
                aria-label="Italic"
                onClick={() => applyFormat("italic")}
              >
                <em>I</em>
              </button>
              <button
                type="button"
                className="selection-icon-btn"
                title="Underline"
                aria-label="Underline"
                onClick={() => applyFormat("underline")}
              >
                <u>U</u>
              </button>
              <button
                type="button"
                className="selection-icon-btn"
                title="Strikethrough"
                aria-label="Strikethrough"
                onClick={() => applyFormat("strikethrough")}
              >
                <s>S</s>
              </button>
              <button
                type="button"
                className="selection-icon-btn"
                title="Inline code"
                aria-label="Inline code"
                onClick={() => applyFormat("code")}
              >
                {"</>"}
              </button>
              <button
                type="button"
                className="selection-icon-btn"
                title="Link"
                aria-label="Link"
                onClick={applySelectionLink}
              >
                <Icon name="link" size={15} />
              </button>
              <button
                type="button"
                className="selection-icon-btn"
                title="Clear formatting"
                aria-label="Clear formatting"
                onClick={clearSelectionFormatting}
              >
                <Icon name="x" size={14} />
              </button>
            </div>
            {selectionColorOpen ? (
              <div className="selection-colors" role="group" aria-label="Text colors">
                {TEXT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className="selection-color-btn"
                    aria-label={`Text color ${color}`}
                    title={color === "default" ? "Default color" : color}
                    onClick={() => applySelectionColor(color)}
                  >
                    <span
                      style={{
                        color: color === "default" ? "currentColor" : `var(--color-block-text-${color})`,
                      }}
                    >
                      A
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            {selectionHighlightOpen ? (
              <div className="selection-colors" role="group" aria-label="Background colors">
                {TEXT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className="selection-color-btn selection-highlight-btn"
                    aria-label={`Background color ${color}`}
                    title={color === "default" ? "No background" : color}
                    onClick={() => applySelectionHighlight(color)}
                  >
                    <span
                      style={{
                        background: color === "default" ? "transparent" : `var(--color-block-bg-${color})`,
                      }}
                    >
                      A
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            <div className="selection-row selection-comment-row">
              <button
                type="button"
                className="selection-menu-item"
                onClick={() => {
                  const anchor = selectionMenu
                    ? { blockId: selectionMenu.blockId, quote: selectionMenu.text.trim() }
                    : null;
                  closeSelectionMenu();
                  setCommentFocusBlockId(null);
                  setCommentAnchor(anchor);
                  setPanel("comments");
                }}
              >
                <Icon name="message-circle" size={15} /> Comment
              </button>
            </div>
            <div className="selection-divider" />
            <div className="selection-skills-label">Skills</div>
            <div className="selection-skills" role="menu" aria-label="AI skills">
              {SELECTION_AI_SKILLS.map((skill) => (
                <button
                  key={skill.action}
                  type="button"
                  role="menuitem"
                  className="selection-skill-item"
                  disabled={Boolean(selectionAiBusy)}
                  onClick={() => void runSelectionAi(skill.action)}
                >
                  {selectionAiBusy === skill.action ? "Working…" : skill.label}
                </button>
              ))}
            </div>
            <div className="selection-divider" />
            <button
              type="button"
              className="selection-edit-ai"
              onClick={() => {
                setSelectionMode("ai");
                selectionModeRef.current = "ai";
                setSelectionTurnOpen(false);
                setSelectionColorOpen(false);
                setSelectionHighlightOpen(false);
                setSelectionAiPrompt("");
              }}
            >
              <span className="selection-ai-avatar">
                <Icon name="sparkles" size={14} />
              </span>
              Edit with AI
            </button>
          </div>
        )
      ) : null}
      {iconPickerOpen && detail ? (
        <IconPicker
          workspaceId={props.workspaceId}
          value={detail.page.icon}
          onSelect={(value) => patchPage({ icon: value })}
          onClose={() => setIconPickerOpen(false)}
        />
      ) : null}
      {coverPickerOpen && detail ? (
        <CoverPicker
          workspaceId={props.workspaceId}
          initialCover={detail.page.cover ?? null}
          onApply={applyPageCover}
          onClose={() => setCoverPickerOpen(false)}
        />
      ) : null}
      {coverPositionOpen && detail?.page.cover ? (
        <Modal
          title="Reposition cover"
          onClose={() => setCoverPositionOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCoverPositionOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void saveCoverPosition()}>
                Save position
              </button>
            </>
          }
        >
          <div
            className="cover-position-preview"
            role="img"
            aria-label="Cover position preview"
            style={coverBackgroundStyleFor(detail.page.cover, detail.page.layout, coverPositionDraft)}
          />
          <div className="cover-position-presets" role="group" aria-label="Cover position presets">
            {[
              { label: "Top", value: 0 },
              { label: "Center", value: 0.5 },
              { label: "Bottom", value: 1 },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="btn btn-sm"
                aria-pressed={Math.abs(coverPositionDraft - preset.value) < 0.01}
                onClick={() => setCoverPositionDraft(preset.value)}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="field" style={{ marginTop: 12 }}>
            <div className="row-between">
              <label className="label" htmlFor="cover-position-range">
                Vertical position
              </label>
              <span className="small">{Math.round(coverPositionDraft * 100)}%</span>
            </div>
            <input
              id="cover-position-range"
              className="cover-position-range"
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(coverPositionDraft * 100)}
              onChange={(event) => setCoverPositionDraft(Number(event.target.value) / 100)}
            />
          </div>
          <p className="small" style={{ marginBottom: 0 }}>
            Choose which vertical part of the image stays visible in the banner. Center is the default.
          </p>
        </Modal>
      ) : null}
    </div>
  );
}

function CodeBlockHeader(props: {
  language: string;
  code: string;
  editable: boolean;
  onUpdate: (patch: { content?: Record<string, unknown> }) => void;
}) {
  const language = props.language.trim() || "plain text";
  const options = useMemo(() => {
    if (CODE_LANGUAGE_OPTIONS.some((option) => option.value === language)) return CODE_LANGUAGE_OPTIONS;
    return [{ value: language, label: codeLanguageLabel(language) }, ...CODE_LANGUAGE_OPTIONS];
  }, [language]);
  return (
    <div className="block-code-language code-editor-header">
      <span className="code-editor-label">
        <Icon name="code" size={14} /> Code
      </span>
      <div className="row code-editor-actions">
        <SelectMenu
          value={language}
          options={options}
          onChange={(value) => props.onUpdate({ content: { language: value } })}
          ariaLabel="Code language"
          disabled={!props.editable}
        />
        <CopyCodeButton text={props.code} />
      </div>
    </div>
  );
}

function BlockComments(props: {
  blockId: string;
  threads: Array<{ comment: PageCommentItem; replyCount: number }>;
  mode: "default" | "minimal";
  onOpen: (blockId: string) => void;
}) {
  if (props.threads.length === 0) return null;
  const total = props.threads.length;
  const first = props.threads[0]!;
  if (props.mode === "minimal") {
    return (
      <div className="block-comment-margin is-minimal">
        <button
          type="button"
          className="block-comment-minimal"
          aria-label={`Open comments for this block (${total})`}
          title="Open comments"
          onClick={() => props.onOpen(props.blockId)}
        >
          <Icon name="message-circle" size={13} />
          <span>{total}</span>
        </button>
      </div>
    );
  }
  return (
    <div className="block-comment-margin">
      <button
        type="button"
        className="block-comment-card"
        aria-label={`Open comments for this block: ${first.comment.authorName}: ${first.comment.content.slice(0, 80)}`}
        title="Open comments"
        onClick={() => props.onOpen(props.blockId)}
      >
        <span className="block-comment-card-head">
          <Icon name="message-circle" size={12} />
          <strong>{first.comment.authorName}</strong>
          {total > 1 ? <span className="block-comment-count">{total}</span> : null}
        </span>
        <span className="block-comment-excerpt">{first.comment.content}</span>
        {first.replyCount > 0 ? (
          <span className="block-comment-replies">
            {first.replyCount} {first.replyCount === 1 ? "reply" : "replies"}
          </span>
        ) : null}
      </button>
    </div>
  );
}

function EditorBlock(props: {
  block: Block;
  depth: number;
  numberedIndex?: number;
  editable: boolean;
  selected: boolean;
  collapsed: boolean;
  workspaceId: string;
  onToggleCollapse: () => void;
  editableRef: (element: HTMLDivElement | null) => void;
  onFocus: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  onInput: () => void;
  onPaste: (event: React.ClipboardEvent<HTMLDivElement>) => void;
  onBlur: () => void;
  onUpdate: (patch: {
    richText?: RichTextSpan[];
    content?: Record<string, unknown>;
    type?: string;
  }) => void | Promise<void>;
  onMove: (direction: -1 | 1) => void;
  onDuplicate: () => void;
  onUnsync?: () => void;
  onDelete: () => void;
  onOpenMenu: () => void;
  onAddBelow?: () => void;
  canDelete?: boolean;
  menuOpen: boolean;
  tocHeadings?: ReturnType<typeof collectTableOfContents>;
  breadcrumbItems?: Array<{ id: string; title: string; href?: string }>;
  breadcrumbCurrentTitle?: string;
  toolbar?: ReactNode;
  onTurnInto: (type: string) => void;
  onSyncDuplicate?: () => void;
  onUpload: (file: File, onProgress?: (progress: UploadProgressState) => void) => void;
  collaborators?: Array<{ userId: string; name: string; color: string }>;
  manageLayout?: boolean;
  renderChildBlocks?: (blocks: Block[], depth: number) => ReactNode;
  dragging?: boolean;
  blockDragActive?: boolean;
  dropPosition?: BlockDropPosition | null;
  onDragStart?: () => void;
  onDragOver?: (position: BlockDropPosition) => void;
  onDrop?: (position: BlockDropPosition) => void;
  onDragEnd?: () => void;
  onRefresh?: () => Promise<void>;
  comments?: Array<{ comment: PageCommentItem; replyCount: number }>;
  inlineCommentsMode?: "default" | "minimal";
  onOpenComments?: (blockId: string) => void;
}) {
  const { block, depth } = props;
  const { dateFormat } = useUserAppPreferences();
  const text = blockText(block);
  const [equationDraft, setEquationDraft] = useState<string | null>(null);
  const editableHtml = richTextToEditableHtml(block.richText, text, dateFormat);
  const editableHtmlRef = useRef(editableHtml);
  editableHtmlRef.current = editableHtml;
  const editableNodeRef = useRef<HTMLDivElement | null>(null);
  const editableRefProp = useRef(props.editableRef);
  editableRefProp.current = props.editableRef;
  const suppressBlockMenuClickRef = useRef(false);
  const setEditableRef = useCallback((element: HTMLDivElement | null) => {
    editableNodeRef.current = element;
    if (element && document.activeElement !== element && element.innerHTML !== editableHtmlRef.current) {
      element.innerHTML = editableHtmlRef.current;
    }
    editableRefProp.current(element);
  }, []);
  useLayoutEffect(() => {
    const element = editableNodeRef.current;
    if (!element) return;
    if (document.activeElement === element) return;
    if (element.innerHTML !== editableHtml) element.innerHTML = editableHtml;
  }, [editableHtml]);
  const className =
    block.type === "heading_1"
      ? "block-heading-1"
      : block.type === "heading_2"
        ? "block-heading-2"
        : block.type === "heading_3"
          ? "block-heading-3"
          : block.type === "heading_4"
            ? "block-heading-4"
            : "";
  const placeholder =
    block.type === "heading_1"
      ? "Heading 1"
      : block.type === "heading_2"
        ? "Heading 2"
        : block.type === "heading_3"
          ? "Heading 3"
          : block.type === "heading_4"
            ? "Heading 4"
            : block.type === "code"
              ? "Code…"
              : block.type === "equation"
                ? "LaTeX expression…"
                : block.type === "quote"
                  ? "Quote…"
                  : block.type === "callout"
                    ? "Callout…"
                    : block.type === "toggle"
                      ? "Toggle…"
                      : "Type something…";
  const editableProps = {
    ref: setEditableRef,
    id: isHeadingBlock(block.type) ? headingAnchorId(block.id) : undefined,
    className: `block-editable ${className}`,
    contentEditable: props.editable,
    suppressContentEditableWarning: true,
    role: "textbox",
    "aria-label": `Block ${block.type}`,
    "data-placeholder": props.editable ? placeholder : "",
    "data-block-id": block.id,
    onFocus: props.onFocus,
    onKeyDown: props.onKeyDown,
    onInput: props.onInput,
    onPaste: props.onPaste,
    onBlur: props.onBlur,
    onMouseUp: props.onFocus,
    onClick: (event: React.MouseEvent<HTMLDivElement>) => {
      const mention = (event.target as HTMLElement).closest<HTMLElement>("[data-mention-page-id]");
      if (mention?.dataset.mentionPageId) {
        event.preventDefault();
        navigate(`/app/page/${mention.dataset.mentionPageId}`);
        return;
      }
      const anchor = (event.target as HTMLElement).closest("a");
      if (anchor && !event.metaKey && !event.ctrlKey) event.preventDefault();
    },
  };

  const editableNode = <div {...editableProps} />;
  const calloutColorValue = block.type === "callout" ? calloutColor(block.content.color) : "default";
  const calloutIconValue = block.type === "callout" ? calloutIconName(block.content.icon) : "lightbulb";
  const calloutBackground = block.type === "callout" ? highlightColorCss(calloutColorValue) : null;

  const bookmarkPageId = internalPageIdFromUrl(typeof block.content.url === "string" ? block.content.url : "");
  const children = block.children ?? [];
  const isSimpleTextBlock = [
    "paragraph",
    "heading_1",
    "heading_2",
    "heading_3",
    "heading_4",
    "quote",
    "bulleted_list_item",
    "numbered_list_item",
    "to_do",
  ].includes(block.type);
  const dropClass =
    props.dropPosition === "before" ? " drop-before" : props.dropPosition === "after" ? " drop-after" : "";
  const collaborators = props.collaborators ?? [];
  const collaboratorNames = collaborators.map((item) => item.name).join(", ");
  return (
    <div role="listitem" style={{ marginLeft: depth * 22 }}>
      <div
        className={`block-row${props.selected ? " selected" : ""}${props.dragging ? " dragging" : ""}${collaborators.length > 0 ? " has-collaborators" : ""}${dropClass}`}
        data-block-id={block.id}
        onDragOver={(event) => {
          if (!props.editable || !(props.blockDragActive || isBlockDrag(event.dataTransfer))) return;
          event.preventDefault();
          event.stopPropagation();
          if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
          const rect = event.currentTarget.getBoundingClientRect();
          const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
          props.onDragOver?.(position);
        }}
        onDrop={(event) => {
          if (!props.editable || !(props.blockDragActive || isBlockDrag(event.dataTransfer))) return;
          event.preventDefault();
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
          props.onDrop?.(position);
        }}
      >
        {props.toolbar}
        <div className="block-handle">
          <button
            type="button"
            className="icon-btn block-add-btn"
            aria-label="Insert block below"
            title="Insert block below"
            disabled={!props.editable}
            onClick={props.onAddBelow}
          >
            <Icon name="plus" size={14} />
          </button>
          <span
            className="icon-btn block-drag-handle"
            role="button"
            tabIndex={props.canDelete || props.editable ? 0 : -1}
            aria-label="Block options"
            aria-haspopup="menu"
            aria-expanded={props.menuOpen}
            title={props.editable ? "Drag to reorder or click for options" : "Block options"}
            draggable={props.editable}
            onDragStart={(event) => {
              if (!props.editable) return;
              suppressBlockMenuClickRef.current = true;
              event.stopPropagation();
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData(BLOCK_DRAG_MIME, block.id);
              event.dataTransfer.setData("text/plain", "");
              props.onDragStart?.();
            }}
            onDragEnd={() => {
              window.setTimeout(() => {
                suppressBlockMenuClickRef.current = false;
              }, 0);
              props.onDragEnd?.();
            }}
            onClick={(event) => {
              if (suppressBlockMenuClickRef.current) {
                event.preventDefault();
                suppressBlockMenuClickRef.current = false;
                return;
              }
              props.onOpenMenu?.();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                props.onOpenMenu?.();
              }
            }}
          >
            <Icon name="grip" size={14} />
          </span>
        </div>
        <div style={{ flex: 1, minWidth: 0, position: "relative" }}>
          {collaborators.length > 0 ? (
            <span
              className="block-collaborators"
              role="group"
              aria-label={`People editing this block: ${collaboratorNames}`}
            >
              {collaborators.slice(0, 1).map((collaborator) => (
                <span
                  key={collaborator.userId}
                  className="block-collaborator-tag"
                  style={{ "--collab-color": collaborator.color } as CSSProperties}
                  title={`${collaborator.name} is editing this block`}
                >
                  <span className="block-collaborator-caret" aria-hidden="true" />
                  <span className="block-collaborator-name">{collaborator.name}</span>
                </span>
              ))}
              {collaborators.length > 1 ? (
                <span className="block-collaborator-more">+{collaborators.length - 1}</span>
              ) : null}
            </span>
          ) : null}
          {isSimpleTextBlock ? (
            <div
              className={`block-text-row${block.type === "quote" ? " block-quote" : ""}${block.type === "bulleted_list_item" ? " block-bullet" : ""}`}
            >
              <span className="block-prefix">
                {block.type === "to_do" ? (
                  <input
                    type="checkbox"
                    className="block-todo-check"
                    aria-label="Task completed"
                    checked={Boolean(block.content.checked)}
                    disabled={!props.editable}
                    onChange={(event) => props.onUpdate({ content: { checked: event.target.checked } })}
                  />
                ) : block.type === "bulleted_list_item" ? (
                  <span className="block-bullet-dot" aria-hidden="true" />
                ) : block.type === "numbered_list_item" ? (
                  <span className="block-number-marker" aria-hidden="true">
                    {props.numberedIndex ?? 1}.
                  </span>
                ) : null}
              </span>
              <div
                {...editableProps}
                className={`block-editable ${className}${block.type === "to_do" && block.content.checked ? " block-todo-done" : ""}`}
              />
            </div>
          ) : block.type === "divider" ? (
            <hr className="block-divider" />
          ) : block.type === "toggle" ? (
            <div className="block-toggle-row">
              <button
                type="button"
                className="block-toggle-chevron"
                aria-label={props.collapsed ? "Expand toggle" : "Collapse toggle"}
                aria-expanded={!props.collapsed}
                onClick={props.onToggleCollapse}
              >
                <Icon name={props.collapsed ? "chevron-right" : "chevron-down"} size={13} />
              </button>
              {editableNode}
            </div>
          ) : block.type === "callout" ? (
            <div
              className="block-callout"
              data-color={calloutColorValue !== "default" ? calloutColorValue : undefined}
              data-icon={calloutIconValue}
              style={
                calloutBackground
                  ? { background: calloutBackground, borderColor: "var(--color-border-subtle)" }
                  : undefined
              }
            >
              <span aria-hidden="true">
                <Icon name={calloutIconValue} size={16} />
              </span>
              {editableNode}
            </div>
          ) : block.type === "code" ? (
            <div className="block-code code-editor-card" style={{ flex: 1 }}>
              <CodeBlockHeader
                language={typeof block.content.language === "string" ? block.content.language : "plain text"}
                code={text || String(block.content.code ?? "")}
                editable={props.editable}
                onUpdate={props.onUpdate}
              />
              <div
                {...editableProps}
                className="block-editable block-code-input"
                style={{ fontFamily: "var(--font-mono)", whiteSpace: "pre-wrap" }}
              />
            </div>
          ) : block.type === "equation" ? (
            <div className="block-equation-card block-equation">
              <div className="equation-card-header">
                <span className="code-editor-label">
                  <Icon name="sigma" size={14} /> Equation
                </span>
                <span className="small muted">LaTeX</span>
              </div>
              {props.editable ? (
                <div
                  {...editableProps}
                  className="block-editable equation-input"
                  style={{ fontFamily: "var(--font-mono)" }}
                  onInput={(event) => {
                    setEquationDraft(event.currentTarget.textContent ?? "");
                    props.onInput();
                  }}
                  onBlur={() => {
                    props.onBlur();
                    setEquationDraft(null);
                  }}
                />
              ) : null}
              <div className="equation-preview" aria-label="Equation preview">
                <EquationDisplay
                  expression={equationDraft ?? (text || String(block.content.expression ?? ""))}
                  emptyLabel={props.editable ? "Type a LaTeX expression to see the preview." : "Empty equation."}
                />
              </div>
            </div>
          ) : block.type === "image" ||
            block.type === "video" ||
            block.type === "audio" ||
            block.type === "file" ||
            block.type === "pdf" ? (
            <MediaBlock
              block={block}
              editable={props.editable}
              workspaceId={props.workspaceId}
              onUpload={props.onUpload}
              onUpdate={props.onUpdate}
              onInput={props.onInput}
              onBlur={props.onBlur}
              editableRef={props.editableRef}
            />
          ) : block.type === "embed" || block.type === "bookmark" || block.type === "link_preview" ? (
            bookmarkPageId ? (
              <PageMentionCard pageId={bookmarkPageId} />
            ) : (
              <LinkBlock block={block} editable={props.editable} onUpdate={props.onUpdate} />
            )
          ) : block.type === "child_page" ? (
            <Link to={`/app/page/${String(block.content.pageId ?? "")}`} className="block-bookmark">
              <Icon name="file-text" size={15} /> {String(block.content.title ?? "Subpage")}
            </Link>
          ) : block.type === "child_database" ? (
            <InlineDatabase
              block={block}
              editable={props.editable}
              onUpdate={props.onUpdate}
              workspaceId={props.workspaceId}
            />
          ) : block.type === "table_of_contents" ? (
            <TableOfContentsBlock
              headings={props.tocHeadings ?? []}
              emptyLabel="Add Heading 1 to Heading 4 blocks to build the table of contents."
            />
          ) : block.type === "breadcrumb" ? (
            <BreadcrumbBlock
              items={props.breadcrumbItems ?? []}
              currentTitle={props.breadcrumbCurrentTitle ?? "Untitled"}
              rootLabel="Workspace"
              rootHref="/app"
            />
          ) : block.type === "table" ? (
            <SimpleTable block={block} editable={props.editable} onUpdate={props.onUpdate} />
          ) : block.type === "button" ? (
            <ButtonBlock
              block={block}
              pageId={block.pageId}
              workspaceId={props.workspaceId}
              editable={props.editable}
              onUpdate={props.onUpdate}
              onRefresh={props.onRefresh}
            />
          ) : block.type === "custom_block" ? (
            <CustomBlockRenderer block={block} workspaceId={props.workspaceId} />
          ) : block.type === "synced_block" ? (
            <div className={`block-synced${block.syncedFromBlockId ? " block-synced-copy" : " block-synced-source"}`}>
              <div className="block-synced-label">
                <Icon name="synced" size={12} />
                <span>{block.syncedFromBlockId ? "Synced copy (read-only)" : "Synced block"}</span>
              </div>
              {block.syncedFromBlockId ? (
                text ? (
                  <RichTextDisplay spans={block.richText} />
                ) : (
                  <span className="small">Empty synced block</span>
                )
              ) : (
                editableNode
              )}
            </div>
          ) : isTabGroupBlock(block) ? (
            <TabGroupBlock
              block={block}
              editable={props.editable}
              canManage={Boolean(props.manageLayout)}
              depth={props.depth}
              onUpdate={props.onUpdate}
              onRefresh={props.onRefresh}
              renderChildBlocks={props.renderChildBlocks}
            />
          ) : block.type === "column_list" ? (
            <ColumnListBlock
              block={block}
              canManage={Boolean(props.manageLayout)}
              depth={props.depth}
              onRefresh={props.onRefresh}
              renderChildBlocks={props.renderChildBlocks}
            />
          ) : block.type === "column" || block.type === "tab" ? (
            <div className={block.type === "column" ? "block-column" : "block-columns"}>{editableNode}</div>
          ) : (
            editableNode
          )}
          {props.menuOpen ? (
            <div className="menu block-options-menu" style={{ top: 30, left: 0, zIndex: 40 }}>
              <div className="block-options-scroll">
                <div className="menu-label">Turn into</div>
                {SLASH_COMMANDS.filter(
                  (command) =>
                    ![
                      "image",
                      "video",
                      "audio",
                      "file",
                      "embed",
                      "bookmark",
                      "child_page",
                      "child_database",
                      "button",
                    ].includes(command.blockType),
                )
                  .slice(0, 14)
                  .map((command) => (
                    <button
                      key={command.id}
                      type="button"
                      className="menu-item"
                      onClick={() => props.onTurnInto(command.blockType)}
                      disabled={!props.editable}
                    >
                      <Icon name={iconNameForBlockType(command.blockType)} size={14} />
                      {command.label}
                    </button>
                  ))}
              </div>
              {block.type === "callout" ? (
                <div className="callout-options">
                  <div className="menu-label">Callout color</div>
                  <div className="callout-options-grid" role="group" aria-label="Callout color">
                    {TEXT_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        className="callout-option-btn"
                        aria-label={`Callout color ${color}`}
                        aria-pressed={calloutColorValue === color}
                        title={color === "default" ? "Default background" : color}
                        disabled={!props.editable}
                        onClick={() => props.onUpdate({ content: { color } })}
                      >
                        <span
                          className="callout-swatch"
                          style={{
                            background: color === "default" ? "var(--color-info-bg)" : `var(--color-block-bg-${color})`,
                          }}
                        />
                      </button>
                    ))}
                  </div>
                  <div className="menu-label">Callout icon</div>
                  <div className="callout-options-grid" role="group" aria-label="Callout icon">
                    {CALLOUT_ICONS.map((icon) => (
                      <button
                        key={icon}
                        type="button"
                        className="callout-option-btn"
                        aria-label={`Callout icon ${icon}`}
                        aria-pressed={calloutIconValue === icon}
                        title={icon}
                        disabled={!props.editable}
                        onClick={() => props.onUpdate({ content: { icon } })}
                      >
                        <Icon name={icon} size={14} />
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="block-options-footer">
                <button
                  type="button"
                  className="menu-item"
                  onClick={props.onDuplicate}
                  disabled={!(props.canDelete ?? props.editable)}
                >
                  <Icon name="copy" size={14} /> Duplicate block
                </button>
                {block.syncedFromBlockId ? (
                  <button
                    type="button"
                    className="menu-item"
                    onClick={props.onUnsync}
                    disabled={!(props.canDelete ?? props.editable)}
                  >
                    <Icon name="scissors" size={14} /> Unsync
                  </button>
                ) : (
                  <button
                    type="button"
                    className="menu-item"
                    onClick={props.onSyncDuplicate}
                    disabled={!props.editable}
                  >
                    <Icon name="link" size={14} /> Sync as copy
                  </button>
                )}
                <button
                  type="button"
                  className="menu-item menu-item-danger"
                  onClick={props.onDelete}
                  disabled={!(props.canDelete ?? props.editable)}
                >
                  <Icon name="trash" size={14} /> Delete block
                </button>
              </div>
            </div>
          ) : null}
          {props.comments && props.comments.length > 0 && props.onOpenComments ? (
            <BlockComments
              blockId={block.id}
              threads={props.comments}
              mode={props.inlineCommentsMode ?? "default"}
              onOpen={props.onOpenComments}
            />
          ) : null}
        </div>
      </div>
      {block.type !== "column_list" && block.type !== "column" && block.type !== "table"
        ? children.length > 0
          ? null
          : null
        : null}
    </div>
  );
}

function MediaBlock(props: {
  block: Block;
  editable: boolean;
  workspaceId: string;
  onUpload: (file: File, onProgress?: (progress: UploadProgressState) => void) => void | Promise<void>;
  onUpdate: (patch: { content?: Record<string, unknown>; richText?: RichTextSpan[] }) => void;
  onInput: () => void;
  onBlur: () => void;
  editableRef: (element: HTMLDivElement | null) => void;
}) {
  const { notify } = useToast();
  const url = typeof props.block.content.url === "string" ? props.block.content.url : "";
  const fileId = typeof props.block.content.fileId === "string" ? props.block.content.fileId : null;
  const [resolvedUrl, setResolvedUrl] = useState(url);
  const [urlDraft, setUrlDraft] = useState(url);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadName, setUploadName] = useState("");
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [editing, setEditing] = useState(() => Boolean(props.editable && !url && !fileId));
  const [imageToolsOpen, setImageToolsOpen] = useState(false);
  const imageWrapRef = useRef<HTMLDivElement | null>(null);
  const blockCaption = typeof props.block.content.caption === "string" ? props.block.content.caption : "";
  const savedWidthPercent = imageWidthPercent(props.block.content);
  const savedCropAspect = imageCropPreset(props.block.content);
  const savedAlign = imageAlignment(props.block.content);
  const [captionDraft, setCaptionDraft] = useState(blockCaption);
  const [widthPercent, setWidthPercent] = useState(savedWidthPercent);
  const [cropAspect, setCropAspect] = useState(savedCropAspect);
  const imageFrameRef = useRef<HTMLDivElement | null>(null);
  const imageResizeRef = useRef<{
    startX: number;
    startPercent: number;
    containerWidth: number;
    lastPercent: number;
  } | null>(null);

  useEffect(() => {
    setUrlDraft(url);
  }, [url]);

  useEffect(() => {
    setCaptionDraft(blockCaption);
  }, [blockCaption]);

  useEffect(() => {
    setWidthPercent(savedWidthPercent);
  }, [savedWidthPercent]);

  useEffect(() => {
    setCropAspect(savedCropAspect);
  }, [savedCropAspect]);

  useEffect(() => {
    if (url || fileId) {
      setEditing(false);
      setImageToolsOpen(false);
    }
  }, [url, fileId]);

  useEffect(() => {
    if (!imageToolsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (imageWrapRef.current?.contains(event.target as Node)) return;
      setImageToolsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setImageToolsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [imageToolsOpen]);

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    if (fileId) {
      api
        .get<{ file: { downloadUrl: string | null } }>(`/api/files/${fileId}`)
        .then((result) => {
          if (cancelled) return;
          if (result.file.downloadUrl) setResolvedUrl(result.file.downloadUrl);
        })
        .catch(() => {
          if (!cancelled) setResolvedUrl(url);
        });
    } else {
      setResolvedUrl(url);
    }
    return () => {
      cancelled = true;
    };
  }, [url, fileId]);

  function commitCaption() {
    if (!props.editable) return;
    const next = captionDraft.trim();
    if (next === blockCaption) return;
    props.onUpdate({ content: { caption: next } });
  }

  function applyImageWidth(next: number) {
    if (!props.editable) return;
    const clamped = clampImageWidth(next);
    setWidthPercent(clamped);
    if (clamped !== savedWidthPercent) props.onUpdate({ content: { widthPercent: clamped } });
  }

  function applyImageCrop(next: string) {
    if (!props.editable) return;
    const allowed = IMAGE_CROP_PRESETS.some((preset) => preset.value === next) ? next : "";
    setCropAspect(allowed);
    if (allowed !== savedCropAspect) props.onUpdate({ content: { cropAspect: allowed || null } });
  }

  function applyImageAlign(next: ImageAlignment) {
    if (!props.editable) return;
    if (next !== savedAlign) props.onUpdate({ content: { align: next } });
  }

  function startImageResize(event: ReactPointerEvent<HTMLSpanElement>) {
    if (!props.editable) return;
    const containerWidth = imageFrameRef.current?.parentElement?.getBoundingClientRect().width ?? 0;
    if (containerWidth <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    imageResizeRef.current = {
      startX: event.clientX,
      startPercent: widthPercent,
      containerWidth,
      lastPercent: widthPercent,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    document.body.classList.add("is-resizing-image");
  }

  function moveImageResize(event: ReactPointerEvent<HTMLSpanElement>) {
    const state = imageResizeRef.current;
    if (!state) return;
    const raw = state.startPercent + ((event.clientX - state.startX) / state.containerWidth) * 100;
    const next = clampImageWidth(raw);
    state.lastPercent = next;
    setWidthPercent(next);
  }

  function finishImageResize(event?: ReactPointerEvent<HTMLSpanElement>) {
    const state = imageResizeRef.current;
    if (!state) return;
    imageResizeRef.current = null;
    document.body.classList.remove("is-resizing-image");
    if (event) event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (state.lastPercent !== savedWidthPercent) {
      props.onUpdate({ content: { widthPercent: state.lastPercent } });
    }
  }

  function applyUrl() {
    const trimmed = urlDraft.trim();
    if (trimmed && !isSafeUrl(trimmed)) {
      setUrlError("Enter a valid URL starting with https://");
      return;
    }
    setUrlError(null);
    if (trimmed === url && !(trimmed && fileId)) {
      if (trimmed) setEditing(false);
      return;
    }
    props.onUpdate({
      content: {
        url: trimmed || null,
        fileId: trimmed === url ? fileId : null,
        ...(trimmed === url ? {} : { caption: props.block.content.caption ?? "" }),
      },
    });
    if (trimmed) setEditing(false);
  }

  const isImage = props.block.type === "image";
  const hasMedia = Boolean(resolvedUrl || fileId);
  const showEditor = props.editable && (editing || !hasMedia);
  const videoEmbedSrc =
    props.block.type === "video" && resolvedUrl ? resolveEmbedUrl(resolvedUrl, { videoOnly: true }) : null;
  const mediaCaptionLabel = isImage
    ? "Image caption"
    : props.block.type === "pdf"
      ? "PDF caption"
      : `${props.block.type.charAt(0).toUpperCase()}${props.block.type.slice(1)} caption`;
  const cleanPreview =
    hasMedia && !showEditor ? (
      <div
        ref={isImage ? imageWrapRef : undefined}
        className={
          isImage
            ? `block-media-clean-wrap block-media-image-wrap image-align-${savedAlign}${
                props.editable ? " block-media-image-editable" : ""
              }${props.editable && imageToolsOpen ? " tools-open" : ""}`
            : "block-media-clean-wrap"
        }
        onPointerDown={(event) => {
          if (!isImage || !props.editable) return;
          const target = event.target as HTMLElement;
          if (target.closest(".block-image-controls") || target.closest(".block-image-caption-input")) return;
          setImageToolsOpen(true);
        }}
        onBlur={(event) => {
          if (!isImage || !props.editable) return;
          const next = event.relatedTarget as Node | null;
          if (!next || !event.currentTarget.contains(next)) setImageToolsOpen(false);
        }}
      >
        {isImage ? (
          loadError ? (
            <p className="small" style={{ margin: 0 }}>
              Could not load this image. Use Change to try another link or upload the file.
            </p>
          ) : (
            <div
              ref={imageFrameRef}
              className={`block-image-frame${cropAspect ? " cropped" : ""}`}
              style={{
                width: `${widthPercent}%`,
                ...(cropAspect ? { aspectRatio: cropAspect.replace(":", " / ") } : {}),
              }}
              data-width-percent={widthPercent}
              data-crop-aspect={cropAspect}
              tabIndex={props.editable ? 0 : undefined}
              role={props.editable ? "group" : undefined}
              aria-label={props.editable ? "Image block" : undefined}
              onFocus={() => {
                if (props.editable) setImageToolsOpen(true);
              }}
            >
              <img
                className="block-media-clean block-image-clean"
                src={resolvedUrl}
                alt={blockCaption || "Image"}
                loading="lazy"
                style={
                  cropAspect
                    ? { width: "100%", height: "100%", objectFit: "cover" }
                    : widthPercent < MAX_IMAGE_WIDTH_PERCENT
                      ? { width: "100%" }
                      : undefined
                }
                onError={() => setLoadError(true)}
              />
              {props.editable ? (
                <>
                  <button
                    type="button"
                    className="block-media-change"
                    aria-label="Change image"
                    onClick={() => setEditing(true)}
                  >
                    Change
                  </button>
                  <span
                    role="slider"
                    tabIndex={0}
                    className="block-image-resize-handle"
                    aria-label="Resize image"
                    aria-valuemin={MIN_IMAGE_WIDTH_PERCENT}
                    aria-valuemax={MAX_IMAGE_WIDTH_PERCENT}
                    aria-valuenow={widthPercent}
                    title="Drag or use arrow keys to resize"
                    onPointerDown={startImageResize}
                    onPointerMove={moveImageResize}
                    onPointerUp={finishImageResize}
                    onPointerCancel={finishImageResize}
                    onKeyDown={(event) => {
                      let next: number | null = null;
                      if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
                        next = widthPercent - IMAGE_WIDTH_STEP;
                      } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
                        next = widthPercent + IMAGE_WIDTH_STEP;
                      } else if (event.key === "Home") {
                        next = MIN_IMAGE_WIDTH_PERCENT;
                      } else if (event.key === "End") {
                        next = MAX_IMAGE_WIDTH_PERCENT;
                      }
                      if (next === null) return;
                      event.preventDefault();
                      event.stopPropagation();
                      applyImageWidth(next);
                    }}
                  />
                </>
              ) : null}
            </div>
          )
        ) : null}
        {props.block.type === "video" && resolvedUrl ? (
          videoEmbedSrc ? (
            <MediaEmbedFrame src={videoEmbedSrc} title={blockCaption || "Embedded video"} />
          ) : (
            <video
              className="block-media-clean"
              controls
              src={resolvedUrl}
              aria-label={blockCaption || "Video"}
              onError={() => notify("Could not load this video.", "error")}
            />
          )
        ) : null}
        {props.block.type === "audio" && resolvedUrl ? (
          <div className="media-audio-card">
            <span className="media-file-icon" aria-hidden="true">
              <Icon name="audio" size={18} />
            </span>
            <audio
              controls
              src={resolvedUrl}
              aria-label={blockCaption || "Audio"}
              onError={() => notify("Could not load this audio.", "error")}
            />
          </div>
        ) : null}
        {["file", "pdf"].includes(props.block.type) && resolvedUrl ? (
          <div className="media-file-stack">
            <MediaFileCard url={resolvedUrl} name={blockCaption} kind={props.block.type === "pdf" ? "pdf" : "file"} />
            {props.block.type === "pdf" ? <PdfPreview url={resolvedUrl} name={blockCaption} /> : null}
          </div>
        ) : null}
        {!isImage && props.editable ? (
          <button
            type="button"
            className="block-media-change"
            aria-label={`Change ${isImage ? "image" : "media"}`}
            onClick={() => setEditing(true)}
          >
            Change
          </button>
        ) : null}
        {isImage && props.editable && !loadError ? (
          <>
            <div className="block-image-controls" role="group" aria-label="Image size">
              <button
                type="button"
                className={`btn btn-sm${widthPercent === 50 ? " btn-primary" : " btn-ghost"}`}
                aria-pressed={widthPercent === 50}
                onClick={() => applyImageWidth(50)}
              >
                Small
              </button>
              <button
                type="button"
                className={`btn btn-sm${widthPercent === 75 ? " btn-primary" : " btn-ghost"}`}
                aria-pressed={widthPercent === 75}
                onClick={() => applyImageWidth(75)}
              >
                Medium
              </button>
              <button
                type="button"
                className={`btn btn-sm${widthPercent === 100 ? " btn-primary" : " btn-ghost"}`}
                aria-pressed={widthPercent === 100}
                onClick={() => applyImageWidth(100)}
              >
                Full width
              </button>
              <span className="small muted">{widthPercent}%</span>
              <span className="block-image-controls-divider" aria-hidden="true" />
              <span className="small muted">Crop</span>
              <div className="block-image-crop-menu">
                <SelectMenu
                  value={cropAspect}
                  options={IMAGE_CROP_PRESETS.map((preset) => ({
                    value: preset.value,
                    label: preset.label,
                    icon: preset.icon,
                  }))}
                  onChange={applyImageCrop}
                  ariaLabel="Image crop"
                />
              </div>
              <span className="block-image-controls-divider" aria-hidden="true" />
              <div className="row" role="group" aria-label="Image alignment" style={{ gap: 2 }}>
                {IMAGE_ALIGNMENT_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`btn btn-sm ${savedAlign === option.value ? "btn-primary" : "btn-ghost"}`}
                    aria-label={option.label}
                    aria-pressed={savedAlign === option.value}
                    title={option.label}
                    onClick={() => applyImageAlign(option.value)}
                  >
                    <Icon name={option.icon} size={14} />
                  </button>
                ))}
              </div>
            </div>
            <input
              className="block-image-caption-input"
              aria-label="Image caption"
              placeholder="Add a caption..."
              value={captionDraft}
              maxLength={500}
              style={{ textAlign: savedAlign }}
              onChange={(event) => setCaptionDraft(event.target.value)}
              onBlur={commitCaption}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitCaption();
                }
              }}
            />
          </>
        ) : null}
        {isImage && blockCaption ? (
          <p className="block-image-caption-display small" style={{ textAlign: savedAlign }}>
            {blockCaption}
          </p>
        ) : null}
        {!isImage && props.editable ? (
          <input
            className="block-image-caption-input media-caption-input"
            aria-label={mediaCaptionLabel}
            placeholder={
              props.block.type === "file" || props.block.type === "pdf"
                ? "Add a file name or caption..."
                : "Add a caption..."
            }
            value={captionDraft}
            maxLength={500}
            onChange={(event) => setCaptionDraft(event.target.value)}
            onBlur={commitCaption}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
        ) : null}
        {!isImage && !props.editable && blockCaption && props.block.type !== "file" && props.block.type !== "pdf" ? (
          <p className="block-image-caption-display small">{blockCaption}</p>
        ) : null}
      </div>
    ) : null;

  return (
    <div className={hasMedia && !showEditor ? "block-media-host" : "block-media"}>
      {showEditor ? (
        <>
          <div className="row" style={{ marginBottom: 6, flexWrap: "wrap" }}>
            <input
              className="input input-sm"
              style={{ flex: 1, minWidth: 200 }}
              aria-label="Media URL"
              placeholder="Paste a link (https://…)"
              value={urlDraft}
              disabled={!props.editable || uploading}
              onChange={(event) => {
                setUrlDraft(event.target.value);
                if (urlError) setUrlError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyUrl();
                }
              }}
            />
            {props.editable ? (
              <button type="button" className="btn btn-sm" disabled={uploading} onClick={applyUrl}>
                {isImage ? "Add image" : "Add link"}
              </button>
            ) : null}
            {props.editable ? (
              <label
                className="btn btn-sm"
                style={{ cursor: uploading ? "default" : "pointer", opacity: uploading ? 0.6 : 1 }}
              >
                <Icon name="upload" size={14} /> {uploading ? "Uploading…" : "Upload file"}
                <input
                  type="file"
                  className="sr-only"
                  accept={
                    props.block.type === "image"
                      ? "image/*"
                      : props.block.type === "video"
                        ? "video/*"
                        : props.block.type === "audio"
                          ? "audio/*"
                          : props.block.type === "pdf"
                            ? "application/pdf"
                            : undefined
                  }
                  aria-label={isImage ? "Upload image" : "Upload file"}
                  disabled={uploading}
                  onChange={async (event) => {
                    const input = event.currentTarget;
                    const file = input.files?.[0];
                    if (!file) return;
                    setUploading(true);
                    setUploadName(file.name);
                    setUploadProgress(null);
                    setUrlError(null);
                    try {
                      await props.onUpload(file, setUploadProgress);
                      setEditing(false);
                    } catch {
                      // The upload helper already shows the error toast.
                    } finally {
                      setUploading(false);
                      setUploadName("");
                      setUploadProgress(null);
                      input.value = "";
                    }
                  }}
                />
              </label>
            ) : null}
            {hasMedia && props.editable ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(false)}>
                Cancel
              </button>
            ) : null}
          </div>
          {uploading && uploadProgress ? (
            <UploadProgress progress={uploadProgress} label={`Uploading ${uploadName || "file"}`} compact />
          ) : null}
          {urlError ? (
            <p className="small" role="alert" style={{ color: "var(--color-danger-fg)", marginBottom: 6 }}>
              {urlError}
            </p>
          ) : null}
          {isImage && resolvedUrl ? (
            loadError ? (
              <p className="small" style={{ margin: 0 }}>
                Could not load this image. Check the link or upload the file instead.
              </p>
            ) : (
              <img
                src={resolvedUrl}
                alt={String(props.block.content.caption || "Image")}
                loading="lazy"
                onError={() => setLoadError(true)}
              />
            )
          ) : null}
          {isImage && !resolvedUrl && props.editable ? (
            <p className="small" style={{ margin: 0 }}>
              Paste an image link or upload a file to place it on the page.
            </p>
          ) : null}
        </>
      ) : (
        cleanPreview
      )}
      {!showEditor && !hasMedia ? (
        <span className="small">{["file", "pdf"].includes(props.block.type) ? "No file yet." : "No media yet."}</span>
      ) : null}
    </div>
  );
}

function inlineDatabaseValueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value))
    return value
      .map((item) =>
        typeof item === "object" && item !== null
          ? String(
              (item as { title?: string; name?: string; id?: string }).title ??
                (item as { name?: string }).name ??
                (item as { id?: string }).id ??
                JSON.stringify(item),
            )
          : String(item),
      )
      .join(", ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.state === "verified" || record.state === "unverified") {
      const parsed = parseVerificationValue(value);
      return parsed.state === "verified" ? "Verified" : "Unverified";
    }
    if (typeof record.lat === "number" && typeof record.lng === "number") {
      if (typeof record.name === "string" && record.name.trim()) return record.name.trim();
      return `${record.lat.toFixed(4)}, ${record.lng.toFixed(4)}`;
    }
    if (record.start) return String(record.start) + (record.end ? ` - ${String(record.end)}` : "");
    if (record.name) return String(record.name);
    if (record.title) return String(record.title);
    if (record.error) return `#${String(record.code ?? "ERROR")}`;
    return JSON.stringify(value);
  }
  return String(value);
}

const INLINE_DB_READ_ONLY = new Set([
  "formula",
  "rollup",
  "relation",
  "created_time",
  "created_by",
  "last_edited_time",
  "last_edited_by",
  "unique_id",
  "people",
  "button",
]);

function inlineButtonLabel(property: PropertyDef): string {
  const config = property.config ?? {};
  if (typeof config.label === "string" && config.label.trim()) return config.label.trim();
  const action = String(config.action ?? "increment");
  const step = Number(config.step ?? 1);
  if (action === "increment") return `+${Number.isFinite(step) ? step : 1}`;
  if (action === "decrement") return `-${Number.isFinite(step) ? step : 1}`;
  if (action === "reset") return "Reset";
  if (action === "toggle") return "Toggle";
  if (action === "set_value") return String(config.value ?? "Set");
  return "Run";
}

interface InlineDatabaseProps {
  block: Block;
  editable: boolean;
  workspaceId: string;
  onUpdate?: (patch: { content?: Record<string, unknown> }) => void;
}

const INLINE_VIEW_ICONS: Record<string, IconName> = {
  table: "table",
  board: "board",
  gallery: "gallery",
  list: "list",
  calendar: "calendar",
  timeline: "clock",
  chart: "bar-chart",
  feed: "inbox",
  map: "map-pin",
  dashboard: "dashboard",
  form: "form",
};

function InlineDatabase(props: InlineDatabaseProps) {
  const { notify } = useToast();
  const databaseId = typeof props.block.content.databaseId === "string" ? props.block.content.databaseId : "";
  const initialViewId = typeof props.block.content.viewId === "string" ? props.block.content.viewId : "";
  const [bundle, setBundle] = useState<DatabaseBundle | null>(null);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [activeViewId, setActiveViewId] = useState(initialViewId);
  const [canEditContent, setCanEditContent] = useState(false);
  const [canEditStructure, setCanEditStructure] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dbIcon, setDbIcon] = useState<string | null>(null);
  const [runningButton, setRunningButton] = useState<string | null>(null);
  const [propertyManagerOpen, setPropertyManagerOpen] = useState(false);
  const [viewSettingsOpen, setViewSettingsOpen] = useState(false);
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [rowSearch, setRowSearch] = useState("");
  const [filterProperty, setFilterProperty] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [sortProperty, setSortProperty] = useState("");
  const [sortDirection, setSortDirection] = useState<"ascending" | "descending">("ascending");
  const [collapsedSubitems, setCollapsedSubitems] = useState<Set<string>>(() => new Set());
  const filterPanelRef = useRef<HTMLDivElement | null>(null);
  const [peekRecordId, setPeekRecordId] = useState<string | null>(null);
  const [formPreview, setFormPreview] = useState(false);
  const [calendarCursor, setCalendarCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const load = useCallback(async () => {
    if (!databaseId) return;
    try {
      const response = await api.get<{
        database: DatabaseBundle;
        capabilities: { canEditContent: boolean; canEditStructure: boolean };
        page?: { icon?: string | null } | null;
      }>(`/api/databases/${databaseId}`);
      setBundle(response.database);
      setCanEditContent(response.capabilities.canEditContent);
      setCanEditStructure(response.capabilities.canEditStructure);
      setDbIcon(response.page?.icon ?? null);
      const configuredViewId =
        activeViewId || (typeof props.block.content.viewId === "string" ? props.block.content.viewId : "");
      const view =
        response.database.views.find((item) => item.id === configuredViewId) ??
        response.database.views.find((item) => item.type === "table") ??
        response.database.views[0];
      if (!view) {
        setActiveViewId("");
        setResult(null);
        return;
      }
      if (view.id !== activeViewId) setActiveViewId(view.id);
      if (view.type === "form") {
        setResult({
          records: [],
          total: 0,
          nextCursor: null,
          groups: [],
          calculations: {},
          errors: {},
        });
        return;
      }
      const data = await api.get<QueryResult>(`/api/views/${view.id}/query?limit=100`);
      setResult(data);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setLoading(false);
    }
  }, [activeViewId, databaseId, notify, props.block.content.viewId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!filterPanelOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (filterPanelRef.current && !filterPanelRef.current.contains(event.target as Node)) {
        setFilterPanelOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") setFilterPanelOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [filterPanelOpen]);

  const layoutView = bundle
    ? (bundle.views.find((item) => item.id === activeViewId) ??
      bundle.views.find((item) => item.id === props.block.content.viewId) ??
      bundle.views.find((item) => item.type === "table") ??
      bundle.views[0])
    : undefined;
  const layoutDataSource = bundle
    ? (bundle.dataSources.find((item) => item.id === layoutView?.dataSourceId) ?? bundle.dataSources[0])
    : undefined;
  const layoutAllProperties = layoutDataSource?.properties ?? [];
  const layoutConfiguredVisible = layoutView?.config.visibleProperties;
  const layoutVisibleProperties =
    Array.isArray(layoutConfiguredVisible) && layoutConfiguredVisible.length > 0
      ? layoutAllProperties.filter((property) =>
          (layoutConfiguredVisible as unknown[]).map(String).includes(property.name),
        )
      : layoutAllProperties;
  async function updateInlineViewConfig(patch: Record<string, unknown>) {
    if (!layoutView) return;
    try {
      const response = await api.patch<{ view: ViewDef }>(`/api/views/${layoutView.id}`, { config: patch });
      setBundle((current) =>
        current
          ? {
              ...current,
              views: current.views.map((view) => (view.id === layoutView.id ? response.view : view)),
            }
          : current,
      );
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  const inlineLayout = useColumnLayout({
    properties: layoutVisibleProperties,
    viewConfig: layoutView?.config ?? {},
    canEdit: props.editable && canEditStructure,
    onUpdate: updateInlineViewConfig,
  });

  if (!databaseId) return <div className="panel small">Inline database unavailable.</div>;
  if (loading && !bundle) return <div className="panel small">Loading database...</div>;
  if (!bundle) return <div className="panel small">Database unavailable.</div>;
  const activeView = bundle.views.find((item) => item.id === activeViewId) ?? bundle.views[0];
  const dataSource = bundle.dataSources.find((item) => item.id === activeView?.dataSourceId) ?? bundle.dataSources[0];
  if (!dataSource) return <div className="panel small">No data source.</div>;
  const sourceId = dataSource.id;
  const properties = dataSource.properties;
  const titleProp = properties.find((property) => property.type === "title");
  const configuredVisible = activeView?.config.visibleProperties;
  const visibleProperties =
    Array.isArray(configuredVisible) && configuredVisible.length > 0
      ? properties.filter((property) => (configuredVisible as unknown[]).map(String).includes(property.name))
      : properties;
  const records = result?.records ?? [];
  const visibleRecords = (() => {
    let list = records;
    const searchTerm = rowSearch.trim().toLowerCase();
    if (searchTerm) {
      list = list.filter((record) =>
        Object.values(record.properties).some((value) =>
          inlineDatabaseValueText(value).toLowerCase().includes(searchTerm),
        ),
      );
    }
    if (filterProperty && filterValue.trim()) {
      const term = filterValue.trim().toLowerCase();
      list = list.filter((record) =>
        inlineDatabaseValueText(record.properties[filterProperty]).toLowerCase().includes(term),
      );
    }
    if (sortProperty) {
      list = [...list].sort((left, right) => {
        const a = inlineDatabaseValueText(left.properties[sortProperty]).toLowerCase();
        const b = inlineDatabaseValueText(right.properties[sortProperty]).toLowerCase();
        const comparison = a.localeCompare(b, "en-US", { numeric: true });
        return sortDirection === "ascending" ? comparison : -comparison;
      });
    }
    return list;
  })();
  const editableContent = props.editable && canEditContent;
  const editableStructure = props.editable && canEditStructure;

  function titleOf(record: RecordRow): string {
    return String((titleProp ? record.properties[titleProp.name] : null) ?? "Untitled");
  }

  function selectView(viewId: string) {
    if (viewId === activeViewId) return;
    setActiveViewId(viewId);
    setResult(null);
    props.onUpdate?.({ content: { ...props.block.content, viewId } });
  }

  async function updateCell(record: RecordRow, property: PropertyDef, value: unknown) {
    try {
      await api.patch(`/api/records/${record.id}`, { properties: { [property.name]: value } });
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  function toggleInlineSubitems(recordId: string) {
    setCollapsedSubitems((current) => {
      const next = new Set(current);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      return next;
    });
  }

  async function runButton(record: RecordRow, property: PropertyDef) {
    const key = `${record.id}:${property.id}`;
    setRunningButton(key);
    try {
      await api.post(`/api/records/${record.id}/buttons/${property.id}`, {});
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setRunningButton(null);
    }
  }

  async function addRow(extra: Record<string, unknown> = {}) {
    if (!editableContent || busy) return;
    setBusy(true);
    try {
      await api.post(`/api/data-sources/${sourceId}/records`, {
        properties: { ...(titleProp ? { [titleProp.name]: "Untitled" } : {}), ...extra },
      });
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }

  function renderInlineTable() {
    const subitemDisplayMode = readSubitemDisplayMode(activeView?.config);
    const orderedInlineRows = (list: RecordRow[]): OrderedSubitemRow[] =>
      arrangeSubitemRows(list, subitemDisplayMode, collapsedSubitems);
    const inlineGroupBy = typeof activeView?.config.groupBy === "string" ? activeView.config.groupBy : "";
    const inlineGroupProperty = inlineGroupBy
      ? visibleProperties.find((property) => property.name === inlineGroupBy)
      : undefined;
    const inlineGroupMap = new Map<string, { key: string; label: string; records: RecordRow[] }>();
    if (inlineGroupProperty) {
      for (const record of visibleRecords) {
        const raw = record.properties[inlineGroupProperty.name];
        const rawKeys = Array.isArray(raw)
          ? raw.map((item) => inlineDatabaseValueText(item)).filter(Boolean)
          : [inlineDatabaseValueText(raw)];
        const keys = rawKeys.length > 0 ? rawKeys : ["__empty__"];
        for (const key of keys) {
          let group = inlineGroupMap.get(key);
          if (!group) {
            group = { key, label: key === "__empty__" ? "No value" : key, records: [] };
            inlineGroupMap.set(key, group);
          }
          group.records.push(record);
        }
      }
    }
    const inlineGroups = [...inlineGroupMap.values()].sort((left, right) => {
      if (left.key === "__empty__") return 1;
      if (right.key === "__empty__") return -1;
      return left.label.localeCompare(right.label, "en-US", { numeric: true, sensitivity: "base" });
    });

    function renderInlineRow(row: OrderedSubitemRow) {
      const { record } = row;
      return (
        <tr key={record.id}>
          {visibleProperties.map((property) => {
            const value = record.properties[property.name];
            if (property.type === "formula" && formulaDisplaySettings(property).isProgress) {
              return (
                <td key={property.id}>
                  <FormulaProgressCell
                    property={property}
                    value={value}
                    ariaLabel={`${property.name} row ${record.id.slice(-4)}`}
                  />
                </td>
              );
            }
            if (property.type === "button") {
              const key = `${record.id}:${property.id}`;
              return (
                <td key={property.id}>
                  <button
                    type="button"
                    className="btn btn-sm cell-action-btn"
                    aria-label={`${property.name} row ${record.id.slice(-4)}`}
                    disabled={!editableContent || runningButton === key}
                    onClick={() => void runButton(record, property)}
                  >
                    {inlineButtonLabel(property)}
                  </button>
                </td>
              );
            }
            if (property.type === "title") {
              const titleText = inlineDatabaseValueText(value);
              return (
                <td key={property.id} className="db-title-cell">
                  <div
                    className="db-title-cell-wrap"
                    style={row.depth > 0 ? { paddingLeft: row.depth * 18 } : undefined}
                  >
                    {row.hasChildren && subitemDisplayMode === "nested" ? (
                      <button
                        type="button"
                        className="icon-btn db-subitem-toggle"
                        aria-label={`${collapsedSubitems.has(record.id) ? "Expand" : "Collapse"} sub-items of ${titleOf(record)}`}
                        aria-expanded={!collapsedSubitems.has(record.id)}
                        onClick={() => toggleInlineSubitems(record.id)}
                      >
                        <Icon name={collapsedSubitems.has(record.id) ? "chevron-right" : "chevron-down"} size={12} />
                      </button>
                    ) : row.depth > 0 ? (
                      <span className="db-subitem-spacer" aria-hidden="true" />
                    ) : null}
                    {record.pageIcon ? <PageIcon icon={record.pageIcon} size={15} /> : null}
                    {inlineLayout.wrapText ? (
                      <textarea
                        key={`${record.id}:${property.id}:${record.updatedAt}:${titleText}`}
                        className="cell-input cell-title-input cell-textarea"
                        rows={2}
                        aria-label={`${property.name} row ${record.id.slice(-4)}`}
                        defaultValue={titleText}
                        disabled={!editableContent}
                        onBlur={(event) => {
                          const raw = event.target.value;
                          if (raw === titleText) return;
                          void updateCell(record, property, raw || null);
                        }}
                      />
                    ) : (
                      <input
                        key={`${record.id}:${property.id}:${record.updatedAt}:${titleText}`}
                        className="cell-input cell-title-input"
                        aria-label={`${property.name} row ${record.id.slice(-4)}`}
                        defaultValue={titleText}
                        disabled={!editableContent}
                        onBlur={(event) => {
                          const raw = event.target.value;
                          if (raw === titleText) return;
                          void updateCell(record, property, raw || null);
                        }}
                      />
                    )}
                  </div>
                </td>
              );
            }
            if (property.type === "multi_select" || property.type === "people") {
              return (
                <td key={property.id}>
                  <MultiSelectCell
                    property={property}
                    value={value}
                    canEdit={editableContent}
                    workspaceId={props.workspaceId}
                    ariaLabel={`${property.name} row ${record.id.slice(-4)}`}
                    onChange={(next) => void updateCell(record, property, next)}
                  />
                </td>
              );
            }
            if (property.type === "relation") {
              return (
                <td key={property.id}>
                  <RelationCell
                    property={property}
                    value={value}
                    canEdit={editableContent}
                    ariaLabel={`${property.name} row ${record.id.slice(-4)}`}
                    onChange={(next) => void updateCell(record, property, next)}
                  />
                </td>
              );
            }
            if (property.type === "verification") {
              return (
                <td key={property.id}>
                  <VerificationCell
                    property={property}
                    value={value}
                    canEdit={editableContent}
                    ariaLabel={`${property.name} row ${record.id.slice(-4)}`}
                    onChange={(next) => updateCell(record, property, next)}
                  />
                </td>
              );
            }
            if (property.type === "files") {
              return (
                <td key={property.id}>
                  <FilesPropertyCell
                    property={property}
                    value={value}
                    canEdit={editableContent}
                    workspaceId={props.workspaceId}
                    compact
                    ariaLabel={`${property.name} row ${record.id.slice(-4)}`}
                    onChange={(next) => updateCell(record, property, next)}
                  />
                </td>
              );
            }
            if (property.type === "place") {
              return (
                <td key={property.id}>
                  <PlacePropertyCell
                    property={property}
                    value={value}
                    canEdit={editableContent}
                    ariaLabel={`${property.name} row ${record.id.slice(-4)}`}
                    onChange={(next) => updateCell(record, property, next)}
                  />
                </td>
              );
            }
            if (property.type === "url" || property.type === "email" || property.type === "phone") {
              return (
                <td key={property.id}>
                  <ValidatedLinkCell
                    property={property}
                    value={value}
                    canEdit={editableContent}
                    ariaLabel={`${property.name} row ${record.id.slice(-4)}`}
                    onChange={(next) => updateCell(record, property, next)}
                  />
                </td>
              );
            }
            if (INLINE_DB_READ_ONLY.has(property.type)) {
              const text =
                property.type === "formula" ? formatFormulaValue(property, value) : inlineDatabaseValueText(value);
              return (
                <td key={property.id} title={text}>
                  {text || <span className="muted">-</span>}
                </td>
              );
            }
            if (property.type === "checkbox") {
              return (
                <td key={property.id}>
                  <input
                    type="checkbox"
                    aria-label={`${property.name} row ${record.id.slice(-4)}`}
                    checked={Boolean(value)}
                    disabled={!editableContent}
                    onChange={(event) => void updateCell(record, property, event.target.checked)}
                  />
                </td>
              );
            }
            if (property.type === "select" || property.type === "status") {
              const current = inlineDatabaseValueText(value);
              return (
                <td key={property.id}>
                  {editableContent ? (
                    <StatusPillSelect
                      value={current}
                      options={property.config.options}
                      onChange={(next) => void updateCell(record, property, next)}
                      ariaLabel={`${property.name} row ${record.id.slice(-4)}`}
                    />
                  ) : (
                    <StatusPill value={current} color={optionColor(property.config.options, current)} />
                  )}
                </td>
              );
            }
            if (property.type === "date") {
              const rawDate =
                typeof value === "string"
                  ? value
                  : typeof value === "object" && value !== null && "start" in value
                    ? String((value as { start?: unknown }).start ?? "")
                    : "";
              return (
                <td key={property.id}>
                  <DateField
                    value={rawDate}
                    onChange={(next) => void updateCell(record, property, next)}
                    ariaLabel={`${property.name} row ${record.id.slice(-4)}`}
                    disabled={!editableContent}
                  />
                </td>
              );
            }
            const inputText = inlineDatabaseValueText(value);
            const inputType =
              property.type === "number"
                ? "number"
                : property.type === "email"
                  ? "email"
                  : property.type === "url" ||
                      ["google_drive_file", "figma_file", "github_pull_request", "zendesk_ticket"].includes(
                        property.type,
                      )
                    ? "url"
                    : "text";
            if (isConnectorPropertyType(property.type)) {
              return (
                <td key={property.id}>
                  <ConnectorCell
                    property={property}
                    value={value}
                    canEdit={editableContent}
                    workspaceId={props.workspaceId}
                    ariaLabel={`${property.name} row ${record.id.slice(-4)}`}
                    onChange={(next) => void updateCell(record, property, next)}
                  />
                </td>
              );
            }
            if (inlineLayout.wrapText && property.type === "rich_text") {
              return (
                <td key={property.id}>
                  <textarea
                    key={`${record.id}:${property.id}:${record.updatedAt}:${inputText}`}
                    className="cell-input cell-textarea"
                    rows={2}
                    aria-label={`${property.name} row ${record.id.slice(-4)}`}
                    defaultValue={inputText}
                    disabled={!editableContent}
                    onBlur={(event) => {
                      const raw = event.target.value;
                      if (raw === inputText) return;
                      void updateCell(record, property, raw || null);
                    }}
                  />
                </td>
              );
            }
            return (
              <td key={property.id}>
                <input
                  key={`${record.id}:${property.id}:${record.updatedAt}:${inputText}`}
                  className="cell-input"
                  type={inputType}
                  step={property.type === "number" ? "any" : undefined}
                  maxLength={property.type === "rich_text" ? 2000 : undefined}
                  aria-label={`${property.name} row ${record.id.slice(-4)}`}
                  defaultValue={inputText}
                  disabled={!editableContent}
                  onBlur={(event) => {
                    const raw = event.target.value;
                    if (raw === inputText) return;
                    const next = property.type === "number" ? (raw.trim() === "" ? null : Number(raw)) : raw || null;
                    void updateCell(record, property, next);
                  }}
                />
              </td>
            );
          })}
        </tr>
      );
    }

    return (
      <div className="table-scroll db-table-scroll inline-table-scroll">
        <table
          ref={inlineLayout.tableRef}
          className={`data-table db-table inline-database-table${inlineLayout.tableClass ? ` ${inlineLayout.tableClass}` : ""}`}
          style={inlineLayout.tableStyle}
        >
          {inlineLayout.hasWidths ? (
            <colgroup>
              {visibleProperties.map((property) => (
                <col
                  key={property.id}
                  style={{
                    width: inlineLayout.columnWidth(property.name)
                      ? `${inlineLayout.columnWidth(property.name)}px`
                      : undefined,
                  }}
                />
              ))}
            </colgroup>
          ) : null}
          <thead>
            <tr>
              {visibleProperties.map((property) => (
                <th
                  key={property.id}
                  scope="col"
                  style={
                    inlineLayout.columnWidth(property.name)
                      ? {
                          width: `${inlineLayout.columnWidth(property.name)}px`,
                          minWidth: `${inlineLayout.columnWidth(property.name)}px`,
                          maxWidth: `${inlineLayout.columnWidth(property.name)}px`,
                        }
                      : undefined
                  }
                >
                  <div className="db-th-cell">
                    <span className="db-th-content">
                      <Icon name={propertyIcon(property.type)} size={13} />
                      <span>{property.name}</span>
                    </span>
                    {editableStructure ? (
                      <>
                        <button
                          type="button"
                          className="db-col-menu-btn"
                          aria-label={`Column options ${property.name}`}
                          aria-haspopup="menu"
                          aria-expanded={inlineLayout.menuProperty === property.name}
                          onClick={(event) => {
                            event.stopPropagation();
                            inlineLayout.toggleColumnMenu(property.name);
                          }}
                        >
                          <Icon name="more-horizontal" size={14} />
                        </button>
                        <span className="col-resize-handle" {...inlineLayout.resizeHandleProps(property)} />
                      </>
                    ) : null}
                  </div>
                  {inlineLayout.menuProperty === property.name ? (
                    <div className="db-col-menu" role="menu" aria-label={`Options for ${property.name}`}>
                      <button type="button" role="menuitem" onClick={() => void inlineLayout.toggleFreeze(property)}>
                        <Icon name="lock" size={13} />{" "}
                        {inlineLayout.isFrozen(property.name) ? "Unfreeze column" : "Freeze column"}
                      </button>
                      <button type="button" role="menuitem" onClick={() => inlineLayout.resetWidth(property)}>
                        <Icon name="refresh" size={13} /> Reset width
                      </button>
                      <button type="button" role="menuitem" onClick={() => void inlineLayout.toggleWrapText()}>
                        <Icon name="type" size={13} /> {inlineLayout.wrapText ? "Unwrap text" : "Wrap text"}
                      </button>
                    </div>
                  ) : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRecords.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(1, visibleProperties.length)}
                  className="muted"
                  style={{ textAlign: "center", padding: 16 }}
                >
                  {records.length === 0
                    ? "No rows yet. Add the first row to use this table."
                    : "No rows match the current search or filter."}
                </td>
              </tr>
            ) : null}
            {inlineGroupProperty
              ? inlineGroups.map((group) => (
                  <Fragment key={group.key}>
                    <tr className="db-group-row">
                      <td className="db-group-cell" colSpan={Math.max(1, visibleProperties.length)}>
                        <span className="db-group-label">
                          <Icon name="chevron-down" size={12} /> {group.label}
                          <span className="badge badge-muted">{group.records.length}</span>
                        </span>
                      </td>
                    </tr>
                    {orderedInlineRows(group.records).map((row) => renderInlineRow(row))}
                  </Fragment>
                ))
              : orderedInlineRows(visibleRecords).map((row) => renderInlineRow(row))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="inline-database">
      <div className="row-between inline-db-header">
        <div className="row" style={{ gap: 8 }}>
          <PageIcon icon={dbIcon ?? "database"} size={20} />
          <strong className="inline-db-title">{bundle.database.name}</strong>
        </div>
        <div className="row inline-db-actions" style={{ gap: 6 }}>
          <div className="db-menu-wrapper" ref={filterPanelRef}>
            <button
              type="button"
              className={`icon-btn db-icon-action${filterPanelOpen ? " active" : ""}`}
              aria-label="Filter and sort"
              title="Filter and sort"
              aria-haspopup="dialog"
              aria-expanded={filterPanelOpen}
              onClick={() => setFilterPanelOpen((open) => !open)}
            >
              <Icon name="sliders" size={16} />
            </button>
            {filterPanelOpen ? (
              <div className="db-view-popover inline-filter-popover" role="dialog" aria-label="Filter and sort">
                <div className="db-popover-field">
                  <label className="label" htmlFor="inline-search-records">
                    Search
                  </label>
                  <input
                    id="inline-search-records"
                    className="input input-sm"
                    placeholder="Search rows..."
                    aria-label="Search rows"
                    value={rowSearch}
                    onChange={(event) => setRowSearch(event.target.value)}
                  />
                </div>
                <div className="db-popover-field">
                  <span className="label">Filter</span>
                  <SelectMenu
                    value={filterProperty}
                    ariaLabel="Filter by property"
                    options={[
                      { value: "", label: "Filter by property", icon: "search" },
                      ...properties.map((property) => ({
                        value: property.name,
                        label: property.name,
                        icon: propertyIcon(property.type),
                      })),
                    ]}
                    onChange={setFilterProperty}
                  />
                  {filterProperty ? (
                    <input
                      className="input input-sm"
                      placeholder="Contains..."
                      aria-label="Filter value"
                      value={filterValue}
                      onChange={(event) => setFilterValue(event.target.value)}
                    />
                  ) : null}
                </div>
                <div className="db-popover-field">
                  <span className="label">Sort</span>
                  <SelectMenu
                    value={sortProperty}
                    ariaLabel="Sort by"
                    options={[
                      { value: "", label: "Sort by property", icon: "sliders" },
                      ...properties.map((property) => ({
                        value: property.name,
                        label: property.name,
                        icon: propertyIcon(property.type),
                      })),
                    ]}
                    onChange={setSortProperty}
                  />
                  {sortProperty ? (
                    <button
                      type="button"
                      className="btn btn-sm db-sort-toggle"
                      onClick={() =>
                        setSortDirection((current) => (current === "ascending" ? "descending" : "ascending"))
                      }
                    >
                      <Icon name={sortDirection === "ascending" ? "arrow-up" : "arrow-down"} size={13} />
                      {sortDirection === "ascending" ? "Ascending" : "Descending"}
                    </button>
                  ) : null}
                </div>
                <div className="db-popover-status">
                  <span className="small muted">
                    {visibleRecords.length} of {records.length} record(s)
                  </span>
                  {rowSearch || filterProperty || sortProperty ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        setRowSearch("");
                        setFilterProperty("");
                        setFilterValue("");
                        setSortProperty("");
                        setSortDirection("ascending");
                      }}
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
          {editableStructure && activeView ? (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              aria-label="View settings"
              onClick={() => setViewSettingsOpen(true)}
            >
              <Icon name="settings" size={13} /> Settings
            </button>
          ) : null}
          {editableStructure ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPropertyManagerOpen(true)}>
              <Icon name="type" size={13} /> Properties
            </button>
          ) : null}
          {editableContent && activeView?.type !== "form" ? (
            <button
              type="button"
              className="btn btn-primary btn-sm inline-db-new-btn"
              aria-label="New row"
              disabled={busy}
              onClick={() => void addRow()}
            >
              <Icon name="plus" size={14} /> New
            </button>
          ) : null}
          <Link
            to={`/app/db/${bundle.database.id}`}
            className="btn btn-sm btn-ghost inline-db-open-link"
            title="Open full database"
          >
            <Icon name="arrow-right" size={14} /> <span className="inline-db-open-label">Open full database</span>
          </Link>
        </div>
      </div>
      {bundle.views.length > 1 ? (
        <div className="db-views inline-db-views" role="tablist" aria-label="Database views">
          {bundle.views.map((view) => {
            const active = view.id === activeView?.id;
            return (
              <button
                key={view.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`view-tab${active ? " active" : ""}`}
                onClick={() => selectView(view.id)}
              >
                <Icon name={INLINE_VIEW_ICONS[view.type] ?? "table"} size={13} />
                {view.name}
              </button>
            );
          })}
        </div>
      ) : null}
      {!activeView ? (
        <div className="panel small">This database has no views.</div>
      ) : !result && activeView.type !== "form" ? (
        <div className="panel small">Loading rows...</div>
      ) : activeView.type === "table" ? (
        renderInlineTable()
      ) : activeView.type === "chart" ? (
        <ChartView records={visibleRecords} view={activeView} properties={properties} />
      ) : activeView.type === "board" ? (
        <BoardView
          records={visibleRecords}
          properties={properties}
          view={activeView}
          titleOf={titleOf}
          canEdit={editableContent}
          onOpen={setPeekRecordId}
          onUpdate={(record, property, value) => void updateCell(record, property, value)}
          onAdd={(groupValue) => {
            const groupProperty = String(
              activeView.config.boardGroupProperty ?? activeView.config.groupBy ?? "",
            ).trim();
            if (groupProperty && groupValue !== "__empty__") void addRow({ [groupProperty]: groupValue });
            else void addRow();
          }}
        />
      ) : activeView.type === "gallery" ? (
        <GalleryView
          records={visibleRecords}
          properties={visibleProperties}
          titleOf={titleOf}
          onOpen={setPeekRecordId}
          viewConfig={activeView.config}
        />
      ) : activeView.type === "list" ? (
        <ListView
          records={visibleRecords}
          properties={visibleProperties}
          titleOf={titleOf}
          onOpen={setPeekRecordId}
          viewConfig={activeView.config}
        />
      ) : activeView.type === "feed" ? (
        <FeedView records={visibleRecords} properties={visibleProperties} titleOf={titleOf} onOpen={setPeekRecordId} />
      ) : activeView.type === "dashboard" ? (
        <DashboardView dashboard={result?.dashboard ?? []} titleOf={titleOf} />
      ) : activeView.type === "calendar" ? (
        <CalendarView
          records={visibleRecords}
          properties={properties}
          dateProperty={String(
            activeView.config.dateProperty ?? properties.find((property) => property.type === "date")?.name ?? "",
          )}
          titleOf={titleOf}
          cursor={calendarCursor}
          setCursor={setCalendarCursor}
          onOpen={setPeekRecordId}
          onAddOnDate={(date) => {
            const dateProperty =
              properties.find(
                (property) =>
                  property.name === String(activeView.config.dateProperty ?? "") && property.type === "date",
              ) ?? properties.find((property) => property.type === "date");
            if (dateProperty) void addRow({ [dateProperty.name]: date });
          }}
          canEdit={editableContent}
        />
      ) : activeView.type === "timeline" ? (
        <TimelineView
          records={visibleRecords}
          properties={properties}
          startProperty={String(
            activeView.config.startDateProperty ??
              activeView.config.dateProperty ??
              properties.find((property) => property.type === "date")?.name ??
              "",
          )}
          endProperty={
            typeof activeView.config.endDateProperty === "string" ? activeView.config.endDateProperty : undefined
          }
          titleOf={titleOf}
          onOpen={setPeekRecordId}
        />
      ) : activeView.type === "map" ? (
        <MapView
          records={visibleRecords}
          properties={properties}
          placeProperty={
            typeof activeView.config.placeProperty === "string" ? activeView.config.placeProperty : undefined
          }
          titleOf={titleOf}
          onOpen={setPeekRecordId}
        />
      ) : activeView.type === "form" ? (
        <FormView
          view={activeView}
          properties={properties}
          databaseId={bundle.database.id}
          canEdit={editableStructure}
          onSaved={() => void load()}
          preview={formPreview}
          setPreview={setFormPreview}
        />
      ) : null}
      {editableContent && activeView?.type === "table" ? (
        <button
          type="button"
          className="inline-new-page-btn"
          aria-label="New page"
          disabled={busy}
          onClick={() => void addRow()}
        >
          <Icon name="plus" size={14} /> New page
        </button>
      ) : null}
      {viewSettingsOpen && activeView ? (
        <ViewSettingsModal
          view={activeView}
          properties={layoutAllProperties}
          canEditContent={editableContent}
          canEditStructure={editableStructure}
          canDelete={bundle.views.length > 1}
          onClose={() => setViewSettingsOpen(false)}
          onSaved={async () => {
            setViewSettingsOpen(false);
            await load();
          }}
          onDeleted={() => {
            setViewSettingsOpen(false);
            setActiveViewId("");
            props.onUpdate?.({ content: { ...props.block.content, viewId: "" } });
          }}
        />
      ) : null}
      {propertyManagerOpen ? (
        <PropertyManager
          workspaceId={props.workspaceId}
          databaseId={bundle.database.id}
          dataSources={bundle.dataSources}
          activeDs={dataSource}
          canEdit={editableStructure}
          onClose={() => setPropertyManagerOpen(false)}
          onChanged={() => {
            void load();
          }}
        />
      ) : null}
      {peekRecordId ? (
        <RecordPeek
          recordId={peekRecordId}
          properties={properties}
          canEdit={editableContent}
          workspaceId={props.workspaceId}
          onClose={() => setPeekRecordId(null)}
          onChanged={() => void load()}
          onDelete={(id) => {
            void api
              .delete(`/api/records/${id}`)
              .then(() => {
                setPeekRecordId(null);
                return load();
              })
              .catch((caught) => notify(errorMessage(caught), "error"));
          }}
        />
      ) : null}
    </div>
  );
}

function SimpleTable(props: {
  block: Block;
  editable: boolean;
  onUpdate: (patch: { content?: Record<string, unknown> }) => void;
}) {
  const rawRows = simpleTableRows(props.block);
  const initialRows =
    rawRows.length > 0
      ? rawRows
      : [
          ["", ""],
          ["", ""],
        ];
  const columnCount = Math.max(1, ...initialRows.map((row) => row.length));
  const normalized = initialRows.map((row) => Array.from({ length: columnCount }, (_, index) => row[index] ?? ""));
  const storedWidths = simpleTableColumnWidths(props.block.content.columnWidths, columnCount);
  const widthsKey = storedWidths.join(",");
  const [widths, setWidths] = useState<number[]>(storedWidths);
  useEffect(() => {
    setWidths(storedWidths);
    // Widths are driven by persisted block content; drag changes commit on pointer up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widthsKey]);
  const headerRow = props.block.content.headerRow !== false;
  const headerColumn = props.block.content.headerColumn === true;
  const totalWidth = widths.reduce((sum, width) => sum + width, 0);

  function setCell(rowIndex: number, colIndex: number, value: string) {
    const next = normalized.map((row, r) =>
      r === rowIndex ? row.map((cell, c) => (c === colIndex ? value : cell)) : row,
    );
    props.onUpdate({ content: { rows: next } });
  }
  function addRow() {
    props.onUpdate({
      content: { rows: [...normalized, Array.from({ length: columnCount }, () => "")] },
    });
  }
  function addColumn() {
    const nextRows = normalized.map((row) => [...row, ""]);
    const nextWidths = [...widths, SIMPLE_TABLE_DEFAULT_COLUMN_WIDTH];
    setWidths(nextWidths);
    props.onUpdate({ content: { rows: nextRows, columnWidths: nextWidths } });
  }
  function removeLastRow() {
    if (normalized.length <= 1) return;
    props.onUpdate({ content: { rows: normalized.slice(0, -1) } });
  }
  function removeLastColumn() {
    if (columnCount <= 1) return;
    const nextRows = normalized.map((row) => row.slice(0, -1));
    const nextWidths = widths.slice(0, -1);
    setWidths(nextWidths);
    props.onUpdate({ content: { rows: nextRows, columnWidths: nextWidths } });
  }
  function moveColumn(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= columnCount) return;
    const nextRows = normalized.map((row) => {
      const next = [...row];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
    const nextWidths = [...widths];
    [nextWidths[index], nextWidths[target]] = [nextWidths[target]!, nextWidths[index]!];
    setWidths(nextWidths);
    props.onUpdate({ content: { rows: nextRows, columnWidths: nextWidths } });
  }
  function resetColumnWidth(index: number) {
    const nextWidths = widths.map((width, widthIndex) =>
      widthIndex === index ? SIMPLE_TABLE_DEFAULT_COLUMN_WIDTH : width,
    );
    setWidths(nextWidths);
    props.onUpdate({ content: { columnWidths: nextWidths } });
  }
  function changeColumnWidth(index: number, width: number) {
    const nextWidths = widths.map((current, widthIndex) =>
      widthIndex === index ? clampSimpleTableColumnWidth(width) : current,
    );
    setWidths(nextWidths);
    props.onUpdate({ content: { columnWidths: nextWidths } });
  }
  function beginColumnResize(event: ReactPointerEvent<HTMLSpanElement>, index: number) {
    if (!props.editable) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = widths[index] ?? SIMPLE_TABLE_DEFAULT_COLUMN_WIDTH;
    let latest = [...widths];
    const onMove = (moveEvent: PointerEvent) => {
      latest = latest.map((width, widthIndex) =>
        widthIndex === index ? clampSimpleTableColumnWidth(startWidth + moveEvent.clientX - startX) : width,
      );
      setWidths([...latest]);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    const onUp = () => {
      cleanup();
      setWidths(latest);
      props.onUpdate({ content: { columnWidths: latest } });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  return (
    <div className="simple-table-block">
      <div className="table-scroll">
        <table className="block-table simple-table-grid" style={{ tableLayout: "fixed", width: `${totalWidth}px` }}>
          <colgroup>
            {widths.map((width, index) => (
              <col key={index} style={{ width }} />
            ))}
          </colgroup>
          <tbody>
            {normalized.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, colIndex) => {
                  const isHeader = (headerRow && rowIndex === 0) || (headerColumn && colIndex === 0);
                  const CellTag = isHeader ? "th" : "td";
                  const scope =
                    headerRow && rowIndex === 0 ? "col" : headerColumn && colIndex === 0 ? "row" : undefined;
                  return (
                    <CellTag key={colIndex} scope={scope} className="simple-table-cell">
                      <input
                        className="cell-input"
                        aria-label={`Cell ${rowIndex + 1},${colIndex + 1}`}
                        defaultValue={cell}
                        key={`${rowIndex}:${colIndex}:${cell}`}
                        disabled={!props.editable}
                        onBlur={(event) => {
                          if (event.target.value !== cell) setCell(rowIndex, colIndex, event.target.value);
                        }}
                      />
                      {props.editable && rowIndex === 0 ? (
                        <span
                          role="separator"
                          aria-orientation="vertical"
                          aria-label={`Resize column ${colIndex + 1}`}
                          aria-valuemin={80}
                          aria-valuemax={640}
                          aria-valuenow={Math.round(widths[colIndex] ?? SIMPLE_TABLE_DEFAULT_COLUMN_WIDTH)}
                          aria-valuetext={`${Math.round(widths[colIndex] ?? SIMPLE_TABLE_DEFAULT_COLUMN_WIDTH)} pixels`}
                          tabIndex={0}
                          className="simple-table-column-resize"
                          title="Drag to resize column. Double-click to reset."
                          onPointerDown={(event) => beginColumnResize(event, colIndex)}
                          onDoubleClick={(event) => {
                            event.preventDefault();
                            resetColumnWidth(colIndex);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                              event.preventDefault();
                              const step = event.shiftKey ? 64 : 16;
                              changeColumnWidth(
                                colIndex,
                                (widths[colIndex] ?? SIMPLE_TABLE_DEFAULT_COLUMN_WIDTH) +
                                  (event.key === "ArrowRight" ? step : -step),
                              );
                            }
                          }}
                        />
                      ) : null}
                    </CellTag>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.editable ? (
        <div className="simple-table-controls">
          <div className="row simple-table-option-row" role="group" aria-label="Table options">
            <button
              type="button"
              className="btn btn-sm"
              aria-pressed={headerRow}
              onClick={() => props.onUpdate({ content: { headerRow: !headerRow } })}
            >
              Header row
            </button>
            <button
              type="button"
              className="btn btn-sm"
              aria-pressed={headerColumn}
              onClick={() => props.onUpdate({ content: { headerColumn: !headerColumn } })}
            >
              Header column
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={removeLastRow}
              disabled={normalized.length <= 1}
            >
              <Icon name="minus" size={13} /> Last row
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={removeLastColumn}
              disabled={columnCount <= 1}
            >
              <Icon name="minus" size={13} /> Last column
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={addRow}>
              <Icon name="plus" size={13} /> Row
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={addColumn}>
              <Icon name="plus" size={13} /> Column
            </button>
          </div>
          {columnCount > 1 ? (
            <div className="simple-table-column-order" role="group" aria-label="Column order">
              {Array.from({ length: columnCount }, (_, index) => (
                <div key={index} className="simple-table-column-control">
                  <span className="small muted">Column {index + 1}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Move column ${index + 1} left`}
                    title="Move column left"
                    disabled={index === 0}
                    onClick={() => moveColumn(index, -1)}
                  >
                    <Icon name="chevron-left" size={13} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Move column ${index + 1} right`}
                    title="Move column right"
                    disabled={index === columnCount - 1}
                    onClick={() => moveColumn(index, 1)}
                  >
                    <Icon name="chevron-right" size={13} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ColumnListBlock(props: {
  block: Block;
  canManage: boolean;
  depth: number;
  onRefresh?: () => Promise<void>;
  renderChildBlocks?: (blocks: Block[], depth: number) => ReactNode;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const columns = props.block.children ?? [];
  const pageId = props.block.pageId;

  async function addColumn() {
    if (!props.canManage || busy) return;
    setBusy(true);
    try {
      const createdColumn = await api.post<{ block: Block }>(`/api/pages/${pageId}/blocks`, {
        type: "column",
        parentId: props.block.id,
        richText: [],
      });
      const createdParagraph = await api.post<{ block: Block }>(`/api/pages/${pageId}/blocks`, {
        type: "paragraph",
        parentId: createdColumn.block.id,
        richText: [],
      });
      await props.onRefresh?.();
      window.setTimeout(() => {
        const element = document.querySelector<HTMLElement>(
          `.block-row[data-block-id="${createdParagraph.block.id}"] .block-editable`,
        );
        element?.focus();
      }, 60);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }

  async function removeColumn(column: Block, index: number) {
    if (!props.canManage || busy || columns.length <= 1) return;
    const hasChildren = (column.children?.length ?? 0) > 0;
    if (hasChildren) {
      const approved = await confirm({
        title: `Remove column ${index + 1}`,
        message: "Remove this column and all of its content from the page?",
        confirmLabel: "Remove column",
        danger: true,
      });
      if (!approved) return;
    }
    setBusy(true);
    try {
      await api.delete(`/api/blocks/${column.id}`);
      await props.onRefresh?.();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="block-columns-wrap">
      <div className="block-columns-toolbar">
        <span className="small muted">
          {columns.length} {columns.length === 1 ? "column" : "columns"}
        </span>
        {props.canManage ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-label="Add column"
            disabled={busy}
            onClick={() => void addColumn()}
          >
            <Icon name="plus" size={13} /> Add column
          </button>
        ) : null}
      </div>
      <div className="block-columns">
        {columns.map((column, index) => (
          <div key={column.id} className="block-column">
            <div className="block-column-header">
              <span className="small muted">Column {index + 1}</span>
              {props.canManage && columns.length > 1 ? (
                <button
                  type="button"
                  className="icon-btn block-column-remove"
                  aria-label={`Remove column ${index + 1}`}
                  title="Remove column"
                  disabled={busy}
                  onClick={() => void removeColumn(column, index)}
                >
                  <Icon name="x" size={13} />
                </button>
              ) : null}
            </div>
            {column.children && column.children.length > 0 ? (
              props.renderChildBlocks?.(column.children, props.depth + 1)
            ) : (
              <span className="small muted">Empty column</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function TabGroupBlock(props: {
  block: Block;
  editable: boolean;
  canManage?: boolean;
  depth: number;
  onUpdate: (patch: {
    richText?: RichTextSpan[];
    content?: Record<string, unknown>;
    type?: string;
  }) => void | Promise<void>;
  onRefresh?: () => Promise<void>;
  renderChildBlocks?: (blocks: Block[], depth: number) => ReactNode;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tabs = (props.block.children ?? []).filter((child) => child.type === "tab");
  const configuredLabels = Array.isArray(props.block.content.tabs)
    ? (props.block.content.tabs as unknown[]).map(String)
    : [];
  const labels = tabs.map((_, index) => configuredLabels[index] ?? `Tab ${index + 1}`);
  const activeIndex = Math.min(active, Math.max(0, tabs.length - 1));
  const activeTab = tabs[activeIndex];
  const pageId = props.block.pageId;

  function selectTab(index: number, moveFocus = false) {
    if (tabs.length === 0) return;
    const next = Math.max(0, Math.min(tabs.length - 1, index));
    setActive(next);
    if (moveFocus) tabRefs.current[next]?.focus();
  }

  async function addTab() {
    if (!props.canManage || busy) return;
    setBusy(true);
    try {
      const createdTab = await api.post<{ block: Block }>(`/api/pages/${pageId}/blocks`, {
        type: "tab",
        parentId: props.block.id,
        richText: [],
      });
      const createdParagraph = await api.post<{ block: Block }>(`/api/pages/${pageId}/blocks`, {
        type: "paragraph",
        parentId: createdTab.block.id,
        richText: [],
      });
      let nextNumber = tabs.length + 1;
      while (labels.includes(`Tab ${nextNumber}`)) nextNumber += 1;
      const nextLabels = [...labels, `Tab ${nextNumber}`];
      await Promise.resolve(props.onUpdate({ content: { tabs: nextLabels } }));
      setActive(tabs.length);
      await props.onRefresh?.();
      window.setTimeout(() => {
        const element = document.querySelector<HTMLElement>(
          `.block-row[data-block-id="${createdParagraph.block.id}"] .block-editable`,
        );
        element?.focus();
      }, 60);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }

  async function removeActiveTab() {
    if (!props.canManage || busy || tabs.length <= 1 || !activeTab) return;
    const approve = await confirm({
      title: `Remove ${labels[activeIndex] ?? "tab"}`,
      message: "Remove this tab and all of its content?",
      confirmLabel: "Remove tab",
      danger: true,
    });
    if (!approve) return;
    setBusy(true);
    try {
      await api.delete(`/api/blocks/${activeTab.id}`);
      const nextLabels = labels.filter((_, index) => index !== activeIndex);
      await Promise.resolve(props.onUpdate({ content: { tabs: nextLabels } }));
      setActive(Math.max(0, Math.min(activeIndex, tabs.length - 2)));
      await props.onRefresh?.();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="block-tabs">
      <div className="block-tabs-header" role="tablist" aria-label="Tabs">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            ref={(element) => {
              tabRefs.current[index] = element;
            }}
            type="button"
            role="tab"
            id={`tab-button-${props.block.id}-${index}`}
            aria-selected={index === activeIndex}
            aria-controls={`tab-panel-${props.block.id}`}
            tabIndex={index === activeIndex ? 0 : -1}
            className={`block-tab-button${index === activeIndex ? " active" : ""}`}
            onClick={() => selectTab(index)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                selectTab((activeIndex + 1) % tabs.length, true);
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                selectTab((activeIndex - 1 + tabs.length) % tabs.length, true);
              } else if (event.key === "Home") {
                event.preventDefault();
                selectTab(0, true);
              } else if (event.key === "End") {
                event.preventDefault();
                selectTab(tabs.length - 1, true);
              }
            }}
          >
            {labels[index]}
          </button>
        ))}
        {props.canManage ? (
          <button
            type="button"
            className="icon-btn block-tab-add"
            aria-label="Add tab"
            title="Add tab"
            disabled={busy}
            onClick={() => void addTab()}
          >
            <Icon name="plus" size={14} />
          </button>
        ) : null}
        {props.editable ? (
          <input
            className="input input-sm block-tab-rename"
            aria-label="Active tab label"
            maxLength={60}
            value={labels[activeIndex] ?? ""}
            onChange={(event) => {
              const next = tabs.map((_, index) => (index === activeIndex ? event.target.value : (labels[index] ?? "")));
              props.onUpdate({ content: { tabs: next } });
            }}
          />
        ) : null}
        {props.canManage && tabs.length > 1 ? (
          <button
            type="button"
            className="icon-btn block-tab-remove"
            aria-label="Remove current tab"
            title="Remove current tab"
            disabled={busy}
            onClick={() => void removeActiveTab()}
          >
            <Icon name="x" size={14} />
          </button>
        ) : null}
      </div>
      <div
        className="block-tab-panel"
        id={`tab-panel-${props.block.id}`}
        role="tabpanel"
        aria-labelledby={`tab-button-${props.block.id}-${activeIndex}`}
        aria-label={labels[activeIndex] ?? "Tab panel"}
      >
        {activeTab && activeTab.children && activeTab.children.length > 0 ? (
          props.renderChildBlocks?.(activeTab.children, props.depth + 1)
        ) : (
          <span className="small muted">Empty tab</span>
        )}
      </div>
    </div>
  );
}

const ACTION_TYPE_ICONS: Record<string, IconName> = {
  insert_blocks: "plus",
  add_page: "file-text",
  edit_pages: "settings",
  send_notification: "bell",
  send_mail: "mail",
  send_webhook: "plug",
  show_confirmation: "shield",
  open_page: "file-text",
  open_url: "globe",
  define_variables: "sigma",
  duplicate_page: "copy",
  add_record: "database",
  run_automation: "zap",
  archive_page: "archive",
  delete_page: "trash",
  edit_properties: "settings",
};

const ACTION_TYPE_DESCRIPTIONS: Record<string, string> = {
  insert_blocks: "Add Markdown blocks to this page",
  add_page: "Create a page in a database",
  edit_pages: "Update pages matching filters",
  send_notification: "Notify workspace members",
  send_mail: "Send email from your connected account",
  send_webhook: "POST JSON to a webhook URL",
  show_confirmation: "Ask for confirmation before running",
  open_page: "Open a page in Lume",
  open_url: "Open an external URL",
  define_variables: "Create reusable template or formula variables",
  duplicate_page: "Duplicate this page",
  add_record: "Add a record to a database",
  run_automation: "Run a workspace automation",
};

function propertyTypeIcon(type: string): IconName {
  if (type === "title" || type === "rich_text") return "type";
  if (type === "number") return "hash";
  if (type === "select" || type === "status") return "circle-dot";
  if (type === "multi_select") return "list";
  if (type === "date" || type === "created_time" || type === "last_edited_time") return "calendar";
  if (type === "checkbox") return "check-circle";
  if (type === "url" || type === "relation") return "link";
  if (type === "email") return "mail";
  if (type === "people" || type === "created_by" || type === "last_edited_by") return "user";
  if (type === "files") return "paperclip";
  if (type === "formula") return "sigma";
  if (type === "rollup") return "trending-up";
  if (type === "button") return "play";
  return "file-text";
}

function ButtonBlock(props: {
  block: Block;
  pageId: string;
  workspaceId: string;
  editable: boolean;
  onUpdate: (patch: { richText?: RichTextSpan[]; content?: Record<string, unknown> }) => void;
  onRefresh?: () => Promise<void>;
}) {
  const { notify } = useToast();
  const [editing, setEditing] = useState(false);
  const [running, setRunning] = useState(false);
  const [pendingConfirmation, setPendingConfirmation] = useState<string | null>(null);
  const [databases, setDatabases] = useState<Array<{ id: string; name: string }>>([]);
  const [members, setMembers] = useState<Array<{ userId: string; name: string; email: string }>>([]);
  const [automations, setAutomations] = useState<Array<{ id: string; name: string }>>([]);
  const [databaseProperties, setDatabaseProperties] = useState<
    Record<string, Array<{ name: string; type: string; config: Record<string, unknown> }>>
  >({});
  useEffect(() => {
    if (!editing) return;
    let cancelled = false;
    api
      .get<{ databases: Array<{ id: string; name: string }> }>(`/api/workspaces/${props.workspaceId}/databases`)
      .then(async (result) => {
        if (cancelled) return;
        setDatabases(result.databases);
        const entries = await Promise.all(
          result.databases.map(async (database) => {
            try {
              const detail = await api.get<{
                database: {
                  dataSources: Array<{
                    properties: Array<{ name: string; type: string; config?: Record<string, unknown> }>;
                  }>;
                };
              }>(`/api/databases/${database.id}`);
              return [
                database.id,
                (detail.database.dataSources[0]?.properties ?? []).map((property) => ({
                  name: property.name,
                  type: property.type,
                  config: property.config ?? {},
                })),
              ] as const;
            } catch {
              return [database.id, []] as const;
            }
          }),
        );
        if (!cancelled) setDatabaseProperties(Object.fromEntries(entries));
      })
      .catch(() => undefined);
    api
      .get<{ members: Array<{ userId: string; name: string; email: string }> }>(
        `/api/workspaces/${props.workspaceId}/members`,
      )
      .then((result) => {
        if (!cancelled)
          setMembers(
            result.members.map((member) => ({ userId: member.userId, name: member.name, email: member.email })),
          );
      })
      .catch(() => undefined);
    api
      .get<{ automations: Array<{ id: string; name: string }> }>(`/api/workspaces/${props.workspaceId}/automations`)
      .then((result) => {
        if (!cancelled) setAutomations(result.automations.map((item) => ({ id: item.id, name: item.name })));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [editing, props.workspaceId]);
  const actions = Array.isArray(props.block.content.actions)
    ? (props.block.content.actions as Array<{ type: string; config?: Record<string, unknown> }>)
    : [];
  const label = blockText(props.block) || "Run button";
  const actionTypes: ReadonlyArray<readonly [string, string]> = [
    ["insert_blocks", "Insert blocks"],
    ["add_page", "Add page to"],
    ["edit_pages", "Edit pages in"],
    ["send_notification", "Send notification to"],
    ["send_mail", "Send mail to"],
    ["send_webhook", "Send webhook"],
    ["show_confirmation", "Show confirmation"],
    ["open_page", "Open page"],
    ["open_url", "Open URL"],
    ["define_variables", "Define variables"],
    ["duplicate_page", "Duplicate page"],
    ["add_record", "Add database record"],
    ["run_automation", "Run automation"],
  ];
  const valueKey: Record<string, string> = {
    insert_blocks: "text",
    open_url: "url",
    open_page: "pageId",
    add_page: "title",
    show_confirmation: "message",
    add_record: "title",
    run_automation: "automationId",
    send_notification: "message",
    send_webhook: "url",
  };
  const valuePlaceholder: Record<string, string> = {
    insert_blocks: "Text inserted by the button",
    open_url: "https://example.com",
    open_page: "Page ID",
    add_page: "New page title",
    show_confirmation: "Confirmation message",
    add_record: "New record title",
    run_automation: "Automation ID",
    send_notification: "Notification message",
    send_webhook: "https://example.com/webhook",
  };
  const valueLabel: Record<string, string> = {
    insert_blocks: "Text",
    open_url: "URL",
    open_page: "Page ID",
    add_page: "Page title",
    show_confirmation: "Message",
    add_record: "Record title",
    run_automation: "Automation",
    send_notification: "Message",
    send_webhook: "URL",
  };
  function defaultConfig(type: string): Record<string, unknown> {
    if (type === "insert_blocks") return { text: "Text inserted by button", placement: "below" };
    if (type === "open_url") return { url: "https://example.com" };
    if (type === "open_page") return { pageId: props.pageId, useCreatedPage: false };
    if (type === "add_page")
      return { databaseId: databases[0]?.id ?? "", title: "New page", content: "", propertyEdits: [] };
    if (type === "edit_pages")
      return {
        databaseId: databases[0]?.id ?? "",
        filters: [{ property: "", operator: "equals", value: "" }],
        propertyEdits: [{ property: "", value: "" }],
      };
    if (type === "add_record") return { databaseId: databases[0]?.id ?? "", title: "New record", propertyEdits: [] };
    if (type === "show_confirmation") return { message: "Are you sure you want to continue?" };
    if (type === "run_automation") return { automationId: "" };
    if (type === "send_notification")
      return {
        recipientIds: [],
        title: "Button: {{button.label}}",
        message: "Notification from {{button.label}}",
      };
    if (type === "send_mail")
      return {
        to: "",
        cc: "",
        bcc: "",
        subject: "Message from {{button.label}}",
        message: "",
        displayName: "",
        replyTo: "",
      };
    if (type === "send_webhook") return { url: "https://example.com/webhook", payload: "{}" };
    if (type === "define_variables") return { variables: [{ name: "variable_1", value: "", formula: false }] };
    return {};
  }
  function updateActions(next: Array<{ type: string; config?: Record<string, unknown> }>) {
    props.onUpdate({ content: { actions: next } });
  }
  function setActionConfig(index: number, patch: Record<string, unknown>) {
    updateActions(
      actions.map((item, itemIndex) =>
        itemIndex === index ? { ...item, config: { ...(item.config ?? {}), ...patch } } : item,
      ),
    );
  }
  function updateActionList(key: string, index: number, next: unknown[]) {
    setActionConfig(index, { [key]: next });
  }
  function actionInput(
    action: { type: string; config?: Record<string, unknown> },
    index: number,
    key: string,
    fieldLabel: string,
    placeholder: string,
    options?: { multiline?: boolean; primary?: boolean; inputType?: string },
  ) {
    const value = String(action.config?.[key] ?? "");
    const id = `button-action-${props.block.id}-${index}-${key}`;
    const ariaLabel = options?.primary
      ? `Button action value ${index + 1}`
      : `Button action ${fieldLabel} ${index + 1}`;
    const inputKey = `${index}:${action.type}:${key}:${value}`;
    return (
      <div className="button-action-field">
        <label className="label" htmlFor={id}>
          {fieldLabel}
        </label>
        {options?.multiline ? (
          <textarea
            id={id}
            className="textarea textarea-sm"
            rows={2}
            aria-label={ariaLabel}
            placeholder={placeholder}
            defaultValue={value}
            key={inputKey}
            onBlur={(event) => {
              if (event.target.value === String(action.config?.[key] ?? "")) return;
              setActionConfig(index, { [key]: event.target.value });
            }}
          />
        ) : (
          <input
            id={id}
            className="input input-sm"
            type={options?.inputType ?? "text"}
            aria-label={ariaLabel}
            placeholder={placeholder}
            defaultValue={value}
            key={inputKey}
            onBlur={(event) => {
              if (event.target.value === String(action.config?.[key] ?? "")) return;
              setActionConfig(index, { [key]: event.target.value });
            }}
          />
        )}
      </div>
    );
  }
  function databaseSelect(action: { type: string; config?: Record<string, unknown> }, index: number) {
    const databaseId = String(action.config?.databaseId ?? "");
    const options: SelectMenuOption[] = [
      { value: "", label: "Select database…", icon: "database" },
      ...databases.map((database) => ({ value: database.id, label: database.name, icon: "database" as IconName })),
    ];
    if (databaseId && !databases.some((database) => database.id === databaseId)) {
      options.push({ value: databaseId, label: "Current database", icon: "database" });
    }
    return (
      <div className="button-action-field">
        <label className="label" htmlFor={`button-db-${props.block.id}-${index}`}>
          Database
        </label>
        <SelectMenu
          id={`button-db-${props.block.id}-${index}`}
          value={databaseId}
          options={options}
          onChange={(value) => {
            if (value === databaseId) return;
            const patch: Record<string, unknown> = { databaseId: value };
            if (action.type === "add_record" || action.type === "add_page" || action.type === "edit_pages") {
              patch.propertyEdits = [];
            }
            if (action.type === "edit_pages") {
              patch.filters = [{ property: "", operator: "equals", value: "" }];
            }
            setActionConfig(index, patch);
          }}
          ariaLabel={`Button action database ${index + 1}`}
        />
      </div>
    );
  }
  function propertyEditsFor(action: { config?: Record<string, unknown> }): Array<{ property: string; value: string }> {
    if (Array.isArray(action.config?.propertyEdits)) {
      return (action.config.propertyEdits as unknown[])
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map((item) => ({ property: String(item.property ?? ""), value: String(item.value ?? "") }));
    }
    const legacy = action.config?.properties;
    if (legacy && typeof legacy === "object" && !Array.isArray(legacy)) {
      return Object.entries(legacy as Record<string, unknown>).map(([property, value]) => ({
        property,
        value: value === null || value === undefined ? "" : String(value),
      }));
    }
    return [];
  }
  function renderPropertyEdits(action: { config?: Record<string, unknown> }, index: number, databaseId: string) {
    const properties = databaseProperties[databaseId] ?? [];
    const edits = propertyEditsFor(action);
    const writableProperties = properties.filter(
      (property) => !["formula", "rollup", "button"].includes(property.type),
    );
    const baseOptions: SelectMenuOption[] = [
      { value: "", label: "Property…", icon: "type" },
      ...writableProperties.map((property) => ({
        value: property.name,
        label: property.name,
        icon: propertyTypeIcon(property.type),
      })),
    ];
    return (
      <div className="button-action-subsection">
        <span className="button-config-section-label">Properties</span>
        {edits.map((edit, editIndex) => {
          const propertyOptions = [...baseOptions];
          const property = properties.find((item) => item.name === edit.property);
          if (edit.property && !property) {
            propertyOptions.push({ value: edit.property, label: edit.property, icon: "type" });
          }
          const propertyType = property?.type ?? "text";
          const valueLabel = `Button property value ${index + 1}.${editIndex + 1}`;
          const setValue = (value: string) =>
            updateActionList(
              "propertyEdits",
              index,
              edits.map((item, itemIndex) => (itemIndex === editIndex ? { ...item, value } : item)),
            );
          const placeholder =
            propertyType === "number"
              ? "e.g. 42 or a variable"
              : propertyType === "url"
                ? "https://example.com"
                : propertyType === "email"
                  ? "name@example.com"
                  : propertyType === "phone"
                    ? "+55 11 99999-0000"
                    : "Value or {{today}}";
          let valueControl: ReactNode;
          if (!edit.property) {
            valueControl = (
              <input
                className="input input-sm"
                aria-label={valueLabel}
                placeholder="Choose a property first"
                disabled
              />
            );
          } else if (propertyType === "checkbox") {
            const checked = ["true", "1", "yes", "on", "checked"].includes(edit.value.trim().toLowerCase());
            valueControl = (
              <SelectMenu
                value={checked ? "true" : "false"}
                options={[
                  { value: "true", label: "Checked", icon: "check-circle" },
                  { value: "false", label: "Unchecked", icon: "x" },
                ]}
                ariaLabel={valueLabel}
                onChange={(value) => setValue(value)}
              />
            );
          } else if (propertyType === "select" || propertyType === "status") {
            const optionDefs = normalizeSelectOptions(property?.config?.options);
            const selectOptions: SelectMenuOption[] = [
              { value: "", label: "No value", icon: "minus" },
              ...optionDefs.map((option) => ({
                value: option.value,
                label: option.value,
                icon: "circle-dot" as IconName,
              })),
              ...(edit.value && !optionDefs.some((option) => option.value === edit.value)
                ? [{ value: edit.value, label: edit.value, icon: "circle-dot" as IconName }]
                : []),
            ];
            valueControl = (
              <SelectMenu
                value={edit.value}
                options={selectOptions}
                ariaLabel={valueLabel}
                onChange={(value) => setValue(value)}
              />
            );
          } else if (propertyType === "multi_select") {
            valueControl = (
              <MultiSelectCell
                property={{
                  id: `button-property-${edit.property}`,
                  name: edit.property,
                  type: propertyType,
                  config: property?.config ?? {},
                }}
                value={edit.value}
                canEdit
                workspaceId={props.workspaceId}
                ariaLabel={valueLabel}
                onChange={(next) => setValue(next.join(", "))}
              />
            );
          } else if (propertyType === "date") {
            const variableDate = /^\{\{\s*[^}]+\s*\}\}$/.test(edit.value.trim());
            valueControl = (
              <div className="button-property-value-control">
                {variableDate ? (
                  <div className="button-variable-token">
                    <code>{edit.value}</code>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-label={`Pick a date for button property ${index + 1}.${editIndex + 1}`}
                      onClick={() => setValue("")}
                    >
                      Pick date
                    </button>
                  </div>
                ) : (
                  <DateField value={edit.value} onChange={(next) => setValue(next ?? "")} ariaLabel={valueLabel} />
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Use today for button property ${index + 1}.${editIndex + 1}`}
                  onClick={() => setValue("{{today}}")}
                >
                  Today
                </button>
              </div>
            );
          } else {
            valueControl = (
              <input
                id={`button-action-prop-${props.block.id}-${index}-${editIndex}`}
                className="input input-sm"
                aria-label={valueLabel}
                placeholder={placeholder}
                inputMode={
                  propertyType === "number"
                    ? "decimal"
                    : propertyType === "url"
                      ? "url"
                      : propertyType === "email"
                        ? "email"
                        : propertyType === "phone"
                          ? "tel"
                          : undefined
                }
                defaultValue={edit.value}
                key={`${editIndex}:${edit.property}:${propertyType}:${edit.value}`}
                onBlur={(event) => {
                  if (event.target.value === edit.value) return;
                  setValue(event.target.value);
                }}
              />
            );
          }
          return (
            <div key={`${editIndex}:${edit.property}`} className="button-property-row">
              <SelectMenu
                value={edit.property}
                options={propertyOptions}
                ariaLabel={`Button property name ${index + 1}.${editIndex + 1}`}
                onChange={(value) => {
                  if (value === edit.property) return;
                  updateActionList(
                    "propertyEdits",
                    index,
                    edits.map((item, itemIndex) =>
                      itemIndex === editIndex ? { ...item, property: value, value: "" } : item,
                    ),
                  );
                }}
              />
              {valueControl}
              <button
                type="button"
                className="btn btn-sm btn-ghost button-action-remove"
                aria-label={`Remove button property ${index + 1}.${editIndex + 1}`}
                title="Remove property"
                onClick={() =>
                  updateActionList(
                    "propertyEdits",
                    index,
                    edits.filter((_, itemIndex) => itemIndex !== editIndex),
                  )
                }
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="button-add-action button-add-field"
          onClick={() => updateActionList("propertyEdits", index, [...edits, { property: "", value: "" }])}
        >
          <Icon name="plus" size={13} /> Add property
        </button>
      </div>
    );
  }
  function filtersFor(action: {
    config?: Record<string, unknown>;
  }): Array<{ property: string; operator: string; value: string }> {
    const raw = Array.isArray(action.config?.filters)
      ? action.config.filters
      : action.config?.filter && typeof action.config.filter === "object"
        ? [action.config.filter]
        : [];
    return (raw as unknown[])
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => ({
        property: String(item.property ?? ""),
        operator: String(item.operator ?? "equals"),
        value: String(item.value ?? ""),
      }));
  }
  function renderFilters(action: { config?: Record<string, unknown> }, index: number, databaseId: string) {
    const properties = databaseProperties[databaseId] ?? [];
    const filters = filtersFor(action);
    const basePropertyOptions: SelectMenuOption[] = [
      { value: "", label: "Property…", icon: "type" },
      ...properties.map((property) => ({
        value: property.name,
        label: property.name,
        icon: propertyTypeIcon(property.type),
      })),
    ];
    const operators: SelectMenuOption[] = [
      { value: "equals", label: "Equals", icon: "check" },
      { value: "not_equals", label: "Does not equal", icon: "x" },
      { value: "contains", label: "Contains", icon: "search" },
      { value: "not_contains", label: "Does not contain", icon: "x" },
      { value: "greater_than", label: "Greater than", icon: "arrow-up" },
      { value: "greater_or_equal", label: "Greater than or equal", icon: "arrow-up" },
      { value: "less_than", label: "Less than", icon: "arrow-down" },
      { value: "less_or_equal", label: "Less than or equal", icon: "arrow-down" },
      { value: "is_empty", label: "Is empty", icon: "minus" },
      { value: "is_not_empty", label: "Is not empty", icon: "check" },
      { value: "is_checked", label: "Is checked", icon: "check-circle" },
      { value: "is_not_checked", label: "Is not checked", icon: "circle-dot" },
    ];
    return (
      <div className="button-action-subsection">
        <span className="button-config-section-label">Only pages matching</span>
        {filters.map((filter, filterIndex) => {
          const propertyOptions = [...basePropertyOptions];
          if (filter.property && !properties.some((property) => property.name === filter.property)) {
            propertyOptions.push({ value: filter.property, label: filter.property, icon: "type" });
          }
          return (
            <div key={filterIndex} className="button-property-row">
              <SelectMenu
                value={filter.property}
                options={propertyOptions}
                ariaLabel={`Button filter property ${index + 1}.${filterIndex + 1}`}
                onChange={(value) =>
                  updateActionList(
                    "filters",
                    index,
                    filters.map((item, itemIndex) => (itemIndex === filterIndex ? { ...item, property: value } : item)),
                  )
                }
              />
              <SelectMenu
                value={filter.operator}
                options={operators}
                ariaLabel={`Button filter operator ${index + 1}.${filterIndex + 1}`}
                onChange={(value) =>
                  updateActionList(
                    "filters",
                    index,
                    filters.map((item, itemIndex) => (itemIndex === filterIndex ? { ...item, operator: value } : item)),
                  )
                }
              />
              <input
                className="input input-sm"
                aria-label={`Button filter value ${index + 1}.${filterIndex + 1}`}
                placeholder="Value"
                defaultValue={filter.value}
                key={`${filterIndex}:${filter.property}:${filter.operator}:${filter.value}`}
                onBlur={(event) => {
                  if (event.target.value === filter.value) return;
                  updateActionList(
                    "filters",
                    index,
                    filters.map((item, itemIndex) =>
                      itemIndex === filterIndex ? { ...item, value: event.target.value } : item,
                    ),
                  );
                }}
              />
              <button
                type="button"
                className="btn btn-sm btn-ghost button-action-remove"
                aria-label={`Remove button filter ${index + 1}.${filterIndex + 1}`}
                title="Remove filter"
                onClick={() =>
                  updateActionList(
                    "filters",
                    index,
                    filters.filter((_, itemIndex) => itemIndex !== filterIndex),
                  )
                }
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="button-add-action button-add-field"
          onClick={() =>
            updateActionList("filters", index, [...filters, { property: "", operator: "equals", value: "" }])
          }
        >
          <Icon name="plus" size={13} /> Add filter
        </button>
      </div>
    );
  }
  function renderVariables(action: { config?: Record<string, unknown> }, index: number) {
    const variables = (Array.isArray(action.config?.variables) ? action.config.variables : [])
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => ({
        name: String(item.name ?? ""),
        value: String(item.value ?? ""),
        formula: item.formula === true,
      }));
    return (
      <div className="button-action-subsection">
        <span className="button-config-section-label">Variables</span>
        {variables.map((variable, variableIndex) => (
          <div key={variableIndex} className="button-variable-row">
            <input
              className="input input-sm"
              aria-label={`Button variable name ${index + 1}.${variableIndex + 1}`}
              placeholder="Name"
              defaultValue={variable.name}
              key={`${variableIndex}:name:${variable.name}`}
              onBlur={(event) => {
                if (event.target.value === variable.name) return;
                updateActionList(
                  "variables",
                  index,
                  variables.map((item, itemIndex) =>
                    itemIndex === variableIndex ? { ...item, name: event.target.value } : item,
                  ),
                );
              }}
            />
            <input
              className="input input-sm"
              aria-label={`Button variable value ${index + 1}.${variableIndex + 1}`}
              placeholder={variable.formula ? "Formula, e.g. date + 1" : "Value, e.g. {{page.title}}"}
              defaultValue={variable.value}
              key={`${variableIndex}:value:${variable.value}:${variable.formula}`}
              onBlur={(event) => {
                if (event.target.value === variable.value) return;
                updateActionList(
                  "variables",
                  index,
                  variables.map((item, itemIndex) =>
                    itemIndex === variableIndex ? { ...item, value: event.target.value } : item,
                  ),
                );
              }}
            />
            <label className="checkbox-row small button-variable-formula">
              <input
                type="checkbox"
                checked={variable.formula}
                onChange={(event) =>
                  updateActionList(
                    "variables",
                    index,
                    variables.map((item, itemIndex) =>
                      itemIndex === variableIndex ? { ...item, formula: event.target.checked } : item,
                    ),
                  )
                }
              />
              Formula
            </label>
            <button
              type="button"
              className="btn btn-sm btn-ghost button-action-remove"
              aria-label={`Remove button variable ${index + 1}.${variableIndex + 1}`}
              title="Remove variable"
              onClick={() =>
                updateActionList(
                  "variables",
                  index,
                  variables.filter((_, itemIndex) => itemIndex !== variableIndex),
                )
              }
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="button-add-action button-add-field"
          onClick={() =>
            updateActionList("variables", index, [
              ...variables,
              { name: `variable_${variables.length + 1}`, value: "", formula: false },
            ])
          }
        >
          <Icon name="plus" size={13} /> Add variable
        </button>
      </div>
    );
  }
  function renderActionFields(action: { type: string; config?: Record<string, unknown> }, index: number) {
    const databaseId = String(action.config?.databaseId ?? "");
    if (action.type === "insert_blocks") {
      return (
        <>
          {actionInput(action, index, "text", "Blocks", "Text or Markdown blocks inserted by the button", {
            multiline: true,
            primary: true,
          })}
          <div className="button-action-field">
            <label className="label" htmlFor={`button-placement-${props.block.id}-${index}`}>
              Placement
            </label>
            <SelectMenu
              id={`button-placement-${props.block.id}-${index}`}
              ariaLabel={`Button block placement ${index + 1}`}
              value={String(action.config?.placement ?? "below")}
              onChange={(value) => setActionConfig(index, { placement: value })}
              options={[
                { value: "below", label: "Below button", icon: "arrow-down", description: "Insert after this button" },
                { value: "above", label: "Above button", icon: "arrow-up", description: "Insert before this button" },
                { value: "top", label: "At top of page", icon: "arrow-up", description: "Add as first blocks" },
                {
                  value: "bottom",
                  label: "At bottom of page",
                  icon: "arrow-down",
                  description: "Append to the page end",
                },
              ]}
            />
          </div>
        </>
      );
    }
    if (action.type === "open_url") {
      return actionInput(action, index, "url", "URL", "https://example.com", { primary: true });
    }
    if (action.type === "open_page") {
      return (
        <>
          {actionInput(action, index, "pageId", "Page ID", "Page ID", { primary: true })}
          <label className="checkbox-row small button-action-check">
            <input
              type="checkbox"
              checked={action.config?.useCreatedPage === true}
              onChange={(event) => setActionConfig(index, { useCreatedPage: event.target.checked })}
            />
            Open the page created by this button
          </label>
        </>
      );
    }
    if (action.type === "add_page") {
      return (
        <>
          {databaseSelect(action, index)}
          {actionInput(action, index, "title", "Page title", "New page", { primary: true })}
          {actionInput(action, index, "content", "Page content", "Markdown content (optional)", {
            multiline: true,
          })}
          {renderPropertyEdits(action, index, databaseId)}
          <p className="small button-config-hint">
            Supports {"{{page.title}}"}, {"{{user.name}}"}, {"{{date}}"} and defined variables.
          </p>
        </>
      );
    }
    if (action.type === "edit_pages") {
      return (
        <>
          {databaseSelect(action, index)}
          {renderFilters(action, index, databaseId)}
          {renderPropertyEdits(action, index, databaseId)}
        </>
      );
    }
    if (action.type === "add_record") {
      return (
        <>
          {databaseSelect(action, index)}
          <div className="button-action-field">
            <label className="label" htmlFor={`button-action-title-${props.block.id}-${index}`}>
              Record title
            </label>
            <div className="button-field-stack">
              <input
                id={`button-action-title-${props.block.id}-${index}`}
                className="input input-sm"
                aria-label={`Button record title ${index + 1}`}
                placeholder="New record title"
                defaultValue={String(action.config?.title ?? "New record")}
                key={`${index}:add_record:${String(action.config?.title ?? "")}`}
                onBlur={(event) => {
                  const next = event.target.value;
                  if (next === String(action.config?.title ?? "")) return;
                  setActionConfig(index, { title: next });
                }}
              />
              <div
                className="button-variable-chips"
                role="group"
                aria-label={`Variables for record title ${index + 1}`}
              >
                <span className="small muted">Insert:</span>
                {(
                  [
                    ["{{today}}", "Today"],
                    ["{{page.title}}", "Page title"],
                    ["{{user.name}}", "User name"],
                  ] as const
                ).map(([token, variableLabel]) => (
                  <button
                    key={token}
                    type="button"
                    className="chip button-variable-chip"
                    aria-label={`Insert ${token} into record title`}
                    onClick={() => {
                      const input = document.getElementById(
                        `button-action-title-${props.block.id}-${index}`,
                      ) as HTMLInputElement | null;
                      const base = (input?.value ?? String(action.config?.title ?? "")).trimEnd();
                      setActionConfig(index, { title: base ? `${base} ${token}` : token });
                    }}
                  >
                    {variableLabel}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {renderPropertyEdits(action, index, databaseId)}
          <p className="small button-config-hint">
            Supports {"{{today}}"}, {"{{date}}"}, {"{{page.title}}"}, {"{{user.name}}"} and defined variables.
          </p>
        </>
      );
    }
    if (action.type === "send_notification") {
      const recipientIds = Array.isArray(action.config?.recipientIds) ? action.config.recipientIds.map(String) : [];
      return (
        <>
          {actionInput(action, index, "title", "Title", "Notification title", {})}
          {actionInput(action, index, "message", "Message", "Notification message", {
            multiline: true,
            primary: true,
          })}
          <div className="button-action-subsection">
            <span className="button-config-section-label">Recipients</span>
            <div className="button-member-list">
              {members.length === 0 ? <span className="small muted">No workspace members found.</span> : null}
              {members.map((member) => (
                <label key={member.userId} className="checkbox-row small button-member-option">
                  <input
                    type="checkbox"
                    checked={recipientIds.includes(member.userId)}
                    onChange={(event) => {
                      const next = event.target.checked
                        ? [...new Set([...recipientIds, member.userId])]
                        : recipientIds.filter((id) => id !== member.userId);
                      setActionConfig(index, { recipientIds: next });
                    }}
                  />
                  <span>
                    <strong>{member.name}</strong> <span className="muted">{member.email}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        </>
      );
    }
    if (action.type === "send_mail") {
      return (
        <>
          {actionInput(action, index, "to", "To", "recipient@example.com", { primary: true })}
          {actionInput(action, index, "cc", "CC", "cc@example.com (optional)", {})}
          {actionInput(action, index, "bcc", "BCC", "bcc@example.com (optional)", {})}
          {actionInput(action, index, "subject", "Subject", "Email subject", {})}
          {actionInput(action, index, "message", "Message", "Email message", { multiline: true })}
          {actionInput(action, index, "displayName", "Display name", "Sender display name (optional)", {})}
          {actionInput(action, index, "replyTo", "Reply-to", "Reply-to email (optional)", {})}
        </>
      );
    }
    if (action.type === "send_webhook") {
      return (
        <>
          {actionInput(action, index, "url", "URL", "https://example.com/webhook", { primary: true })}
          {actionInput(action, index, "payload", "Payload (JSON)", '{"key": "value"}', { multiline: true })}
        </>
      );
    }
    if (action.type === "show_confirmation") {
      return actionInput(action, index, "message", "Confirmation message", "Are you sure you want to continue?", {
        multiline: true,
        primary: true,
      });
    }
    if (action.type === "define_variables") {
      return renderVariables(action, index);
    }
    if (action.type === "run_automation") {
      return (
        <div className="button-action-field">
          <label className="label" htmlFor={`button-automation-${props.block.id}-${index}`}>
            Automation
          </label>
          <SelectMenu
            id={`button-automation-${props.block.id}-${index}`}
            ariaLabel={`Button action value ${index + 1}`}
            value={String(action.config?.automationId ?? "")}
            onChange={(value) => setActionConfig(index, { automationId: value })}
            options={[
              { value: "", label: "Select automation…", icon: "zap" },
              ...automations.map((automation) => ({
                value: automation.id,
                label: automation.name,
                icon: "zap" as IconName,
              })),
              ...(String(action.config?.automationId ?? "") &&
              !automations.some((automation) => automation.id === String(action.config?.automationId ?? ""))
                ? [
                    {
                      value: String(action.config?.automationId ?? ""),
                      label: "Configured automation",
                      icon: "zap" as IconName,
                    },
                  ]
                : []),
            ]}
          />
        </div>
      );
    }
    if (action.type === "duplicate_page" || action.type === "archive_page" || action.type === "delete_page") {
      return <p className="small button-config-hint">No extra configuration needed.</p>;
    }
    const configKey = valueKey[action.type];
    if (configKey) {
      return actionInput(
        action,
        index,
        configKey,
        valueLabel[action.type] ?? "Value",
        valuePlaceholder[action.type] ?? "Value",
        {
          primary: true,
        },
      );
    }
    return null;
  }
  async function executeButton(confirmed = false) {
    if (running) return;
    setRunning(true);
    try {
      const result = await api.post<{
        notice?: string;
        requiresConfirmation?: boolean;
        confirmationMessage?: string;
        results?: unknown[];
      }>(`/api/pages/${props.pageId}/buttons/${props.block.id}/execute`, confirmed ? { confirmed: true } : {});
      if (result.requiresConfirmation) {
        setPendingConfirmation(result.confirmationMessage ?? "Are you sure you want to continue?");
        return;
      }
      notify(result.notice ?? "Button executed.");
      for (const item of result.results ?? []) {
        const r = item as {
          type?: string;
          result?: { openUrl?: string; navigateTo?: string };
        };
        if (r.type === "open_url" && r.result?.openUrl) window.open(r.result.openUrl, "_blank", "noopener");
        if (r.result?.navigateTo) navigate(r.result.navigateTo);
      }
      await props.onRefresh?.();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setRunning(false);
    }
  }
  return (
    <div className="button-block stack">
      <div className="row">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => void executeButton()}
          disabled={!props.editable || actions.length === 0 || running}
        >
          <Icon name="play" size={14} /> {label}
        </button>
        {props.editable ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-expanded={editing}
            aria-label="Configure button"
            onClick={() => setEditing((value) => !value)}
          >
            <Icon name="settings" size={13} /> Configure
          </button>
        ) : null}
        {!editing && actions.length > 0 ? (
          <span className="small">{actions.map((action) => action.type).join(", ")}</span>
        ) : null}
      </div>
      {editing && props.editable ? (
        <div className="button-config-card">
          <div className="button-config-header">
            <span className="button-config-icon" aria-hidden="true">
              <Icon name="play" size={14} />
            </span>
            <input
              id={`button-label-${props.block.id}`}
              className="input input-sm button-config-label"
              aria-label="Button label"
              defaultValue={label}
              key={`label:${label}`}
              onBlur={(event) => {
                const next = event.target.value.trim();
                if (next && next !== label) props.onUpdate({ richText: [{ text: next }] });
              }}
            />
          </div>
          <div className="button-config-section">
            <span className="button-config-section-label">When</span>
            <div className="button-trigger-box">
              <Icon name="zap" size={14} />
              <span>The button is clicked</span>
            </div>
          </div>
          <div className="button-config-section">
            <span className="button-config-section-label">Do</span>
            {actions.map((action, index) => (
              <div key={index} className="button-action-card">
                <div className="button-action-head">
                  <SelectMenu
                    className="button-action-type-menu"
                    ariaLabel={`Button action type ${index + 1}`}
                    value={action.type}
                    options={[
                      ...actionTypes.map(([value, text]) => ({
                        value,
                        label: text,
                        icon: ACTION_TYPE_ICONS[value] ?? ("play" as IconName),
                        ...(ACTION_TYPE_DESCRIPTIONS[value] ? { description: ACTION_TYPE_DESCRIPTIONS[value] } : {}),
                      })),
                      ...(!actionTypes.some(([value]) => value === action.type)
                        ? [
                            {
                              value: action.type,
                              label: action.type,
                              icon: ACTION_TYPE_ICONS[action.type] ?? ("play" as IconName),
                            },
                          ]
                        : []),
                    ]}
                    onChange={(value) =>
                      updateActions(
                        actions.map((item, itemIndex) =>
                          itemIndex === index ? { type: value, config: defaultConfig(value) } : item,
                        ),
                      )
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost button-action-remove"
                    aria-label={`Remove button action ${index + 1}`}
                    title="Remove action"
                    onClick={() => updateActions(actions.filter((_, itemIndex) => itemIndex !== index))}
                  >
                    <Icon name="x" size={14} />
                  </button>
                </div>
                {renderActionFields(action, index)}
              </div>
            ))}
            <button
              type="button"
              className="button-add-action"
              onClick={() =>
                updateActions([...actions, { type: "insert_blocks", config: defaultConfig("insert_blocks") }])
              }
            >
              <Icon name="plus" size={14} /> Add action
            </button>
          </div>
          <button type="button" className="btn btn-primary button-done-btn" onClick={() => setEditing(false)}>
            Done
          </button>
        </div>
      ) : null}
      {pendingConfirmation ? (
        <ConfirmDialog
          title="Confirm button action"
          message={pendingConfirmation}
          confirmLabel="Continue"
          onCancel={() => setPendingConfirmation(null)}
          onConfirm={() => {
            setPendingConfirmation(null);
            void executeButton(true);
          }}
        />
      ) : null}
    </div>
  );
}

function CustomBlockRenderer(props: { block: Block; workspaceId: string }) {
  const [definition, setDefinition] = useState<{ name: string; code: string } | null>(null);
  useEffect(() => {
    const customBlockId =
      typeof props.block.content.customBlockId === "string" ? props.block.content.customBlockId : null;
    if (!customBlockId) return;
    api
      .get<{ customBlocks: Array<{ id: string; name: string; code: string }> }>(
        `/api/workspaces/${props.workspaceId}/custom-blocks`,
      )
      .then((result) => setDefinition(result.customBlocks.find((item) => item.id === customBlockId) ?? null))
      .catch(() => undefined);
  }, [props.block.content.customBlockId, props.workspaceId]);
  if (!definition)
    return (
      <div className="block-custom" style={{ padding: 12 }}>
        Custom block not found.
      </div>
    );
  const html = definition.code.replace(/\{\{\s*props\.([A-Za-z0-9_]+)\s*\}\}/g, (_match, name: string) =>
    String((props.block.content.props as Record<string, unknown> | undefined)?.[name] ?? ""),
  );
  return (
    <div className="block-custom">
      <iframe title={`Custom block ${definition.name}`} sandbox="allow-scripts" srcDoc={html} />
    </div>
  );
}

function commentBlockQuote(blocks: Block[], blockId: string | null): string {
  if (!blockId) return "";
  const block = blocks.find((item) => item.id === blockId);
  if (!block) return "Block no longer available";
  const text = blockText(block).replace(/\s+/g, " ").trim();
  if (!text) return "Comment attached to this block";
  return text.length > 110 ? `"${text.slice(0, 107)}..."` : `"${text}"`;
}

const SUGGESTION_CONTENT_LABELS: Record<string, string> = {
  checked: "Checkbox state",
  color: "Block color",
  icon: "Callout icon",
  rows: "Table cells",
  url: "Link or media",
  caption: "Caption",
  align: "Alignment",
  widthPercent: "Width",
  cropAspect: "Crop",
  language: "Code language",
  code: "Code",
  expression: "Equation expression",
  text: "Text",
  tabs: "Tabs",
  format: "Format",
  height: "Height",
  fileId: "File",
};

function suggestionRichTextPlain(richText: unknown): string {
  if (!Array.isArray(richText)) return "";
  return richText
    .map((span) => {
      if (!span || typeof span !== "object") return "";
      const text = (span as { text?: unknown }).text;
      return typeof text === "string" ? text : "";
    })
    .join("");
}

function suggestionChangedContent(
  original: Record<string, unknown> | undefined,
  proposed: Record<string, unknown> | undefined,
): string[] {
  const before = original ?? {};
  const after = proposed ?? {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys]
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(
      (key) =>
        SUGGESTION_CONTENT_LABELS[key] ??
        key.replace(/([A-Z])/g, " $1").replace(/^./, (letter) => letter.toUpperCase()),
    );
}

function SuggestionsPanel(props: {
  suggestions: PageSuggestion[];
  blocks: Block[];
  canReview: boolean;
  onClose: () => void;
  onReview: (suggestionId: string, action: "accept" | "reject") => Promise<boolean>;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const ordered = [...props.suggestions].sort(
    (left, right) => Number(right.status === "open") - Number(left.status === "open"),
  );
  const blockSnippet = (blockId: string | null | undefined): string => {
    if (!blockId) return "";
    const block = props.blocks.find((item) => item.id === blockId);
    if (!block) return "a removed block";
    const text = blockText(block).replace(/\s+/g, " ").trim();
    if (!text) return `the ${blockTypeLabel(block.type)} block`;
    return text.length > 70 ? `${text.slice(0, 67)}...` : text;
  };
  async function review(suggestionId: string, action: "accept" | "reject") {
    if (busyId) return;
    setBusyId(suggestionId);
    try {
      await props.onReview(suggestionId, action);
    } finally {
      setBusyId(null);
    }
  }
  return (
    <Modal title="Suggestions" onClose={props.onClose} wide>
      <p className="small" style={{ marginTop: 0 }}>
        Turn on <strong>Suggesting</strong> to propose text, formatting, block setting, new block, deletion, move or
        duplication changes without editing the page directly. Reviewers can accept or reject each suggestion.
      </p>
      {ordered.length === 0 ? (
        <EmptyState
          title="No suggestions"
          hint="Turn on Suggesting in the page header and edit or arrange any block to propose a change."
        />
      ) : (
        <div className="stack">
          {ordered.map((suggestion) => {
            const original = suggestion.original ?? {};
            const proposed = suggestion.proposed ?? {};
            const action = proposed.action ?? original.action ?? "update";
            const isCreate = action === "create";
            const isDelete = action === "delete";
            const isMove = action === "move";
            const originalText = suggestionRichTextPlain(original.richText);
            const proposedText = suggestionRichTextPlain(proposed.richText);
            const typeChanged =
              !isCreate && !isDelete && !isMove && Boolean(proposed.type && proposed.type !== original.type);
            const richTextChanged =
              !isCreate &&
              !isDelete &&
              !isMove &&
              proposed.richText !== undefined &&
              JSON.stringify(proposed.richText) !== JSON.stringify(original.richText ?? []);
            const contentChanges =
              isCreate || isDelete || isMove ? [] : suggestionChangedContent(original.content, proposed.content);
            const placementAfter = original.afterBlockId
              ? `after "${blockSnippet(original.afterBlockId)}"`
              : original.parentId
                ? `inside "${blockSnippet(original.parentId)}"`
                : "at the end of the page";
            const movePlacement = proposed.beforeBlockId
              ? `before "${blockSnippet(proposed.beforeBlockId)}"`
              : proposed.afterBlockId
                ? `after "${blockSnippet(proposed.afterBlockId)}"`
                : proposed.parentId
                  ? `inside "${blockSnippet(proposed.parentId)}"`
                  : "to the end of its section";
            const statusLabel =
              suggestion.status === "open"
                ? "Open"
                : suggestion.status === "accepted"
                  ? "Accepted"
                  : suggestion.status === "rejected"
                    ? "Rejected"
                    : suggestion.status;
            const hasUpdateDifference = typeChanged || richTextChanged || contentChanges.length > 0;
            return (
              <article
                key={suggestion.id}
                className="suggestion-item"
                aria-label={`Suggestion by ${suggestion.authorName ?? "User"}`}
              >
                <div className="suggestion-meta">
                  <strong>{suggestion.authorName ?? "User"}</strong>
                  <span className="small">{formatDate(suggestion.createdAt)}</span>
                  <span
                    className={`badge ${
                      suggestion.status === "open"
                        ? "badge-warning"
                        : suggestion.status === "accepted"
                          ? "badge-success"
                          : suggestion.status === "rejected"
                            ? "badge-danger"
                            : "badge-muted"
                    }`}
                  >
                    {statusLabel}
                  </span>
                </div>
                {isCreate ? (
                  <>
                    <p className="small suggestion-summary">
                      Add a new <strong>{blockTypeLabel(proposed.type ?? "paragraph")}</strong> {placementAfter}.
                    </p>
                    <div className="suggestion-diff single">
                      <div className="suggestion-diff-side suggestion-after">
                        <span className="label">New block</span>
                        <p>{proposedText || "Empty block"}</p>
                      </div>
                    </div>
                  </>
                ) : null}
                {isDelete ? (
                  <>
                    <p className="small suggestion-summary">
                      Remove this <strong>{blockTypeLabel(original.type ?? "paragraph")}</strong> block from the page.
                    </p>
                    <div className="suggestion-diff single">
                      <div className="suggestion-diff-side suggestion-before">
                        <span className="label">Block to remove</span>
                        <p>{originalText || "Empty block"}</p>
                      </div>
                    </div>
                  </>
                ) : null}
                {isMove ? (
                  <>
                    <p className="small suggestion-summary">
                      Move block &quot;{blockSnippet(suggestion.blockId) || originalText || "Empty block"}&quot;{" "}
                      {movePlacement}.
                    </p>
                    <div className="suggestion-diff single">
                      <div className="suggestion-diff-side suggestion-before">
                        <span className="label">Current block</span>
                        <p>{blockSnippet(suggestion.blockId) || originalText || "Empty block"}</p>
                      </div>
                    </div>
                  </>
                ) : null}
                {!isCreate && !isDelete && !isMove && typeChanged && proposed.type ? (
                  <p className="small suggestion-summary">
                    Change block type from <strong>{blockTypeLabel(original.type ?? "paragraph")}</strong> to{" "}
                    <strong>{blockTypeLabel(proposed.type)}</strong>
                  </p>
                ) : null}
                {richTextChanged ? (
                  <div className="suggestion-diff">
                    <div className="suggestion-diff-side suggestion-before">
                      <span className="label">Before</span>
                      <p>{originalText || "Empty block"}</p>
                    </div>
                    <div className="suggestion-diff-side suggestion-after">
                      <span className="label">After</span>
                      <p>{proposedText || "Empty block"}</p>
                    </div>
                  </div>
                ) : null}
                {contentChanges.length > 0 ? (
                  <p className="small suggestion-summary">Updated: {contentChanges.join(", ")}</p>
                ) : null}
                {!isCreate && !isDelete && !isMove && !hasUpdateDifference ? (
                  <p className="small suggestion-summary">No visible difference from the current block.</p>
                ) : null}
                {suggestion.status === "open" ? (
                  props.canReview ? (
                    <div className="row suggestion-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={busyId === suggestion.id}
                        onClick={() => void review(suggestion.id, "accept")}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busyId === suggestion.id}
                        onClick={() => void review(suggestion.id, "reject")}
                      >
                        Reject
                      </button>
                    </div>
                  ) : (
                    <p className="small suggestion-summary">An editor can review this suggestion.</p>
                  )
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

function CommentsPanel(props: {
  pageId: string;
  workspaceId: string;
  canComment: boolean;
  currentUserId: string;
  blocks: Block[];
  anchor: { blockId: string; quote: string } | null;
  revision: number;
  pageDiscussionsEnabled: boolean;
  focusBlockId: string | null;
  onClearFocus: () => void;
  onCommentsChanged?: () => void;
  onClearAnchor: () => void;
  onJumpToBlock: (blockId: string) => void;
  onClose: () => void;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const { enterForNewLine } = useUserAppPreferences();
  const [members, setMembers] = useState<Array<{ userId: string; name: string; email: string }>>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const [comments, setComments] = useState<PageCommentItem[]>([]);
  const [text, setText] = useState("");
  const [includeResolved, setIncludeResolved] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<
    Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>
  >([]);
  const [replyAttachments, setReplyAttachments] = useState<
    Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>
  >([]);
  const [uploadingFor, setUploadingFor] = useState<"new" | "reply" | null>(null);
  const [attachmentProgress, setAttachmentProgress] = useState<{
    target: "new" | "reply";
    name: string;
    progress: UploadProgressState;
  } | null>(null);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const load = useCallback(async () => {
    const result = await api.get<{ comments: typeof comments }>(
      `/api/pages/${props.pageId}/comments?includeResolved=${includeResolved}`,
    );
    setComments(result.comments);
  }, [props.pageId, includeResolved]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, props.revision, notify]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load().catch(() => undefined);
    };
    const timer = window.setInterval(refresh, 4000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);
  useEffect(() => {
    api
      .get<{ members: Array<{ userId: string; name: string; email: string }> }>(
        `/api/workspaces/${props.workspaceId}/members`,
      )
      .then((result) => setMembers(result.members))
      .catch(() => undefined);
  }, [props.workspaceId]);
  const mentionCandidates =
    mentionQuery === null
      ? []
      : members
          .filter(
            (member) =>
              member.name.toLowerCase().includes(mentionQuery) || member.email.toLowerCase().includes(mentionQuery),
          )
          .slice(0, 5);
  function insertMention(member: { userId: string; name: string }) {
    setText((current) => current.replace(/@([\w.-]*)$/, `@${member.name} `));
    setMentionIds((current) => [...new Set([...current, member.userId])]);
    setMentionQuery(null);
    window.setTimeout(() => composerRef.current?.focus(), 0);
  }
  async function uploadAttachments(
    files: File[],
    existing: Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>,
    setItems: Dispatch<SetStateAction<Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>>>,
    target: "new" | "reply",
  ) {
    if (files.length === 0) return;
    const slots = 3 - existing.length;
    if (slots <= 0) {
      notify("You can attach up to 3 files per comment.", "error");
      return;
    }
    if (files.length > slots) notify("You can attach up to 3 files per comment.", "error");
    setUploadingFor(target);
    let uploaded = 0;
    try {
      for (const file of files.slice(0, slots)) {
        try {
          setAttachmentProgress({
            target,
            name: file.name,
            progress: { phase: "preparing", percent: 0, loadedBytes: 0, totalBytes: file.size },
          });
          const result = await uploadWorkspaceFile(props.workspaceId, file, {
            onProgress: (progress) => setAttachmentProgress({ target, name: file.name, progress }),
          });
          const attachment = {
            fileId: result.file.id,
            name: result.file.name ?? file.name,
            mimeType: result.file.mimeType ?? file.type,
            sizeBytes: result.file.sizeBytes ?? file.size,
          };
          setItems((current) => [...current, attachment]);
          uploaded += 1;
        } catch (caught) {
          notify(errorMessage(caught), "error");
        }
      }
      if (uploaded > 0) notify(uploaded === 1 ? "File attached." : `${uploaded} files attached.`);
    } finally {
      setUploadingFor(null);
      setAttachmentProgress(null);
    }
  }
  function attachmentComposer(
    items: Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>,
    setItems: Dispatch<SetStateAction<Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>>>,
    target: "new" | "reply",
    inputLabel: string,
  ) {
    const uploading = uploadingFor === target;
    return (
      <div className="comment-attachment-composer">
        {items.length > 0 ? (
          <div className="comment-attachment-chips">
            {items.map((item) => (
              <span key={item.fileId} className="comment-attachment-chip">
                <Icon name="paperclip" size={12} />
                <span>{item.name}</span>
                <button
                  type="button"
                  className="comment-attachment-remove"
                  aria-label={`Remove attachment ${item.name}`}
                  onClick={() => setItems((current) => current.filter((entry) => entry.fileId !== item.fileId))}
                >
                  <Icon name="x" size={12} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {attachmentProgress?.target === target ? (
          <UploadProgress
            progress={attachmentProgress.progress}
            label={`Uploading ${attachmentProgress.name}`}
            compact
          />
        ) : null}
        <label
          className="btn btn-sm"
          style={{
            cursor: uploading || items.length >= 3 ? "default" : "pointer",
            opacity: uploading || items.length >= 3 ? 0.6 : 1,
          }}
        >
          <Icon name="paperclip" size={14} /> {uploading ? "Uploading..." : "Attach files"}
          <input
            type="file"
            multiple
            className="sr-only"
            aria-label={inputLabel}
            disabled={uploading || items.length >= 3}
            onChange={async (event) => {
              const input = event.currentTarget;
              const files = Array.from(input.files ?? []);
              input.value = "";
              await uploadAttachments(files, items, setItems, target);
            }}
          />
        </label>
      </div>
    );
  }
  async function submit() {
    if (!text.trim()) return;
    try {
      const attachmentIds = pendingAttachments.map((item) => item.fileId);
      await api.post(`/api/pages/${props.pageId}/comments`, {
        content: text.trim(),
        ...(props.anchor ? { blockId: props.anchor.blockId } : {}),
        ...(mentionIds.length > 0 ? { mentions: mentionIds } : {}),
        ...(attachmentIds.length > 0 ? { attachments: attachmentIds } : {}),
      });
      setText("");
      setMentionIds([]);
      setMentionQuery(null);
      setPendingAttachments([]);
      await load();
      props.onCommentsChanged?.();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function submitReply(parentId: string) {
    const parent = comments.find((comment) => comment.id === parentId);
    if (!parent || !replyText.trim() || replyBusy) return;
    setReplyBusy(true);
    try {
      const attachmentIds = replyAttachments.map((item) => item.fileId);
      await api.post(`/api/pages/${props.pageId}/comments`, {
        content: replyText.trim(),
        parentId,
        ...(parent.blockId ? { blockId: parent.blockId } : props.anchor ? { blockId: props.anchor.blockId } : {}),
        ...(attachmentIds.length > 0 ? { attachments: attachmentIds } : {}),
      });
      setReplyText("");
      setReplyAttachments([]);
      setReplyTo(null);
      await load();
      props.onCommentsChanged?.();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setReplyBusy(false);
    }
  }
  async function saveEdit(commentId: string) {
    if (!editText.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      await api.patch(`/api/comments/${commentId}`, { content: editText.trim() });
      setEditingId(null);
      setEditText("");
      await load();
      props.onCommentsChanged?.();
      notify("Comment updated.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSavingEdit(false);
    }
  }
  async function toggleReaction(comment: (typeof comments)[number], emoji: string) {
    if (!props.canComment) return;
    const users = comment.reactions[emoji] ?? [];
    try {
      if (users.includes(props.currentUserId)) {
        await api.delete(`/api/comments/${comment.id}/reactions/${encodeURIComponent(emoji)}`);
      } else {
        await api.post(`/api/comments/${comment.id}/reactions`, { emoji });
      }
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function addReaction(commentId: string, emoji: string) {
    try {
      await api.post(`/api/comments/${commentId}/reactions`, { emoji });
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function setResolved(commentId: string, resolved: boolean) {
    try {
      await api.patch(`/api/comments/${commentId}`, resolved ? { resolve: true } : { reopen: true });
      await load();
      props.onCommentsChanged?.();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function deleteComment(commentId: string, isReply: boolean, hasReplies: boolean) {
    const approved = await confirm({
      title: isReply ? "Delete reply" : "Delete comment",
      message: isReply
        ? "Delete this reply for everyone? This cannot be undone."
        : hasReplies
          ? "Delete this comment for everyone? Replies stay in the discussion. This cannot be undone."
          : "Delete this comment for everyone? This cannot be undone.",
      confirmLabel: "Delete comment",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/comments/${commentId}`);
      if (editingId === commentId) {
        setEditingId(null);
        setEditText("");
      }
      await load();
      props.onCommentsChanged?.();
      notify("Comment deleted.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  const pageScopedComments = props.pageDiscussionsEnabled
    ? comments
    : comments.filter((comment) => comment.blockId !== null);
  const visibleComments = props.focusBlockId
    ? pageScopedComments.filter((comment) => comment.blockId === props.focusBlockId)
    : pageScopedComments;
  const topLevelComments = visibleComments.filter(
    (comment) => !comment.parentId || !visibleComments.some((parent) => parent.id === comment.parentId),
  );
  function renderComment(comment: PageCommentItem, isReply = false) {
    const replies = isReply ? [] : visibleComments.filter((item) => item.parentId === comment.id);
    const isOwn = comment.authorId === props.currentUserId;
    const edited =
      Boolean(comment.createdAt && comment.updatedAt) &&
      new Date(comment.updatedAt).getTime() > new Date(comment.createdAt).getTime();
    const isEditing = editingId === comment.id;
    return (
      <div className="comment-thread" key={comment.id}>
        <article className={`comment${isReply ? " is-reply" : ""}${comment.resolved ? " resolved" : ""}`}>
          <div className="comment-meta">
            <Avatar name={comment.authorName} color={comment.authorColor} icon={comment.authorIcon} size={22} />
            <strong>
              <PersonHoverCard workspaceId={props.workspaceId} userId={comment.authorId} name={comment.authorName} />
            </strong>
            <span>{formatDate(comment.createdAt)}</span>
            {edited ? <span className="comment-edited">Edited</span> : null}
            {comment.resolved ? <span className="badge badge-success">Resolved</span> : null}
          </div>
          {comment.blockId ? (
            <button
              type="button"
              className="comment-anchor-chip"
              title="Go to commented block"
              onClick={() => props.onJumpToBlock(comment.blockId!)}
            >
              <Icon name="message-circle" size={12} />
              <span>{commentBlockQuote(props.blocks, comment.blockId)}</span>
            </button>
          ) : null}
          {isEditing ? (
            <div className="comment-edit-form">
              <textarea
                className="textarea"
                aria-label="Edit comment"
                value={editText}
                onChange={(event) => setEditText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setEditingId(null);
                    setEditText("");
                  } else if (isComposerSendShortcut(event, enterForNewLine) && editText.trim()) {
                    event.preventDefault();
                    void saveEdit(comment.id);
                  }
                }}
              />
              <div className="row" style={{ justifyContent: "flex-end", gap: 6, marginTop: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={savingEdit}
                  onClick={() => {
                    setEditingId(null);
                    setEditText("");
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!editText.trim() || savingEdit}
                  onClick={() => void saveEdit(comment.id)}
                >
                  {savingEdit ? "Saving..." : "Save comment"}
                </button>
              </div>
            </div>
          ) : (
            <p style={{ whiteSpace: "pre-wrap" }}>{comment.content}</p>
          )}
          {comment.attachments && comment.attachments.length > 0 ? (
            <ul className="comment-attachment-list" aria-label="Comment attachments">
              {comment.attachments.map((attachment) => (
                <li key={attachment.fileId}>
                  <a
                    className="comment-attachment-link"
                    href={attachment.downloadUrl ?? "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(event) => {
                      if (!attachment.downloadUrl) event.preventDefault();
                    }}
                  >
                    <Icon name="paperclip" size={13} />
                    <span>{attachment.name}</span>
                    <span className="small muted">{formatBytes(attachment.sizeBytes)}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="comment-actions">
            {Object.entries(comment.reactions).map(([emoji, users]) => {
              const reacted = users.includes(props.currentUserId);
              return (
                <button
                  key={emoji}
                  type="button"
                  className={`chip comment-reaction-chip${reacted ? " is-active" : ""}`}
                  aria-label={`${emoji} ${users.length}`}
                  aria-pressed={reacted}
                  disabled={!props.canComment}
                  title={
                    props.canComment
                      ? reacted
                        ? "Remove your reaction"
                        : "Add your reaction"
                      : `${users.length} reaction(s)`
                  }
                  onClick={() => void toggleReaction(comment, emoji)}
                >
                  <ReactionIcon emoji={emoji} size={13} /> {users.length}
                </button>
              );
            })}
            {props.canComment
              ? REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="btn btn-sm btn-ghost"
                    aria-label={`React with ${emoji}`}
                    onClick={() => void addReaction(comment.id, emoji)}
                  >
                    <ReactionIcon emoji={emoji} size={14} />
                  </button>
                ))
              : null}
            {props.canComment && !isReply ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  setReplyTo((current) => (current === comment.id ? null : comment.id));
                  setReplyText("");
                  setReplyAttachments([]);
                }}
              >
                {replyTo === comment.id ? "Cancel reply" : "Reply"}
              </button>
            ) : null}
            {props.canComment ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => void setResolved(comment.id, !comment.resolved)}
              >
                {comment.resolved ? "Reopen" : "Resolve"}
              </button>
            ) : null}
            {isOwn && props.canComment && !isEditing ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  setEditingId(comment.id);
                  setEditText(comment.content);
                }}
              >
                Edit
              </button>
            ) : null}
            {isOwn ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => void deleteComment(comment.id, isReply, replies.length > 0)}
              >
                Delete
              </button>
            ) : null}
          </div>
          {props.canComment && !isReply && replyTo === comment.id ? (
            <div className="comment-reply-composer">
              <textarea
                className="textarea"
                aria-label={`Reply to ${comment.authorName}`}
                placeholder={`Write a reply... (${composerShortcutHint(enterForNewLine)})`}
                value={replyText}
                onChange={(event) => setReplyText(event.target.value)}
                onKeyDown={(event) => {
                  if (isComposerSendShortcut(event, enterForNewLine)) {
                    event.preventDefault();
                    if (replyText.trim() && !replyBusy) void submitReply(comment.id);
                  }
                }}
              />
              <div className="row" style={{ justifyContent: "space-between", marginTop: 6, alignItems: "flex-end" }}>
                {attachmentComposer(replyAttachments, setReplyAttachments, "reply", "Attach files to reply")}
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!replyText.trim() || replyBusy}
                  onClick={() => void submitReply(comment.id)}
                >
                  {replyBusy ? "Sending..." : "Send reply"}
                </button>
              </div>
            </div>
          ) : null}
        </article>
        {replies.length > 0 ? (
          <div className="comment-replies">{replies.map((reply) => renderComment(reply, true))}</div>
        ) : null}
      </div>
    );
  }
  return (
    <Modal title="Comments" onClose={props.onClose} wide>
      {props.anchor ? (
        <div className="comment-anchor-banner" role="status">
          <span className="comment-anchor-banner-icon" aria-hidden="true">
            <Icon name="message-circle" size={14} />
          </span>
          <div className="comment-anchor-banner-copy">
            <strong>Commenting on selected text</strong>
            <span className="comment-anchor-banner-quote">{props.anchor.quote}</span>
          </div>
          {props.pageDiscussionsEnabled ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={props.onClearAnchor}>
              Comment on page
            </button>
          ) : null}
        </div>
      ) : null}
      {props.focusBlockId ? (
        <div className="comment-anchor-banner comment-focus-banner" role="status">
          <span className="comment-anchor-banner-icon" aria-hidden="true">
            <Icon name="message-circle" size={14} />
          </span>
          <div className="comment-anchor-banner-copy">
            <strong>Showing comments for the selected block</strong>
            <span className="comment-anchor-banner-quote">Only threads attached to this block are visible.</span>
          </div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={props.onClearFocus}>
            Show all comments
          </button>
        </div>
      ) : null}
      <div className="row-between" style={{ marginBottom: 12 }}>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={includeResolved}
            onChange={(event) => setIncludeResolved(event.target.checked)}
          />{" "}
          Show resolved
        </label>
        <span className="small" aria-live="polite">
          {visibleComments.length} comment(s)
        </span>
      </div>
      <div className="stack">
        {visibleComments.length === 0 ? (
          <EmptyState
            title="No comments"
            hint={
              props.pageDiscussionsEnabled
                ? "Start a discussion on this block or page."
                : "Select text or use a block menu to start an inline comment."
            }
          />
        ) : null}
        {topLevelComments.map((comment) => renderComment(comment))}
      </div>
      {props.canComment ? (
        !props.anchor && !props.pageDiscussionsEnabled ? (
          <p className="small comment-page-discussions-off" role="status" style={{ marginTop: 12 }}>
            Page discussions are turned off for this page. Inline comments on blocks and text are still available.
          </p>
        ) : props.focusBlockId && !props.anchor ? null : (
          <div className="comment-composer">
            {mentionQuery !== null && mentionCandidates.length > 0 ? (
              <div className="mention-menu" role="listbox" aria-label="Mention suggestions">
                {mentionCandidates.map((member) => (
                  <button
                    key={member.userId}
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="menu-item"
                    onClick={() => insertMention(member)}
                  >
                    <Icon name="user" size={14} />
                    <strong>{member.name}</strong>
                    <span className="small">{member.email}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <textarea
              ref={composerRef}
              className="textarea"
              aria-label="New comment"
              placeholder={
                props.anchor
                  ? "Write a comment on the selected text... use @ to mention"
                  : "Write a comment... use @ to mention"
              }
              value={text}
              onChange={(event) => {
                const value = event.target.value;
                setText(value);
                const match = /@([\w.-]*)$/.exec(value);
                setMentionQuery(match ? match[1]!.toLowerCase() : null);
              }}
              onKeyDown={(event) => {
                if (isComposerSendShortcut(event, enterForNewLine)) {
                  event.preventDefault();
                  if (text.trim()) void submit();
                }
              }}
            />
            <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end" }}>
              {attachmentComposer(pendingAttachments, setPendingAttachments, "new", "Attach files")}
              <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={!text.trim()}>
                Comment
              </button>
            </div>
          </div>
        )
      ) : (
        <p className="small" style={{ marginTop: 12 }}>
          You have read-only access to comments. Updates appear automatically.
        </p>
      )}
    </Modal>
  );
}

function PageInsightsPanel(props: { pageId: string; onClose: () => void }) {
  const { notify } = useToast();
  const [tab, setTab] = useState<"updates" | "metrics">("updates");
  const [data, setData] = useState<{
    updates: Array<{ id: string; action: string; actorName: string | null; summary: string; createdAt: string }>;
    metrics: {
      totalViews: number;
      days: Array<{ date: string; count: number }>;
      viewers: Array<{
        userId: string;
        name: string;
        avatarIcon: string | null;
        views: number;
        lastViewedAt: string;
        isSelf: boolean;
      }>;
      createdBy: { name: string | null; at: string };
      lastEditedBy: { name: string | null; at: string };
      myShareHistory: boolean;
    };
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingShare, setSavingShare] = useState(false);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.get(`/api/pages/${props.pageId}/insights`));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.pageId]);
  useEffect(() => {
    void load();
  }, [load]);
  async function setShareHistory(next: boolean) {
    if (!data || savingShare) return;
    setSavingShare(true);
    try {
      await api.patch(`/api/pages/${props.pageId}/insights/preferences`, { shareHistory: next });
      setData((current) => (current ? { ...current, metrics: { ...current.metrics, myShareHistory: next } } : current));
      notify(next ? "Viewing history shared with page editors." : "Viewing history hidden from page editors.");
      if (next) await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSavingShare(false);
    }
  }
  const metrics = data?.metrics ?? null;
  const maxDaily = metrics ? Math.max(1, ...metrics.days.map((day) => day.count)) : 1;
  const rangeTotal = metrics ? metrics.days.reduce((sum, day) => sum + day.count, 0) : 0;
  return (
    <Modal title="Updates and metrics" onClose={props.onClose} wide>
      <div className="tabs" role="tablist" aria-label="Page insights">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "updates"}
          className={`tab${tab === "updates" ? " active" : ""}`}
          onClick={() => setTab("updates")}
        >
          <Icon name="history" size={14} /> Updates
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "metrics"}
          className={`tab${tab === "metrics" ? " active" : ""}`}
          onClick={() => setTab("metrics")}
        >
          <Icon name="bar-chart" size={14} /> Metrics
        </button>
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      {loading && !data ? <LoadingBlock /> : null}
      {data && tab === "updates" ? (
        <section aria-label="Page updates">
          {data.updates.length === 0 ? (
            <EmptyState
              title="No updates yet"
              hint="Page activity will appear here as people create and edit the page."
            />
          ) : (
            <div className="panel" style={{ padding: 0 }}>
              {data.updates.map((update) => (
                <div key={update.id} className="item-row insights-update-row">
                  <span className="insights-update-icon" aria-hidden="true">
                    <Icon name="history" size={14} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div>
                      <strong>{update.actorName ?? "Someone"}</strong> {update.summary}
                    </div>
                    <div className="small">{formatDate(update.createdAt)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}
      {data && metrics && tab === "metrics" ? (
        <section aria-label="Page metrics" className="stack" style={{ gap: 16 }}>
          <div className="insights-stat-grid">
            <div className="panel insights-stat">
              <span className="small">Total views</span>
              <strong className="insights-stat-value">{metrics.totalViews}</strong>
            </div>
            <div className="panel insights-stat">
              <span className="small">Views in the last 28 days</span>
              <strong className="insights-stat-value">{rangeTotal}</strong>
            </div>
          </div>
          <section aria-label="Views in the last 28 days">
            <div className="row-between" style={{ marginBottom: 6 }}>
              <h3 style={{ margin: 0, fontSize: "var(--text-md)" }}>Views in the last 28 days</h3>
              <span className="small">Peak: {maxDaily}</span>
            </div>
            <div
              className="insights-chart"
              role="img"
              aria-label={`Daily views for the last 28 days: ${metrics.days.map((day) => `${day.date}: ${day.count}`).join(", ")}`}
            >
              {metrics.days.map((day) => (
                <div key={day.date} className="insights-chart-day" title={`${day.date}: ${day.count} view(s)`}>
                  <div
                    className="insights-chart-bar"
                    style={{ height: `${Math.max(2, Math.round((day.count / maxDaily) * 100))}%` }}
                  />
                </div>
              ))}
            </div>
            <div className="row-between small" style={{ marginTop: 4 }}>
              <span>{metrics.days[0]?.date}</span>
              <span>{metrics.days[metrics.days.length - 1]?.date}</span>
            </div>
          </section>
          <section aria-label="Viewers">
            <h3 style={{ margin: "0 0 6px", fontSize: "var(--text-md)" }}>Viewers</h3>
            {metrics.viewers.length === 0 ? (
              <p className="small" style={{ margin: 0 }}>
                No views recorded yet. Open this page to record the first view.
              </p>
            ) : (
              <div className="panel" style={{ padding: 0 }}>
                {metrics.viewers.map((viewer) => (
                  <div key={viewer.userId} className="item-row">
                    <Avatar name={viewer.name} icon={viewer.avatarIcon} size={24} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <strong>{viewer.name}</strong>
                      {viewer.isSelf ? (
                        <span className="badge badge-muted" style={{ marginLeft: 6 }}>
                          You
                        </span>
                      ) : null}
                      <div className="small">
                        {viewer.views} view{viewer.views === 1 ? "" : "s"} · last viewed{" "}
                        {formatDate(viewer.lastViewedAt)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
          <div className="panel insights-share-row">
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>Share my viewing history</strong>
              <div className="small">
                Page editors can see your name and when you viewed this page. When off, you still appear in your own
                viewers list and views are still counted.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={metrics.myShareHistory}
              aria-label="Share my viewing history with page editors"
              className="insights-switch"
              disabled={savingShare}
              onClick={() => void setShareHistory(!metrics.myShareHistory)}
            >
              <span>{metrics.myShareHistory ? "Allowed" : "Hidden"}</span>
              <span className={`page-layout-switch${metrics.myShareHistory ? " on" : ""}`} aria-hidden="true">
                <span />
              </span>
            </button>
          </div>
          <section aria-label="Editors">
            <h3 style={{ margin: "0 0 6px", fontSize: "var(--text-md)" }}>Editors</h3>
            <div className="panel">
              <div className="row-between insights-editor-row">
                <span className="small">Created by</span>
                <span>
                  <strong>{metrics.createdBy.name ?? "Unknown"}</strong> · {formatDate(metrics.createdBy.at)}
                </span>
              </div>
              <div className="row-between insights-editor-row">
                <span className="small">Last edited by</span>
                <span>
                  <strong>{metrics.lastEditedBy.name ?? "Unknown"}</strong> · {formatDate(metrics.lastEditedBy.at)}
                </span>
              </div>
            </div>
          </section>
        </section>
      ) : null}
    </Modal>
  );
}

function HistoryPanel(props: { pageId: string; canRestore: boolean; onClose: () => void; onRestored: () => void }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [versions, setVersions] = useState<
    Array<{
      id: string;
      version: number;
      title: string;
      label: string | null;
      createdByName: string | null;
      createdAt: string;
    }>
  >([]);
  const [diff, setDiff] = useState<{
    version: number;
    versionTitle: string;
    currentTitle: string;
    added: Array<{ text: string; type?: string }>;
    removed: Array<{ text: string; type?: string }>;
    changed: Array<{ before: string; after: string; type?: string }>;
  } | null>(null);
  const [preview, setPreview] = useState<{
    version: {
      id: string;
      version: number;
      title: string;
      label: string | null;
      createdByName: string | null;
      createdAt: string;
    };
    blocks: Block[];
  } | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [diffLoadingId, setDiffLoadingId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const load = useCallback(async () => {
    const result = await api.get<{ versions: typeof versions }>(`/api/pages/${props.pageId}/versions`);
    setVersions(result.versions);
  }, [props.pageId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load().catch(() => undefined);
    };
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);
  async function openPreview(version: (typeof versions)[number]) {
    setPreviewLoadingId(version.id);
    try {
      const result = await api.get<{ version: typeof version; blocks: Block[] }>(
        `/api/pages/${props.pageId}/versions/${version.id}`,
      );
      setPreview(result);
      setDiff(null);
      setSelectedVersionId(version.id);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setPreviewLoadingId(null);
    }
  }
  async function openDiff(version: (typeof versions)[number]) {
    setDiffLoadingId(version.id);
    try {
      const result = await api.get<{
        version: number;
        versionTitle: string;
        currentTitle: string;
        diff: {
          added: Array<{ text: string; type?: string }>;
          removed: Array<{ text: string; type?: string }>;
          changed: Array<{ before: string; after: string; type?: string }>;
        };
      }>(`/api/pages/${props.pageId}/versions/${version.id}/diff`);
      setDiff({
        version: result.version,
        versionTitle: result.versionTitle,
        currentTitle: result.currentTitle,
        ...result.diff,
      });
      setPreview(null);
      setSelectedVersionId(version.id);
      if (
        result.versionTitle === result.currentTitle &&
        result.diff.added.length === 0 &&
        result.diff.removed.length === 0 &&
        result.diff.changed.length === 0
      ) {
        notify("This version matches the current page.");
      }
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setDiffLoadingId(null);
    }
  }
  function typeLabel(type?: string): string {
    return blockTypeLabel(type || "paragraph");
  }
  const diffTotal = diff ? diff.added.length + diff.removed.length + diff.changed.length : 0;
  return (
    <Modal title="Version history" onClose={props.onClose} wide>
      <div className="row" style={{ marginBottom: 12 }}>
        <input
          className="input"
          style={{ flex: 1 }}
          aria-label="Version label"
          placeholder="Version label (e.g. before review)"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
        <button
          type="button"
          className="btn btn-primary"
          onClick={async () => {
            try {
              await api.post(`/api/pages/${props.pageId}/versions`, { label: label || undefined });
              setLabel("");
              await load();
              notify("Version saved.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Save version
        </button>
      </div>
      {preview ? (
        <section className="version-preview-panel" aria-label={`Preview version ${preview.version.version}`}>
          <div className="row-between">
            <div>
              <strong>
                Previewing version {preview.version.version} · {preview.version.title || "Untitled"}
              </strong>
              <div className="small muted">
                {preview.version.label ? `${preview.version.label} · ` : ""}
                {preview.version.createdByName ?? "System"} · {formatDate(preview.version.createdAt)}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setPreview(null);
                setSelectedVersionId(null);
              }}
            >
              Close preview
            </button>
          </div>
          <div className="version-preview">
            {preview.blocks.length > 0 ? (
              <PublicBlocks blocks={preview.blocks} idPrefix="version-" currentTitle={preview.version.title} />
            ) : (
              <p className="small muted">This version had no content blocks.</p>
            )}
          </div>
        </section>
      ) : null}
      {diff ? (
        <div className="panel version-diff-panel" aria-label={`Diff of version ${diff.version}`}>
          <div className="row-between">
            <strong>Comparing version {diff.version} with the current page</strong>
            <button type="button" className="btn btn-sm" onClick={() => setDiff(null)}>
              Close diff
            </button>
          </div>
          <div className="small muted" style={{ marginTop: 4 }}>
            {diff.added.length} added · {diff.removed.length} removed · {diff.changed.length} changed
          </div>
          <div className="version-diff-list">
            {diff.versionTitle !== diff.currentTitle ? (
              <div className="version-diff-line">
                <span className="version-diff-type">Title</span>
                <span style={{ color: "var(--color-danger-fg)" }}>
                  <Icon name="minus" size={12} /> {diff.versionTitle || "Untitled"}
                </span>{" "}
                <Icon name="arrow-right" size={12} />{" "}
                <span style={{ color: "var(--color-success-fg)" }}>
                  <Icon name="plus" size={12} /> {diff.currentTitle || "Untitled"}
                </span>
              </div>
            ) : null}
            {diff.added.map((item, index) => (
              <div key={`a${index}`} className="version-diff-line" style={{ color: "var(--color-success-fg)" }}>
                <span className="version-diff-type">{typeLabel(item.type)}</span>
                <Icon name="plus" size={12} /> {item.text || typeLabel(item.type)}
              </div>
            ))}
            {diff.removed.map((item, index) => (
              <div key={`r${index}`} className="version-diff-line" style={{ color: "var(--color-danger-fg)" }}>
                <span className="version-diff-type">{typeLabel(item.type)}</span>
                <Icon name="minus" size={12} /> {item.text || typeLabel(item.type)}
              </div>
            ))}
            {diff.changed.map((item, index) => (
              <div key={`c${index}`} className="version-diff-line">
                <span className="version-diff-type">{typeLabel(item.type)}</span>
                <span style={{ color: "var(--color-danger-fg)" }}>
                  <Icon name="minus" size={12} /> {item.before || typeLabel(item.type)}
                </span>{" "}
                <Icon name="arrow-right" size={12} />{" "}
                <span style={{ color: "var(--color-success-fg)" }}>
                  <Icon name="plus" size={12} /> {item.after || typeLabel(item.type)}
                </span>
              </div>
            ))}
            {diff.versionTitle === diff.currentTitle && diffTotal === 0 ? (
              <p className="small">No differences from the current page.</p>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="version-list">
        {versions.length === 0 ? (
          <EmptyState title="No versions yet" hint="Save a version to keep a named checkpoint." />
        ) : null}
        {versions.map((version) => (
          <div
            key={version.id}
            className={`item-row version-row${selectedVersionId === version.id ? " is-selected" : ""}`}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>
                v{version.version} · {version.title || "Untitled"}
              </strong>
              <div className="small">
                {version.label ? `${version.label} · ` : ""}
                {version.createdByName ?? "System"} · {formatDate(version.createdAt)}
              </div>
            </div>
            <div className="version-actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={previewLoadingId === version.id}
                onClick={() => void openPreview(version)}
              >
                {previewLoadingId === version.id ? "Loading..." : "Preview"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={diffLoadingId === version.id}
                onClick={() => void openDiff(version)}
              >
                {diffLoadingId === version.id ? "Loading..." : "View diff"}
              </button>
              {props.canRestore ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    if (
                      !(await confirm({
                        title: "Restore version",
                        message: `Restore version ${version.version}${version.title ? ` ("${version.title}")` : ""}? The current page is saved automatically before restoring.`,
                        confirmLabel: "Restore",
                      }))
                    )
                      return;
                    try {
                      await api.post(`/api/pages/${props.pageId}/versions/${version.id}/restore`, {});
                      setPreview(null);
                      setDiff(null);
                      setSelectedVersionId(null);
                      notify("Version restored.");
                      props.onRestored();
                      await load();
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  Restore
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

function BacklinksPanel(props: { pageId: string; onClose: () => void }) {
  const [backlinks, setBacklinks] = useState<
    Array<{ pageId: string; title: string; icon: string | null; snippet: string }>
  >([]);
  useEffect(() => {
    api
      .get<{ backlinks: typeof backlinks }>(`/api/pages/${props.pageId}/backlinks`)
      .then((result) => setBacklinks(result.backlinks))
      .catch(() => undefined);
  }, [props.pageId]);
  return (
    <Modal title="Backlinks and references" onClose={props.onClose}>
      {backlinks.length === 0 ? (
        <EmptyState title="No backlinks" hint="Use [[Page title]] or links to /app/page/:id in other pages." />
      ) : null}
      <div className="stack">
        {backlinks.map((link) => (
          <Link key={link.pageId} to={`/app/page/${link.pageId}`} className="panel" onClick={props.onClose}>
            <strong>
              <PageIcon icon={link.icon} size={15} /> {link.title}
            </strong>
            <p className="small">{link.snippet}</p>
          </Link>
        ))}
      </div>
    </Modal>
  );
}

function SharePanel(props: { pageId: string; workspaceId: string; onClose: () => void; onChanged: () => void }) {
  const { notify } = useToast();
  const [access, setAccess] = useState<{
    accessLevel: string;
    canShare: boolean;
    generalAccess: { type: string; level: string; slug: string | null; expiresAt: string | null };
    unlinkedFromParent: boolean;
    entries: Array<{
      id: string;
      principalKind: string;
      principalId: string;
      level: string;
      name: string | null;
      email: string | null;
    }>;
  } | null>(null);
  const [members, setMembers] = useState<Array<{ userId: string; name: string; email: string; role: string }>>([]);
  const [groups, setGroups] = useState<Array<{ id: string; name: string }>>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [inviteLevel, setInviteLevel] = useState("edit");
  const [principalKind, setPrincipalKind] = useState("user");
  const [principalId, setPrincipalId] = useState("");
  const [entryLevel, setEntryLevel] = useState("edit");
  const [inviteResult, setInviteResult] = useState<{
    token: string;
    emailSent: boolean;
    provider: string;
    error?: string;
  } | null>(null);
  const load = useCallback(async () => {
    const [accessResult, membersResult, groupsResult] = await Promise.all([
      api.get<NonNullable<typeof access>>(`/api/pages/${props.pageId}/access`),
      api.get<{ members: typeof members }>(`/api/workspaces/${props.workspaceId}/members`),
      api.get<{ groups: typeof groups }>(`/api/workspaces/${props.workspaceId}/groups`),
    ]);
    setAccess(accessResult);
    setMembers(membersResult.members.filter((member) => member.role !== "guest"));
    setGroups(groupsResult.groups);
  }, [props.pageId, props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);

  async function saveAccess(payload: Record<string, unknown>) {
    try {
      await api.put(`/api/pages/${props.pageId}/access`, payload);
      notify("Sharing updated.");
      await load();
      props.onChanged();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  if (!access)
    return (
      <Modal title="Share" onClose={props.onClose}>
        <LoadingBlock />
      </Modal>
    );
  const publicUrl =
    access.generalAccess.slug && access.generalAccess.type === "public"
      ? `${window.location.origin}/p/${access.generalAccess.slug}`
      : null;
  return (
    <Modal title="Share page" onClose={props.onClose} wide>
      {!access.canShare ? <div className="banner">You do not have permission to change sharing.</div> : null}
      <section className="panel" style={{ marginBottom: 16 }}>
        <h3 style={{ fontSize: "var(--text-md)", marginBottom: 8 }}>General access</h3>
        <div className="row">
          <div style={{ maxWidth: 300, width: "100%" }}>
            <SelectMenu
              value={access.generalAccess.type}
              options={[
                { value: "private", label: "Only invited people", icon: "lock" },
                { value: "workspace", label: "Everyone in the workspace", icon: "users" },
                { value: "public", label: "Anyone with the link", icon: "link" },
              ]}
              disabled={!access.canShare}
              ariaLabel="General access"
              onChange={(value) =>
                void saveAccess(
                  value === "public" ? { generalAccess: "public", publicLevel: "edit" } : { generalAccess: value },
                )
              }
            />
          </div>
          {access.generalAccess.type === "public" ? (
            <div style={{ maxWidth: 180, width: "100%" }}>
              <SelectMenu
                value={access.generalAccess.level}
                options={[
                  { value: "view", label: "View", icon: "search" },
                  { value: "comment", label: "Comment", icon: "message-circle" },
                  { value: "edit", label: "Edit live", icon: "play" },
                ]}
                disabled={!access.canShare}
                ariaLabel="Public link level"
                onChange={(value) => void saveAccess({ publicLevel: value })}
              />
            </div>
          ) : null}
        </div>
        {access.generalAccess.type === "public" ? (
          <p className="small" style={{ marginTop: 6 }}>
            Anyone with this link can edit together in real time with Yjs when the level is Edit live.
          </p>
        ) : null}
        {publicUrl ? (
          <div className="row" style={{ marginTop: 8 }}>
            <code className="code-block" style={{ flex: 1 }}>
              {publicUrl}
            </code>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void copyTextToClipboard(publicUrl).then((copied) => {
                  if (copied) notify("Link copied.");
                  else notify("Could not copy link. Select the link above to copy it manually.", "error");
                });
              }}
            >
              Copy
            </button>
            <a className="btn btn-sm" href={publicUrl} target="_blank" rel="noopener noreferrer">
              Open
            </a>
          </div>
        ) : null}
        {access.canShare ? (
          <div className="row" style={{ marginTop: 10 }}>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={access.unlinkedFromParent}
                onChange={(event) => void saveAccess({ unlinkFromParent: event.target.checked })}
              />{" "}
              Unlink inherited permissions from parent
            </label>
          </div>
        ) : null}
      </section>

      <section style={{ marginBottom: 16 }}>
        <h3 style={{ fontSize: "var(--text-md)", marginBottom: 8 }}>People with access</h3>
        {access.entries.length === 0 ? <p className="small">No direct grants; creator has full access.</p> : null}
        <div className="stack">
          {access.entries.map((entry) => (
            <div key={entry.id} className="item-row">
              <span className="chip">
                <Icon
                  name={entry.principalKind === "user" ? "user" : entry.principalKind === "group" ? "users" : "plug"}
                  size={14}
                />{" "}
                {entry.name ?? entry.email ?? entry.principalId}
              </span>
              <span className={`badge ${entry.level === "full" ? "badge-success" : "badge-muted"}`}>
                {ACCESS_LEVEL_LABELS[entry.level] ?? entry.level}
              </span>
              {access.canShare ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ marginLeft: "auto" }}
                  onClick={async () => {
                    try {
                      await api.delete(`/api/pages/${props.pageId}/access/entries/${entry.id}`);
                      await load();
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  Remove
                </button>
              ) : null}
            </div>
          ))}
        </div>
        {access.canShare ? (
          <div className="row" style={{ marginTop: 10 }}>
            <div style={{ width: 130 }}>
              <SelectMenu
                value={principalKind}
                options={[
                  { value: "user", label: "User", icon: "user" },
                  { value: "group", label: "Group", icon: "users" },
                ]}
                ariaLabel="Principal type"
                onChange={(value) => {
                  setPrincipalKind(value);
                  setPrincipalId("");
                }}
              />
            </div>
            <div style={{ width: 240 }}>
              <SelectMenu
                value={principalId}
                options={[
                  { value: "", label: "Select...", icon: "user" },
                  ...(principalKind === "user"
                    ? members.map((member) => ({
                        value: member.userId,
                        label: `${member.name} (${member.email})`,
                        icon: "user" as const,
                      }))
                    : groups.map((group) => ({
                        value: group.id,
                        label: group.name,
                        icon: "users" as const,
                      }))),
                ]}
                ariaLabel="Principal"
                onChange={setPrincipalId}
              />
            </div>
            <div style={{ width: 150 }}>
              <SelectMenu
                value={entryLevel}
                options={[
                  { value: "view", label: "View", icon: "search" },
                  { value: "comment", label: "Comment", icon: "message-circle" },
                  { value: "edit", label: "Edit", icon: "type" },
                  { value: "full", label: "Full access", icon: "shield" },
                ]}
                ariaLabel="Access level"
                onChange={setEntryLevel}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!principalId}
              onClick={() => void saveAccess({ entries: [{ principalKind, principalId, level: entryLevel }] })}
            >
              Grant
            </button>
          </div>
        ) : null}
      </section>

      {access.canShare ? (
        <section className="panel">
          <h3 style={{ fontSize: "var(--text-md)", marginBottom: 8 }}>Invite by email</h3>
          <div className="row">
            <input
              className="input"
              style={{ flex: 1, minWidth: 200 }}
              type="email"
              placeholder="person@example.com"
              aria-label="Invitee email"
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
            />
            <div style={{ width: 190 }}>
              <SelectMenu
                value={inviteRole}
                options={[
                  { value: "member", label: "Member", icon: "user" },
                  { value: "guest", label: "Guest (this page only)", icon: "link" },
                  { value: "admin", label: "Admin", icon: "shield" },
                  { value: "restricted", label: "Restricted member", icon: "lock" },
                ]}
                ariaLabel="Invitee role"
                onChange={setInviteRole}
              />
            </div>
            {inviteRole === "guest" ? (
              <div style={{ width: 140 }}>
                <SelectMenu
                  value={inviteLevel}
                  options={[
                    { value: "view", label: "View", icon: "search" },
                    { value: "comment", label: "Comment", icon: "message-circle" },
                    { value: "edit", label: "Edit", icon: "type" },
                    { value: "full", label: "Full", icon: "shield" },
                  ]}
                  ariaLabel="Guest level"
                  onChange={setInviteLevel}
                />
              </div>
            ) : null}
            <button
              type="button"
              className="btn btn-primary"
              disabled={!inviteEmail.trim()}
              onClick={async () => {
                try {
                  const recipient = inviteEmail.trim();
                  const result = await api.post<{
                    inviteToken: string;
                    email?: { sent: boolean; provider: string; error?: string };
                  }>(`/api/workspaces/${props.workspaceId}/invitations`, {
                    email: recipient,
                    role: inviteRole,
                    ...(inviteRole === "guest" ? { pageId: props.pageId, level: inviteLevel } : {}),
                  });
                  setInviteResult({
                    token: result.inviteToken,
                    emailSent: Boolean(result.email?.sent),
                    provider: result.email?.provider ?? "none",
                    ...(result.email?.error ? { error: result.email.error } : {}),
                  });
                  setInviteEmail("");
                  notify(
                    result.email?.sent
                      ? `Invitation email sent to ${recipient}.`
                      : "Invitation created. Email delivery is not configured, so share the link below.",
                  );
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Invite
            </button>
          </div>
          {inviteResult ? (
            <div className="stack" style={{ marginTop: 8 }}>
              <div
                className={`banner${inviteResult.emailSent ? " banner-success" : ""}`}
                role="status"
                style={{ margin: 0 }}
              >
                {inviteResult.emailSent
                  ? "Invitation email sent."
                  : inviteResult.error && inviteResult.provider !== "none"
                    ? `Email could not be sent: ${inviteResult.error}`
                    : "Invitation created. Email delivery is not configured, so share this link manually:"}
              </div>
              <div className="row">
                <code className="code-block" style={{ flex: 1, overflowWrap: "anywhere" }}>
                  {window.location.origin}/invite/{inviteResult.token}
                </code>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    void copyTextToClipboard(`${window.location.origin}/invite/${inviteResult.token}`).then(
                      (copied) => {
                        if (copied) notify("Invitation link copied.");
                        else notify("Could not copy link. Select it above to copy manually.", "error");
                      },
                    );
                  }}
                >
                  Copy link
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </Modal>
  );
}

interface AiPanelCitation {
  pageId: string;
  title: string;
  snippet: string;
}

interface AiPanelMessage {
  id: string;
  role: string;
  content: string;
  citations: AiPanelCitation[];
  createdAt: string;
}

function AiPanel(props: {
  pageId: string;
  workspaceId: string;
  pageTitle: string;
  initialBlockId: string | null;
  initialTab: "ask" | "write";
  initialText: string;
  initialInstruction: string;
  onInsert: (text: string, mode: "replace" | "insert", blockId: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const { notify } = useToast();
  const { enterForNewLine } = useUserAppPreferences();
  const [tab, setTab] = useState<"ask" | "write">(props.initialTab);
  const [messages, setMessages] = useState<AiPanelMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [action, setAction] = useState(props.initialInstruction ? "custom" : "improve");
  const [instruction, setInstruction] = useState(props.initialInstruction);
  const [text, setText] = useState(props.initialText);
  const [result, setResult] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [applying, setApplying] = useState(false);
  const [targetLanguage, setTargetLanguage] = useState("English");

  async function ask() {
    const trimmed = question.trim();
    if (!trimmed || asking) return;
    setAsking(true);
    setQuestion("");
    setMessages((current) => [
      ...current,
      {
        id: `tmp-${Date.now()}`,
        role: "user",
        content: trimmed,
        citations: [],
        createdAt: new Date().toISOString(),
      },
    ]);
    try {
      const response = await api.post<{
        sessionId: string;
        message: { id: string; content: string; citations: AiPanelCitation[]; createdAt: string };
      }>(`/api/workspaces/${props.workspaceId}/ai/chat`, {
        sessionId,
        message: trimmed,
        pageId: props.pageId,
      });
      setSessionId(response.sessionId);
      setMessages((current) => [
        ...current,
        {
          id: response.message.id,
          role: "assistant",
          content: response.message.content,
          citations: response.message.citations ?? [],
          createdAt: response.message.createdAt,
        },
      ]);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setAsking(false);
    }
  }

  async function runWriting() {
    if (!text.trim() || writing) return;
    if (action === "custom" && !instruction.trim()) return;
    setWriting(true);
    setResult(null);
    try {
      const response = await api.post<{ text: string }>(`/api/workspaces/${props.workspaceId}/ai/write`, {
        action,
        text: text.slice(0, 60_000),
        pageId: props.pageId,
        ...(action === "custom" ? { instruction: instruction.trim() } : {}),
        ...(action === "translate" ? { language: targetLanguage } : {}),
      });
      setResult(response.text);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setWriting(false);
    }
  }

  async function applyToPage(raw: string, mode: "replace" | "insert") {
    if (!raw.trim() || applying) return;
    setApplying(true);
    try {
      await props.onInsert(raw, mode, props.initialBlockId);
    } finally {
      setApplying(false);
    }
  }

  return (
    <Modal title="Lume AI" onClose={props.onClose} wide>
      <div className="banner" style={{ marginBottom: 12 }}>
        AI uses the provider configured for this workspace or server. When you ask about the page, its content and
        connected apps such as GitHub and Google Drive are included as context.
      </div>
      <div className="tabs" role="tablist" aria-label="AI modes" style={{ marginBottom: 12 }}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "ask"}
          className={`tab${tab === "ask" ? " active" : ""}`}
          onClick={() => setTab("ask")}
        >
          <Icon name="sparkles" size={14} /> Ask AI
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "write"}
          className={`tab${tab === "write" ? " active" : ""}`}
          onClick={() => setTab("write")}
        >
          <Icon name="pencil" size={14} /> Write
        </button>
      </div>
      {tab === "ask" ? (
        <div className="stack">
          <div className="stack" style={{ maxHeight: 320, overflowY: "auto" }}>
            {messages.length === 0 ? (
              <EmptyState
                title="Ask about this page or workspace"
                hint="Answers use the current page, connected apps and other sources you can access, with citations."
              />
            ) : null}
            {messages.map((message) => (
              <div
                key={message.id}
                className="comment"
                style={{
                  background: message.role === "user" ? "var(--color-surface-sunken)" : "var(--color-accent-subtle)",
                }}
              >
                <div className="comment-meta">
                  <strong>{message.role === "user" ? "You" : "Lume AI"}</strong>
                  <span>{formatDate(message.createdAt)}</span>
                </div>
                {message.role === "assistant" ? (
                  <MarkdownView content={message.content} />
                ) : (
                  <p style={{ whiteSpace: "pre-wrap" }}>{message.content}</p>
                )}
                {message.citations?.length ? (
                  <div className="row" style={{ marginTop: 8 }}>
                    {message.citations.map((citation) => (
                      <Link
                        key={citation.pageId}
                        className="chip"
                        to={`/app/page/${citation.pageId}`}
                        onClick={props.onClose}
                      >
                        <Icon name="file-text" size={14} /> {citation.title}
                      </Link>
                    ))}
                  </div>
                ) : null}
                {message.role === "assistant" ? (
                  <div className="row" style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={applying}
                      onClick={() => void applyToPage(message.content, "insert")}
                    >
                      <Icon name="plus" size={13} /> Insert below
                    </button>
                    {props.initialBlockId ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={applying}
                        onClick={() => void applyToPage(message.content, "replace")}
                      >
                        Replace block
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
            {asking ? <div className="small">Lume AI is thinking…</div> : null}
          </div>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <textarea
              className="textarea"
              style={{ flex: 1, minHeight: 60 }}
              aria-label="Ask Lume AI about this page"
              placeholder={`Ask AI about this page… (${composerShortcutHint(enterForNewLine)})`}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (isComposerSendShortcut(event, enterForNewLine)) {
                  event.preventDefault();
                  void ask();
                }
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={!question.trim() || asking}
              onClick={() => void ask()}
            >
              {asking ? <Spinner /> : "Ask"}
            </button>
          </div>
        </div>
      ) : (
        <div className="stack">
          <div className="row" style={{ alignItems: "flex-end" }}>
            <div className="field" style={{ marginBottom: 0, minWidth: 180 }}>
              <label className="label" htmlFor="ai-panel-action">
                Action
              </label>
              <SelectMenu
                id="ai-panel-action"
                value={action}
                ariaLabel="AI action"
                options={[
                  { value: "improve", label: "Improve writing", icon: "type" },
                  { value: "fix", label: "Proofread", icon: "check-circle" },
                  { value: "explain", label: "Explain", icon: "message-circle" },
                  { value: "reformat", label: "Reformat", icon: "list" },
                  { value: "summarize", label: "Summarize", icon: "file-text" },
                  { value: "translate", label: "Translate", icon: "globe" },
                  { value: "tone", label: "Formal tone", icon: "type" },
                  { value: "continue", label: "Continue writing", icon: "type" },
                  { value: "custom", label: "Custom prompt", icon: "sparkles" },
                ]}
                onChange={setAction}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={writing || !text.trim() || (action === "custom" && !instruction.trim())}
              onClick={() => void runWriting()}
            >
              {writing ? (
                <Spinner />
              ) : (
                <>
                  <Icon name="sparkles" size={14} /> Generate
                </>
              )}
            </button>
          </div>
          {action === "custom" ? (
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label" htmlFor="ai-panel-instruction">
                Instruction
              </label>
              <input
                id="ai-panel-instruction"
                className="input"
                placeholder="e.g. Turn this into a concise project brief"
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
              />
            </div>
          ) : null}
          {action === "translate" ? (
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label" htmlFor="ai-panel-language">
                Target language
              </label>
              <SelectMenu
                id="ai-panel-language"
                value={targetLanguage}
                options={TRANSLATION_LANGUAGES}
                onChange={setTargetLanguage}
                ariaLabel="Target language"
              />
            </div>
          ) : null}
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label" htmlFor="ai-panel-text">
              Text
            </label>
            <textarea
              id="ai-panel-text"
              className="textarea"
              rows={7}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          {result ? (
            <div className="panel">
              <div className="row-between" style={{ marginBottom: 8 }}>
                <strong>Result</strong>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    void copyTextToClipboard(result).then((copied) => {
                      if (copied) notify("Copied.");
                      else notify("Could not copy result.", "error");
                    });
                  }}
                >
                  Copy
                </button>
              </div>
              <div style={{ marginBottom: 12 }}>
                <MarkdownView content={result} />
              </div>
              <div className="row">
                {props.initialBlockId ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={applying}
                    onClick={() => void applyToPage(result, "replace")}
                  >
                    Replace block
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`btn btn-sm${props.initialBlockId ? "" : " btn-primary"}`}
                  disabled={applying}
                  onClick={() => void applyToPage(result, "insert")}
                >
                  Insert below
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
