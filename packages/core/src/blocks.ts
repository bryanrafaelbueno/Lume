/** Block model, rich text, fractional ordering and block validation (FUN-010..FUN-033). */

export const BLOCK_TYPES = [
  "paragraph",
  "heading_1",
  "heading_2",
  "heading_3",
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

export interface RichTextAnnotations {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  code?: boolean;
  color?: string;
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
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    id: "text",
    label: "Texto",
    keywords: ["text", "paragraph", "paragrafo", "p"],
    blockType: "paragraph",
    description: "Parágrafo simples",
    group: "basic",
  },
  {
    id: "h1",
    label: "Título 1",
    keywords: ["h1", "heading", "titulo"],
    blockType: "heading_1",
    description: "Cabeçalho grande",
    group: "basic",
  },
  {
    id: "h2",
    label: "Título 2",
    keywords: ["h2", "heading", "titulo"],
    blockType: "heading_2",
    description: "Cabeçalho médio",
    group: "basic",
  },
  {
    id: "h3",
    label: "Título 3",
    keywords: ["h3", "heading", "titulo"],
    blockType: "heading_3",
    description: "Cabeçalho pequeno",
    group: "basic",
  },
  {
    id: "bulleted",
    label: "Lista com marcadores",
    keywords: ["bullet", "ul", "lista"],
    blockType: "bulleted_list_item",
    description: "Item de lista",
    group: "basic",
  },
  {
    id: "numbered",
    label: "Lista numerada",
    keywords: ["number", "ol", "numerada"],
    blockType: "numbered_list_item",
    description: "Item numerado",
    group: "basic",
  },
  {
    id: "todo",
    label: "Lista de tarefas",
    keywords: ["todo", "check", "tarefa"],
    blockType: "to_do",
    description: "Checkbox de tarefa",
    group: "basic",
  },
  {
    id: "toggle",
    label: "Toggle",
    keywords: ["toggle", "expansivel"],
    blockType: "toggle",
    description: "Seção expansível",
    group: "basic",
  },
  {
    id: "callout",
    label: "Callout",
    keywords: ["callout", "destaque", "nota"],
    blockType: "callout",
    description: "Bloco de destaque",
    group: "basic",
  },
  {
    id: "quote",
    label: "Citação",
    keywords: ["quote", "citacao"],
    blockType: "quote",
    description: "Citação",
    group: "basic",
  },
  {
    id: "divider",
    label: "Divisor",
    keywords: ["divider", "hr", "linha"],
    blockType: "divider",
    description: "Linha divisória",
    group: "basic",
  },
  {
    id: "code",
    label: "Código",
    keywords: ["code", "codigo", "pre"],
    blockType: "code",
    description: "Bloco de código",
    group: "basic",
  },
  {
    id: "equation",
    label: "Equação",
    keywords: ["equation", "math", "latex"],
    blockType: "equation",
    description: "Fórmula matemática",
    group: "basic",
  },
  {
    id: "columns",
    label: "Colunas",
    keywords: ["column", "columns", "colunas"],
    blockType: "column_list",
    description: "Layout em colunas",
    group: "advanced",
  },
  {
    id: "tab",
    label: "Abas",
    keywords: ["tab", "abas"],
    blockType: "tab",
    description: "Conteúdo em abas",
    group: "advanced",
  },
  {
    id: "table",
    label: "Tabela simples",
    keywords: ["table", "tabela"],
    blockType: "table",
    description: "Tabela simples",
    group: "advanced",
  },
  {
    id: "synced",
    label: "Bloco sincronizado",
    keywords: ["synced", "sincronizado"],
    blockType: "synced_block",
    description: "Conteúdo compartilhado",
    group: "advanced",
  },
  {
    id: "image",
    label: "Imagem",
    keywords: ["image", "imagem", "foto"],
    blockType: "image",
    description: "Imagem por URL ou upload",
    group: "media",
  },
  {
    id: "video",
    label: "Vídeo",
    keywords: ["video"],
    blockType: "video",
    description: "Vídeo incorporado",
    group: "media",
  },
  {
    id: "audio",
    label: "Áudio",
    keywords: ["audio"],
    blockType: "audio",
    description: "Áudio incorporado",
    group: "media",
  },
  {
    id: "file",
    label: "Arquivo",
    keywords: ["file", "arquivo", "pdf"],
    blockType: "file",
    description: "Anexo de arquivo",
    group: "media",
  },
  {
    id: "embed",
    label: "Embed",
    keywords: ["embed", "incorporar"],
    blockType: "embed",
    description: "Conteúdo externo",
    group: "media",
  },
  {
    id: "bookmark",
    label: "Bookmark",
    keywords: ["bookmark", "link"],
    blockType: "bookmark",
    description: "Cartão de link",
    group: "media",
  },
  {
    id: "child_page",
    label: "Subpágina",
    keywords: ["page", "subpage", "pagina"],
    blockType: "child_page",
    description: "Criar subpágina",
    group: "basic",
  },
  {
    id: "child_database",
    label: "Database",
    keywords: ["database", "db", "banco"],
    blockType: "child_database",
    description: "Criar database",
    group: "database",
  },
  {
    id: "toc",
    label: "Sumário",
    keywords: ["toc", "sumario", "indice"],
    blockType: "table_of_contents",
    description: "Tabela de conteúdo",
    group: "basic",
  },
  {
    id: "breadcrumb",
    label: "Breadcrumb",
    keywords: ["breadcrumb"],
    blockType: "breadcrumb",
    description: "Trilha de navegação",
    group: "basic",
  },
  {
    id: "button",
    label: "Botão",
    keywords: ["button", "botao"],
    blockType: "button",
    description: "Botão com ações",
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
    throw new Error(`Ordem inválida: "${before}" deve ser menor que "${after}"`);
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
    errors.push(`Tipo de bloco não suportado: ${block.type}`);
    return errors;
  }
  const content = block.content ?? {};
  const mediaTypes = new Set(["image", "video", "audio", "file", "pdf", "embed", "bookmark", "link_preview"]);
  if (mediaTypes.has(block.type)) {
    const url = content.url;
    if (url !== undefined && url !== null && url !== "") {
      if (typeof url !== "string") {
        errors.push("URL deve ser texto");
      } else if (!isSafeUrl(url)) {
        errors.push("URL insegura: apenas http(s), mailto e caminhos locais são permitidos");
      }
    } else if (typeof content.fileId !== "string") {
      errors.push("Bloco de mídia exige URL ou fileId");
    }
  }
  if (block.type === "code" && typeof content.code === "string" && content.code.length > 200_000) {
    errors.push("Bloco de código excede o limite de 200 mil caracteres");
  }
  if (block.type === "column_list") {
    // children must be column blocks; validated by the caller against children.
    if (content.children !== undefined && !Array.isArray(content.children)) {
      errors.push("column_list deve conter uma lista de colunas");
    }
  }
  if (block.type === "table") {
    const rows = content.rows;
    if (rows !== undefined && !Array.isArray(rows)) errors.push("table deve conter linhas");
  }
  if (block.type === "synced_block") {
    if (content.originalBlockId !== undefined && typeof content.originalBlockId !== "string") {
      errors.push("originalBlockId inválido");
    }
  }
  if (block.richText) {
    for (const span of block.richText) {
      if (typeof span.text !== "string") errors.push("Rich text inválido");
      else if (span.text.length > 2000) errors.push("Rich text excede 2000 caracteres por span");
      if (span.link && !isSafeUrl(span.link.url)) errors.push("Link de rich text inseguro");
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
    if (childrenTypes.length === 0) errors.push("tab exige conteúdo");
  }
  return errors;
}

function showInvalid(types: readonly BlockType[], expected: BlockType, errors: string[]): void {
  for (const type of types) {
    if (type !== expected) errors.push(`Container espera blocos "${expected}", recebido "${type}"`);
  }
}
