import { inflateSync, strFromU8, unzipSync } from "fflate";

const MAX_EXTRACTED_CHARS = 30_000;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

function cleanText(text: string): string {
  return text
    .replaceAll(String.fromCharCode(0), "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripHtml(html: string): string {
  return cleanText(
    decodeXmlEntities(
      html
        .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
        .replace(/<\/(p|div|li|tr|h[1-6]|section|article)>/gi, "\n")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]+>/g, " "),
    )
      .replace(/[ \t]+/g, " ")
      .trim(),
  );
}

function extractXmlTextTags(xml: string, tag: RegExp): string[] {
  return [...xml.matchAll(tag)].map((match) => decodeXmlEntities(match[1] ?? ""));
}

export function extractDocxText(bytes: Uint8Array): string {
  try {
    const files = unzipSync(bytes);
    const documentXml = files["word/document.xml"];
    if (!documentXml) return "";
    const xml = strFromU8(documentXml);
    const paragraphs = xml
      .split(/<\/w:p>/i)
      .map((paragraph) =>
        [...paragraph.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gi)]
          .map((match) => decodeXmlEntities(match[1] ?? ""))
          .join(""),
      )
      .map((line) => line.trim())
      .filter(Boolean);
    return cleanText(paragraphs.join("\n")).slice(0, MAX_EXTRACTED_CHARS);
  } catch {
    return "";
  }
}

export function extractXlsxText(bytes: Uint8Array): string {
  try {
    const files = unzipSync(bytes);
    const sharedXml = files["xl/sharedStrings.xml"] ? strFromU8(files["xl/sharedStrings.xml"]!) : "";
    const shared = sharedXml
      ? [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/gi)].map((match) =>
          extractXmlTextTags(match[1] ?? "", /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi).join(""),
        )
      : [];
    const sheetNames = Object.keys(files)
      .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
      .sort((left, right) => left.localeCompare(right, "en-US", { numeric: true }));
    const lines: string[] = [];
    for (const sheetName of sheetNames) {
      const xml = strFromU8(files[sheetName]!);
      for (const rowMatch of xml.matchAll(/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/gi)) {
        const cells: string[] = [];
        for (const cellMatch of (rowMatch[1] ?? "").matchAll(/<c(?:\s[^>]*)?>([\s\S]*?)<\/c>/gi)) {
          const cellXml = cellMatch[1] ?? "";
          const valueMatch = /<v>([\s\S]*?)<\/v>/i.exec(cellXml);
          const inline = extractXmlTextTags(cellXml, /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi).join("");
          if (inline) cells.push(inline);
          else if (valueMatch) {
            const raw = decodeXmlEntities(valueMatch[1] ?? "");
            const index = Number(raw);
            cells.push(Number.isInteger(index) && shared[index] !== undefined ? shared[index]! : raw);
          }
        }
        if (cells.some((cell) => cell.trim())) lines.push(cells.join("\t"));
      }
    }
    return cleanText(lines.join("\n")).slice(0, MAX_EXTRACTED_CHARS);
  } catch {
    return "";
  }
}

export function extractPptxText(bytes: Uint8Array): string {
  try {
    const files = unzipSync(bytes);
    const slideNames = Object.keys(files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((left, right) => left.localeCompare(right, "en-US", { numeric: true }));
    const lines: string[] = [];
    for (const slideName of slideNames) {
      const xml = strFromU8(files[slideName]!);
      const texts = extractXmlTextTags(xml, /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/gi).filter((text) => text.trim());
      if (texts.length > 0) lines.push(texts.join(" "));
    }
    return cleanText(lines.join("\n")).slice(0, MAX_EXTRACTED_CHARS);
  } catch {
    return "";
  }
}

function decodePdfLiteral(value: string): string {
  return value
    .replace(/\\([nrtbf])/g, (_, code: string) => {
      if (code === "n") return "\n";
      if (code === "r") return "\r";
      if (code === "t") return "\t";
      if (code === "b") return "\b";
      return "\f";
    })
    .replace(/\\([()\\])/g, "$1")
    .replace(/\\([0-7]{1,3})/g, (_, octal: string) => String.fromCharCode(Number.parseInt(octal, 8)))
    .replace(/\\\r?\n/g, "");
}

function decodePdfHex(value: string): string {
  const cleaned = value.replace(/[^0-9a-f]/gi, "");
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  let result = "";
  for (let index = 0; index < padded.length; index += 2) {
    result += String.fromCharCode(Number.parseInt(padded.slice(index, index + 2), 16));
  }
  return result;
}

function pdfContentText(content: string): string {
  const parts: string[] = [];
  const tokenPattern = /\((?:\\.|[^\\()])*\)\s*Tj|\[(?:[\s\S]*?)\]\s*TJ|<[0-9A-Fa-f\s]+>\s*Tj|T\*|Td|TD|ET/g;
  for (const match of content.matchAll(tokenPattern)) {
    const token = match[0];
    if (token === "T*" || token === "ET" || token === "Td" || token === "TD") {
      parts.push("\n");
      continue;
    }
    if (token.endsWith("TJ")) {
      const array = token.slice(0, token.lastIndexOf("]") + 1);
      let line = "";
      for (const piece of array.matchAll(/\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>/g)) {
        const raw = piece[0];
        if (raw.startsWith("(")) line += decodePdfLiteral(raw.slice(1, -1));
        else line += decodePdfHex(raw.slice(1, -1));
      }
      if (line) parts.push(line);
      continue;
    }
    if (token.startsWith("<")) {
      const raw = token.slice(0, token.indexOf(">") + 1);
      parts.push(decodePdfHex(raw.slice(1, -1)));
      continue;
    }
    const raw = token.slice(0, token.lastIndexOf(")") + 1);
    parts.push(decodePdfLiteral(raw.slice(1, -1)));
  }
  return parts.join("");
}

export function extractPdfText(bytes: Uint8Array): string {
  try {
    const binary = Buffer.from(bytes).toString("latin1");
    const chunks: string[] = [];
    let position = 0;
    while (position < binary.length) {
      const streamIndex = binary.indexOf("stream", position);
      if (streamIndex < 0) break;
      let dataStart = streamIndex + 6;
      if (binary[dataStart] === "\r" && binary[dataStart + 1] === "\n") dataStart += 2;
      else if (binary[dataStart] === "\n" || binary[dataStart] === "\r") dataStart += 1;
      const endIndex = binary.indexOf("endstream", dataStart);
      if (endIndex < 0) break;
      let dataEnd = endIndex;
      if (binary[dataEnd - 1] === "\n") dataEnd -= 1;
      if (binary[dataEnd - 1] === "\r") dataEnd -= 1;
      const header = binary.slice(Math.max(0, streamIndex - 400), streamIndex);
      const rawBytes = Uint8Array.from(Buffer.from(binary.slice(dataStart, dataEnd), "latin1"));
      let decoded = "";
      try {
        const streamBytes = /\/FlateDecode/i.test(header) ? inflateSync(rawBytes) : rawBytes;
        decoded = Buffer.from(streamBytes).toString("latin1");
      } catch {
        decoded = "";
      }
      if (decoded) chunks.push(pdfContentText(decoded));
      position = endIndex + "endstream".length;
    }
    return cleanText(chunks.join("\n").replace(/[ \t]{2,}/g, " ")).slice(0, MAX_EXTRACTED_CHARS);
  } catch {
    return "";
  }
}

export function extractPlainText(bytes: Uint8Array, mimeType: string): string {
  const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (/html/i.test(mimeType)) return stripHtml(decoded).slice(0, MAX_EXTRACTED_CHARS);
  return cleanText(decoded).slice(0, MAX_EXTRACTED_CHARS);
}

export function extractTextFromBytes(
  bytes: Uint8Array,
  mimeType: string,
  fileName: string,
): { supported: boolean; text: string } {
  const mime = (mimeType || "").toLowerCase();
  const name = (fileName || "").toLowerCase();
  let supported = true;
  let text = "";
  if (
    mime.includes("wordprocessingml") ||
    mime === "application/msword" ||
    name.endsWith(".docx") ||
    name.endsWith(".doc")
  ) {
    text = extractDocxText(bytes);
  } else if (
    mime.includes("spreadsheetml") ||
    mime === "application/vnd.ms-excel" ||
    name.endsWith(".xlsx") ||
    name.endsWith(".xls")
  ) {
    text = extractXlsxText(bytes);
  } else if (
    mime.includes("presentationml") ||
    mime === "application/vnd.ms-powerpoint" ||
    name.endsWith(".pptx") ||
    name.endsWith(".ppt")
  ) {
    text = extractPptxText(bytes);
  } else if (mime.includes("pdf") || name.endsWith(".pdf")) {
    text = extractPdfText(bytes);
  } else if (
    mime.startsWith("text/") ||
    /json|csv|xml|markdown|yaml|javascript|typescript|sql/.test(mime) ||
    /\.(txt|md|markdown|csv|tsv|json|xml|ya?ml|html?|log|sql|js|ts|tsx|jsx|css)$/.test(name)
  ) {
    text = extractPlainText(bytes, mime);
  } else {
    supported = false;
  }
  return { supported, text: cleanText(text).slice(0, MAX_EXTRACTED_CHARS) };
}

export function extractEmailBody(payload: unknown): string {
  type Part = {
    mimeType?: string;
    body?: { data?: string; size?: number };
    parts?: Part[];
    headers?: Array<{ name?: string; value?: string }>;
  };
  const decodeBase64Url = (value: string) =>
    Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  const collect = (part: unknown): { plain: string; html: string; other: string } => {
    const current = (part ?? {}) as Part;
    const mime = (current.mimeType ?? "").toLowerCase();
    const data = current.body?.data ? decodeBase64Url(current.body.data) : "";
    let plain = "";
    let html = "";
    let other = "";
    if (data) {
      if (mime === "text/plain") plain = data;
      else if (mime === "text/html") html = data;
      else if (mime.startsWith("text/")) other = data;
    }
    for (const child of current.parts ?? []) {
      const nested = collect(child);
      if (nested.plain) plain += `\n${nested.plain}`;
      if (nested.html) html += `\n${nested.html}`;
      if (nested.other) other += `\n${nested.other}`;
    }
    return { plain, html, other };
  };
  const all = collect(payload);
  const text = all.plain.trim() ? all.plain : all.html.trim() ? stripHtml(all.html) : all.other;
  return cleanText(text).slice(0, MAX_EXTRACTED_CHARS);
}
