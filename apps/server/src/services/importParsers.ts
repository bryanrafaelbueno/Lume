import { inflateRawSync, inflateSync } from "node:zlib";
import { type BlockType, htmlToBlocks, type ParsedBlock } from "@lume/core";
import { strFromU8, unzipSync } from "fflate";
import { errors } from "../lib/errors";

export interface ImportedNoteDraft {
  title: string;
  blocks: ParsedBlock[];
}

export interface TrelloBoardImport {
  name: string;
  lists: Array<{ id: string; name: string }>;
  cards: Array<{
    name: string;
    description: string;
    listId: string | null;
    labels: string[];
    due: string | null;
    closed: boolean;
  }>;
}

function textBlock(text: string): ParsedBlock {
  return { type: "paragraph", richText: [{ text }], content: {} };
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function stripCdata(text: string): string {
  return text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

function linesToBlocks(lines: string[]): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  let paragraph = "";
  const flush = () => {
    const value = paragraph.trim();
    if (value) blocks.push(textBlock(value));
    paragraph = "";
  };
  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) {
      flush();
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      const level = Math.min(heading[1]!.length, 4);
      blocks.push({
        type: `heading_${level}` as BlockType,
        richText: [{ text: heading[2]!.trim() }],
        content: {},
      });
      continue;
    }
    if (/^[-*•]\s+/.test(line)) {
      flush();
      blocks.push({
        type: "bulleted_list_item",
        richText: [{ text: line.replace(/^[-*•]\s+/, "") }],
        content: {},
      });
      continue;
    }
    if (/^\d+[.)]\s+/.test(line)) {
      flush();
      blocks.push({
        type: "numbered_list_item",
        richText: [{ text: line.replace(/^\d+[.)]\s+/, "") }],
        content: {},
      });
      continue;
    }
    if (paragraph) {
      const previous = paragraph.trimEnd();
      if (/[.!?:;]$/.test(previous) || previous.length < 60) flush();
      else paragraph += " ";
    }
    paragraph += line;
  }
  flush();
  return blocks;
}

// ---------------------------------------------------------------------------
// Workflowy plain-text outline export
// ---------------------------------------------------------------------------
export interface WorkflowyNode {
  text: string;
  children: WorkflowyNode[];
}

/**
 * Parses Workflowy's plain-text export (one item per line, optional "- " bullets,
 * indentation or tabs expressing nesting) into an ordered outline tree.
 */
export function parseWorkflowyOutline(content: string): WorkflowyNode[] {
  const normalized = content.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
  const roots: WorkflowyNode[] = [];
  const stack: Array<{ indent: number; node: WorkflowyNode }> = [];
  let total = 0;
  for (const rawLine of normalized.split("\n")) {
    if (!rawLine.trim()) continue;
    const leading = rawLine.match(/^[ \t]*/)?.[0] ?? "";
    const indent = leading.replace(/\t/g, "  ").length;
    const text = rawLine
      .slice(leading.length)
      .trimEnd()
      .replace(/^(?:[-*•]|\d+[.)])\s+/, "")
      .trim();
    if (!text) continue;
    total += 1;
    if (total > 10_000) throw errors.validation("The Workflowy export has too many items (maximum 10,000)");
    if (stack.length >= 100) throw errors.validation("The Workflowy export is nested too deeply (maximum 100 levels)");
    const node: WorkflowyNode = { text, children: [] };
    while (stack.length > 0 && stack[stack.length - 1]!.indent >= indent) stack.pop();
    if (stack.length === 0) roots.push(node);
    else stack[stack.length - 1]!.node.children.push(node);
    stack.push({ indent, node });
  }
  return roots;
}

// ---------------------------------------------------------------------------
// Plain text (TXT)
// ---------------------------------------------------------------------------
export function parseTxtBlocks(content: string): ParsedBlock[] {
  const normalized = content.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
  const blocks: ParsedBlock[] = [];
  for (const chunk of normalized.split(/\n\s*\n/)) {
    const value = chunk.trim();
    if (value) blocks.push(textBlock(value));
  }
  if (blocks.length === 0) throw errors.validation("The text file is empty");
  return blocks;
}

// ---------------------------------------------------------------------------
// PDF (best-effort text extraction: literal/hex strings, Tj/TJ and FlateDecode)
// ---------------------------------------------------------------------------
interface PdfCMap {
  map: Map<number, string>;
  keyLength: number;
}

function hexToBytes(hex: string): number[] {
  const clean = hex.replace(/\s+/g, "");
  const padded = clean.length % 2 === 0 ? clean : `${clean}0`;
  const bytes: number[] = [];
  for (let index = 0; index < padded.length; index += 2) {
    bytes.push(Number.parseInt(padded.slice(index, index + 2), 16));
  }
  return bytes;
}

function bytesToUnicode(bytes: number[]): string {
  if (bytes.length === 0) return "";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(new Uint8Array(bytes.slice(2)));
  }
  if (bytes.length % 2 === 0 && bytes.some((byte) => byte > 0x7f)) {
    // Many CMaps map to UTF-16BE values; try that when the bytes look like UTF-16.
    const evenZeros = bytes.filter((byte, index) => index % 2 === 0 && byte === 0).length;
    if (evenZeros >= bytes.length / 4) return new TextDecoder("utf-16be").decode(new Uint8Array(bytes));
  }
  return Buffer.from(bytes).toString("latin1");
}

function parsePdfCMap(streams: string[]): PdfCMap {
  const map = new Map<number, string>();
  let keyLength = 0;
  for (const stream of streams) {
    if (!stream.includes("beginbfchar") && !stream.includes("beginbfrange")) continue;
    const bfcharRegex = /beginbfchar([\s\S]*?)endbfchar/g;
    for (const block of stream.matchAll(bfcharRegex)) {
      const pairs = block[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g);
      for (const pair of pairs) {
        const srcBytes = hexToBytes(pair[1]!);
        const src = srcBytes.reduce((acc, byte) => (acc << 8) | byte, 0);
        const dst = bytesToUnicode(hexToBytes(pair[2]!));
        if (srcBytes.length > 0) {
          keyLength = Math.max(keyLength, srcBytes.length);
          if (dst) map.set(src, dst);
        }
      }
    }
    const bfrangeRegex = /beginbfrange([\s\S]*?)endbfrange/g;
    for (const block of stream.matchAll(bfrangeRegex)) {
      const lines = block[1]!.split(/\r?\n/);
      for (const line of lines) {
        const single = line.match(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/);
        if (single) {
          const startBytes = hexToBytes(single[1]!);
          const start = startBytes.reduce((acc, byte) => (acc << 8) | byte, 0);
          const endBytes = hexToBytes(single[2]!);
          const end = endBytes.reduce((acc, byte) => (acc << 8) | byte, 0);
          const dstBytes = hexToBytes(single[3]!);
          if (startBytes.length === 0 || end < start || end - start > 65_536) continue;
          keyLength = Math.max(keyLength, startBytes.length);
          const base = dstBytes.reduce((acc, byte) => (acc << 8) | byte, 0);
          const width = dstBytes.length;
          for (let code = start; code <= end; code += 1) {
            const next = base + (code - start);
            const outBytes: number[] = [];
            for (let shift = (width - 1) * 8; shift >= 0; shift -= 8) outBytes.push((next >> shift) & 0xff);
            map.set(code, bytesToUnicode(outBytes));
          }
          continue;
        }
        const arrayMatch = line.match(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([\s\S]*?)\]/);
        if (arrayMatch) {
          const startBytes = hexToBytes(arrayMatch[1]!);
          const start = startBytes.reduce((acc, byte) => (acc << 8) | byte, 0);
          const endBytes = hexToBytes(arrayMatch[2]!);
          const end = endBytes.reduce((acc, byte) => (acc << 8) | byte, 0);
          if (startBytes.length === 0 || end < start) continue;
          keyLength = Math.max(keyLength, startBytes.length);
          let code = start;
          for (const target of arrayMatch[3]!.matchAll(/<([0-9a-fA-F]+)>/g)) {
            if (code > end) break;
            const value = bytesToUnicode(hexToBytes(target[1]!));
            if (value) map.set(code, value);
            code += 1;
          }
        }
      }
    }
  }
  return { map, keyLength: keyLength || 1 };
}

function decodePdfBytes(bytes: number[], cmap: PdfCMap): string {
  if (cmap.map.size > 0) {
    const width = cmap.keyLength;
    let out = "";
    for (let index = 0; index + width <= bytes.length; index += width) {
      let code = 0;
      for (let offset = 0; offset < width; offset += 1) code = (code << 8) | bytes[index + offset]!;
      const mapped = cmap.map.get(code);
      if (mapped !== undefined) out += mapped;
      else if (width === 1) out += String.fromCharCode(code);
    }
    if (out) return out;
  }
  return Buffer.from(bytes).toString("latin1");
}

function decodePdfLiteralText(raw: string, cmap: PdfCMap): string {
  const bytes: number[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    bytes.push(raw.charCodeAt(index) & 0xff);
  }
  return decodePdfBytes(bytes, cmap);
}

function readPdfLiteral(source: string, start: number): { value: string; end: number } {
  let depth = 0;
  let index = start;
  let out = "";
  while (index < source.length) {
    const ch = source[index]!;
    if (ch === "\\") {
      index += 1;
      if (index >= source.length) break;
      const escaped = source[index]!;
      const simple: Record<string, string> = {
        n: "\n",
        r: "\r",
        t: "\t",
        b: "\b",
        f: "\f",
        "(": "(",
        ")": ")",
        "\\": "\\",
      };
      if (Object.hasOwn(simple, escaped)) {
        out += simple[escaped];
        index += 1;
      } else if (escaped === "\r") {
        index += 1;
        if (source[index] === "\n") index += 1;
      } else if (escaped === "\n") {
        index += 1;
      } else if (/[0-7]/.test(escaped)) {
        let octal = escaped;
        index += 1;
        for (let count = 0; count < 2 && index < source.length && /[0-7]/.test(source[index]!); count += 1) {
          octal += source[index]!;
          index += 1;
        }
        out += String.fromCharCode(Number.parseInt(octal, 8));
      } else {
        out += escaped;
        index += 1;
      }
      continue;
    }
    if (ch === "(") {
      depth += 1;
      if (depth > 1) out += ch;
      index += 1;
      continue;
    }
    if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        index += 1;
        break;
      }
      out += ch;
      index += 1;
      continue;
    }
    out += ch;
    index += 1;
  }
  return { value: out, end: index };
}

function readPdfHex(source: string, start: number): { hex: string; end: number } {
  let index = start + 1;
  let hex = "";
  while (index < source.length && source[index] !== ">") {
    hex += source[index]!;
    index += 1;
  }
  return { hex, end: Math.min(index + 1, source.length) };
}

function extractPdfStreams(buffer: Buffer): string[] {
  const raw = buffer.toString("latin1");
  const streams: string[] = [];
  const regex = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    const dictStart = raw.lastIndexOf("<<", match.index);
    const dict = dictStart >= 0 ? raw.slice(dictStart, match.index) : "";
    let data = raw.slice(start, end);
    if (data.endsWith("\r\n")) data = data.slice(0, -2);
    else if (data.endsWith("\n") || data.endsWith("\r")) data = data.slice(0, -1);
    const bytes = Buffer.from(data, "latin1");
    if (/\/FlateDecode/.test(dict)) {
      try {
        streams.push(inflateSync(bytes).toString("latin1"));
        continue;
      } catch {
        try {
          streams.push(inflateRawSync(bytes).toString("latin1"));
          continue;
        } catch {
          continue;
        }
      }
    }
    if (/\/Filter/.test(dict)) continue;
    streams.push(data);
  }
  return streams;
}

function extractTextLinesFromPdfStream(stream: string, cmap: PdfCMap): string[] {
  const lines: string[] = [];
  let current = "";
  let numbers: number[] = [];
  let lastMatrixY: number | null = null;
  const flush = () => {
    const text = current.replace(/[ \t]+/g, " ").trim();
    if (text) lines.push(text);
    current = "";
  };
  let index = 0;
  while (index < stream.length) {
    const ch = stream[index]!;
    if (ch === "(") {
      const literal = readPdfLiteral(stream, index);
      current += decodePdfLiteralText(literal.value, cmap);
      index = literal.end;
      continue;
    }
    if (ch === "<" && stream[index + 1] !== "<") {
      const hex = readPdfHex(stream, index);
      current += decodePdfBytes(hexToBytes(hex.hex), cmap);
      index = hex.end;
      continue;
    }
    if (ch === "[") {
      index += 1;
      let arrayText = "";
      while (index < stream.length && stream[index] !== "]") {
        const inner = stream[index]!;
        if (inner === "(") {
          const literal = readPdfLiteral(stream, index);
          arrayText += decodePdfLiteralText(literal.value, cmap);
          index = literal.end;
          continue;
        }
        if (inner === "<" && stream[index + 1] !== "<") {
          const hex = readPdfHex(stream, index);
          arrayText += decodePdfBytes(hexToBytes(hex.hex), cmap);
          index = hex.end;
          continue;
        }
        if (inner === "-" || inner === "+" || inner === "." || (inner >= "0" && inner <= "9")) {
          let token = inner;
          index += 1;
          while (index < stream.length && /[0-9.+-]/.test(stream[index]!)) {
            token += stream[index]!;
            index += 1;
          }
          const value = Number(token);
          if (Number.isFinite(value) && value <= -180 && arrayText && !arrayText.endsWith(" ")) arrayText += " ";
          continue;
        }
        index += 1;
      }
      index += 1;
      current += arrayText;
      continue;
    }
    if (ch === "-" || ch === "+" || ch === "." || (ch >= "0" && ch <= "9")) {
      let token = ch;
      index += 1;
      while (index < stream.length && /[0-9.+-]/.test(stream[index]!)) {
        token += stream[index]!;
        index += 1;
      }
      const value = Number(token);
      if (Number.isFinite(value)) numbers.push(value);
      continue;
    }
    if (/[A-Za-z'"*]/.test(ch)) {
      let operator = ch;
      index += 1;
      while (index < stream.length && /[A-Za-z0-9*'"]/.test(stream[index]!)) {
        operator += stream[index]!;
        index += 1;
      }
      if (operator === "T*" || operator === "'" || operator === '"') {
        flush();
      } else if (operator === "Td" || operator === "TD") {
        if (numbers.length >= 2) {
          const tx = numbers[numbers.length - 2]!;
          const ty = numbers[numbers.length - 1]!;
          if (Math.abs(ty) > 0.5) flush();
          else if (tx > 8 && current && !current.endsWith(" ")) current += " ";
        }
      } else if (operator === "Tm") {
        if (numbers.length >= 6) {
          const y = numbers[numbers.length - 1]!;
          if (lastMatrixY !== null && Math.abs(y - lastMatrixY) > 2) flush();
          lastMatrixY = y;
        }
      } else if (operator === "ET") {
        flush();
      }
      numbers = [];
      continue;
    }
    if (ch === "B" && stream.startsWith("BT", index)) {
      numbers = [];
      index += 2;
      continue;
    }
    index += 1;
  }
  flush();
  return lines;
}

export function parsePdfBlocks(buffer: Buffer): ParsedBlock[] {
  if (buffer.length === 0 || !buffer.subarray(0, 5).toString("latin1").startsWith("%PDF-")) {
    throw errors.validation("Invalid PDF file");
  }
  const streams = extractPdfStreams(buffer);
  if (streams.length === 0) throw errors.validation("No extractable text found in the PDF");
  const cmap = parsePdfCMap(streams);
  const lines: string[] = [];
  for (const stream of streams) {
    if (!/\bBT\b/.test(stream) && !/\bTj\b/.test(stream) && !/\bTJ\b/.test(stream)) continue;
    lines.push(...extractTextLinesFromPdfStream(stream, cmap));
    lines.push("");
  }
  const blocks = linesToBlocks(lines);
  if (blocks.length === 0) throw errors.validation("No extractable text found in the PDF");
  return blocks.slice(0, 5000);
}

// ---------------------------------------------------------------------------
// DOCX (WordprocessingML paragraphs, headings, lists and tables)
// ---------------------------------------------------------------------------
function docxParagraphText(inner: string): string {
  let text = "";
  const tokenRegex = /<w:t(?=[\s>])[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/?>|<w:br\b[^>]*\/?>/g;
  for (const match of inner.matchAll(tokenRegex)) {
    if (match[0].startsWith("<w:tab")) text += "\t";
    else if (match[0].startsWith("<w:br")) text += "\n";
    else text += decodeXmlEntities(match[1] ?? "");
  }
  return text;
}

function docxTableRows(tableXml: string): string[][] {
  const rows: string[][] = [];
  for (const rowMatch of tableXml.matchAll(/<w:tr(?=[\s>])[^>]*>([\s\S]*?)<\/w:tr>/g)) {
    const cells: string[] = [];
    for (const cellMatch of rowMatch[1]!.matchAll(/<w:tc(?=[\s>])[^>]*>([\s\S]*?)<\/w:tc>/g)) {
      const paragraphs: string[] = [];
      for (const paragraphMatch of cellMatch[1]!.matchAll(/<w:p(?=[\s>])[^>]*>([\s\S]*?)<\/w:p>/g)) {
        const value = docxParagraphText(paragraphMatch[1]!).trim();
        if (value) paragraphs.push(value);
      }
      cells.push(paragraphs.join("\n"));
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

export function parseDocxBlocks(buffer: Buffer): ParsedBlock[] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buffer));
  } catch {
    throw errors.validation("Invalid DOCX file");
  }
  const entry = Object.entries(files).find(([name]) => name.toLowerCase() === "word/document.xml");
  if (!entry) throw errors.validation("Invalid DOCX file (missing word/document.xml)");
  const xml = strFromU8(entry[1]);
  const blocks: ParsedBlock[] = [];
  const blockRegex = /<w:(p|tbl)(?=[\s>])/g;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(xml)) !== null) {
    const kind = match[1]!;
    const start = match.index;
    if (kind === "tbl") {
      const close = xml.indexOf("</w:tbl>", start);
      if (close < 0) break;
      const rows = docxTableRows(xml.slice(start, close + "</w:tbl>".length));
      if (rows.length > 0) blocks.push({ type: "table", richText: [], content: { rows } });
      blockRegex.lastIndex = close + "</w:tbl>".length;
      continue;
    }
    const openEnd = xml.indexOf(">", start);
    if (openEnd < 0) break;
    const close = xml.indexOf("</w:p>", openEnd);
    if (close < 0) break;
    const inner = xml.slice(openEnd + 1, close);
    blockRegex.lastIndex = close + "</w:p>".length;
    const text = docxParagraphText(inner).trim();
    if (!text) continue;
    const style = inner.match(/<w:pStyle[^>]*w:val="([^"]+)"/)?.[1] ?? "";
    const isList = /<w:numPr\b/.test(inner) || /List/i.test(style);
    let type: BlockType = "paragraph";
    if (/^Title$/i.test(style)) type = "heading_1";
    else if (/^Heading\s*([1-6])$/i.test(style)) {
      const level = Math.min(Number(style.replace(/\D/g, "")), 4);
      type = `heading_${level}` as BlockType;
    } else if (isList) type = "bulleted_list_item";
    else if (/^Quote$/i.test(style)) type = "quote";
    else if (/^Code$/i.test(style)) {
      blocks.push({
        type: "code",
        richText: [{ text }],
        content: { language: "plain text", code: text },
      });
      continue;
    }
    blocks.push({ type, richText: [{ text }], content: {} });
  }
  if (blocks.length === 0) throw errors.validation("The Word document contains no readable text");
  return blocks.slice(0, 5000);
}

// ---------------------------------------------------------------------------
// EPUB (container.xml -> OPF manifest/spine -> XHTML chapters)
// ---------------------------------------------------------------------------
function zipFile(files: Record<string, Uint8Array>, path: string): Uint8Array | null {
  const normalized = path.replace(/^\.?\//, "").replace(/\\/g, "/");
  if (files[normalized]) return files[normalized]!;
  const lower = normalized.toLowerCase();
  const found = Object.entries(files).find(([name]) => name.replace(/^\.?\//, "").toLowerCase() === lower);
  return found ? found[1] : null;
}

function xmlAttr(tag: string, name: string): string | null {
  const match =
    tag.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i")) ??
    tag.match(new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, "i"));
  return match ? decodeXmlEntities(match[1]!) : null;
}

export function parseEpubBook(buffer: Buffer, fallbackTitle?: string): ImportedNoteDraft {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buffer));
  } catch {
    throw errors.validation("Invalid EPUB file");
  }
  const containerBytes = zipFile(files, "META-INF/container.xml");
  let opfPath = "";
  if (containerBytes) {
    const containerXml = strFromU8(containerBytes);
    opfPath = xmlAttr(containerXml.match(/<rootfile\b[^>]*>/i)?.[0] ?? "", "full-path") ?? "";
  }
  if (!opfPath) {
    const opfEntry = Object.keys(files).find((name) => name.toLowerCase().endsWith(".opf"));
    if (opfEntry) opfPath = opfEntry;
  }
  const opfBytes = opfPath ? zipFile(files, opfPath) : null;
  if (!opfBytes) throw errors.validation("Invalid EPUB file (missing package document)");
  const opf = strFromU8(opfBytes);
  const rawTitle = opf.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1];
  const bookTitle = rawTitle ? decodeXmlEntities(stripCdata(rawTitle)).replace(/\s+/g, " ").trim() : "";
  const baseDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const manifest = new Map<string, string>();
  for (const itemMatch of opf.matchAll(/<item\b[^>]*>/gi)) {
    const tag = itemMatch[0];
    const id = xmlAttr(tag, "id");
    const href = xmlAttr(tag, "href");
    if (id && href) manifest.set(id, href);
  }
  const chapterPaths: string[] = [];
  for (const refMatch of opf.matchAll(/<itemref\b[^>]*>/gi)) {
    const idref = xmlAttr(refMatch[0], "idref");
    const href = idref ? manifest.get(idref) : null;
    if (!href) continue;
    let decodedHref = href;
    try {
      decodedHref = decodeURIComponent(href);
    } catch {
      // Keep the raw href when it is not valid percent-encoding.
    }
    const resolved = `${baseDir}${decodedHref}`.replace(/\/\.\//g, "/");
    if (zipFile(files, resolved)) chapterPaths.push(resolved);
  }
  if (chapterPaths.length === 0) {
    for (const name of Object.keys(files).sort()) {
      if (/\.(xhtml|html?)$/i.test(name)) chapterPaths.push(name);
    }
  }
  const blocks: ParsedBlock[] = [];
  for (const path of chapterPaths.slice(0, 300)) {
    const chapterBytes = zipFile(files, path);
    if (!chapterBytes) continue;
    const html = strFromU8(chapterBytes);
    const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? html;
    const chapterBlocks = htmlToBlocks(body);
    if (chapterBlocks.length > 0) {
      if (blocks.length > 0) blocks.push({ type: "divider", content: {} });
      blocks.push(...chapterBlocks);
    }
  }
  if (blocks.length === 0) throw errors.validation("The EPUB contains no readable chapters");
  return {
    title: bookTitle || fallbackTitle || "Imported EPUB",
    blocks: blocks.slice(0, 8000),
  };
}

// ---------------------------------------------------------------------------
// Evernote export (ENEX XML with note titles and ENML HTML content)
// ---------------------------------------------------------------------------
export function parseEnexNotes(content: string): ImportedNoteDraft[] {
  const notes: ImportedNoteDraft[] = [];
  for (const noteMatch of content.matchAll(/<note(?=[\s>])[^>]*>([\s\S]*?)<\/note>/gi)) {
    const body = noteMatch[1]!;
    const rawTitle = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
    const title = decodeXmlEntities(stripCdata(rawTitle)).replace(/\s+/g, " ").trim() || "Imported note";
    const rawContent = body.match(/<content[^>]*>([\s\S]*?)<\/content>/i)?.[1] ?? "";
    const hasCdata = /<!\[CDATA\[/.test(rawContent);
    const html = hasCdata ? stripCdata(rawContent) : decodeXmlEntities(rawContent);
    let blocks = htmlToBlocks(html);
    if (blocks.length === 0) {
      const plain = decodeXmlEntities(html.replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
      if (plain) blocks = [textBlock(plain)];
    }
    if (blocks.length === 0) blocks = [textBlock("(Empty note)")];
    notes.push({ title: title.slice(0, 200), blocks });
    if (notes.length >= 500) break;
  }
  if (notes.length === 0) throw errors.validation("No notes found in the Evernote export");
  return notes;
}

// ---------------------------------------------------------------------------
// Trello board JSON
// ---------------------------------------------------------------------------
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cardLabelNames(card: Record<string, unknown>, boardLabels: Map<string, string>): string[] {
  const labels = Array.isArray(card.labels) ? card.labels : Array.isArray(card.idLabels) ? card.idLabels : [];
  const names: string[] = [];
  for (const label of labels) {
    if (typeof label === "string") {
      const mapped = boardLabels.get(label) ?? label;
      if (mapped.trim()) names.push(mapped.trim());
      continue;
    }
    const record = asRecord(label);
    if (!record) continue;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const color = typeof record.color === "string" ? record.color.trim() : "";
    const value = name || color;
    if (value) names.push(value);
  }
  return [...new Set(names)];
}

export function parseTrelloBoards(content: string): TrelloBoardImport[] {
  let payload: unknown;
  try {
    payload = JSON.parse(content);
  } catch {
    throw errors.validation("Invalid Trello JSON");
  }
  const rawBoards = Array.isArray(payload) ? payload : [payload];
  const boards: TrelloBoardImport[] = [];
  for (const rawBoard of rawBoards) {
    const board = asRecord(rawBoard);
    if (!board) continue;
    const listsRaw = Array.isArray(board.lists) ? board.lists : [];
    const cardsRaw = Array.isArray(board.cards) ? board.cards : [];
    if (!board.name && listsRaw.length === 0 && cardsRaw.length === 0) continue;
    const lists: Array<{ id: string; name: string }> = [];
    for (const rawList of listsRaw) {
      const list = asRecord(rawList);
      if (!list) continue;
      const id = typeof list.id === "string" ? list.id : "";
      const name = typeof list.name === "string" ? list.name.trim() : "";
      if (name) lists.push({ id, name });
    }
    const boardLabels = new Map<string, string>();
    for (const rawLabel of Array.isArray(board.labels) ? board.labels : []) {
      const label = asRecord(rawLabel);
      if (!label) continue;
      const id = typeof label.id === "string" ? label.id : "";
      const name = typeof label.name === "string" ? label.name.trim() : "";
      const color = typeof label.color === "string" ? label.color.trim() : "";
      if (id && (name || color)) boardLabels.set(id, name || color);
    }
    const cards: TrelloBoardImport["cards"] = [];
    for (const rawCard of cardsRaw) {
      const card = asRecord(rawCard);
      if (!card) continue;
      const dueRaw = typeof card.due === "string" ? card.due : null;
      let due: string | null = null;
      if (dueRaw) {
        const date = new Date(dueRaw);
        if (!Number.isNaN(date.getTime())) due = date.toISOString().slice(0, 10);
      }
      cards.push({
        name: typeof card.name === "string" ? card.name.trim() : "",
        description: typeof card.desc === "string" ? card.desc : "",
        listId: typeof card.idList === "string" ? card.idList : null,
        labels: cardLabelNames(card, boardLabels),
        due,
        closed: card.closed === true,
      });
    }
    boards.push({
      name: typeof board.name === "string" && board.name.trim() ? board.name.trim() : "Imported Trello board",
      lists,
      cards,
    });
  }
  if (boards.length === 0) throw errors.validation("No Trello boards found in the JSON file");
  return boards;
}
