/** Minimal dependency-free PDF 1.4 generator for page/workspace exports (FUN-097). */
import { deflateSync, inflateSync } from "node:zlib";

export type PdfTextStyle = "title" | "heading" | "subheading" | "body" | "caption" | "muted";

export interface PdfImageInput {
  key: string;
  mimeType: string;
  data: Buffer;
}

export type PdfBlock =
  | { type: "text"; text: string; style?: PdfTextStyle }
  | { type: "image"; image: PdfImageInput; caption?: string }
  | { type: "spacer"; height?: number }
  | { type: "pagebreak" };

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 50;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const TEXT_STYLES: Record<PdfTextStyle, { size: number; font: "F1" | "F2"; lineHeight: number }> = {
  title: { size: 20, font: "F2", lineHeight: 27 },
  heading: { size: 16, font: "F2", lineHeight: 22 },
  subheading: { size: 13, font: "F2", lineHeight: 18 },
  body: { size: 11, font: "F1", lineHeight: 15 },
  caption: { size: 9, font: "F1", lineHeight: 12 },
  muted: { size: 9, font: "F1", lineHeight: 12 },
};

function escapePdfText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[^\x20-\x7E\xC0-\xFF]/g, "?");
}

function wrapLine(line: string, maxChars: number): string[] {
  if (maxChars < 8) maxChars = 8;
  if (line.length <= maxChars) return [line];
  const words = line.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (`${current} ${word}`.trim().length > maxChars) {
      if (current) lines.push(current);
      current = word.slice(0, maxChars);
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

interface DecodedImage {
  width: number;
  height: number;
  colorSpace: "DeviceRGB" | "DeviceGray";
  filter: "FlateDecode" | "DCTDecode";
  data: Buffer;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buffer: Buffer): DecodedImage | null {
  if (buffer.length < 33 || buffer.subarray(0, 8).toString("latin1") !== "\x89PNG\r\n\x1a\n") return null;
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let sawHeader = false;
  const idat: Buffer[] = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("latin1");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > buffer.length) return null;
    const data = buffer.subarray(dataStart, dataEnd);
    if (type === "IHDR" && length >= 13) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8] ?? 0;
      colorType = data[9] ?? 0;
      interlace = data[12] ?? 0;
      sawHeader = true;
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }
  if (!sawHeader || width <= 0 || height <= 0) return null;
  if (width > 8000 || height > 8000 || width * height > 20_000_000) return null;
  if (bitDepth !== 8 || interlace !== 0) return null;
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (channels === 0 || idat.length === 0) return null;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) return null;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    const prevStart = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[rowStart + x] ?? 0;
      const left = x >= channels ? (pixels[outStart + x - channels] ?? 0) : 0;
      const up = y > 0 ? (pixels[prevStart + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= channels ? (pixels[prevStart + x - channels] ?? 0) : 0;
      let decoded = value;
      if (filter === 1) decoded = (value + left) & 0xff;
      else if (filter === 2) decoded = (value + up) & 0xff;
      else if (filter === 3) decoded = (value + Math.floor((left + up) / 2)) & 0xff;
      else if (filter === 4) decoded = (value + paeth(left, up, upLeft)) & 0xff;
      pixels[outStart + x] = decoded;
    }
  }
  const rgb = Buffer.alloc(width * height * 3);
  for (let index = 0; index < width * height; index += 1) {
    const source = index * channels;
    const target = index * 3;
    if (colorType === 0) {
      const gray = pixels[source] ?? 0;
      rgb[target] = gray;
      rgb[target + 1] = gray;
      rgb[target + 2] = gray;
    } else if (colorType === 2) {
      rgb[target] = pixels[source] ?? 0;
      rgb[target + 1] = pixels[source + 1] ?? 0;
      rgb[target + 2] = pixels[source + 2] ?? 0;
    } else if (colorType === 4) {
      const gray = pixels[source] ?? 0;
      const alpha = pixels[source + 1] ?? 255;
      const blended = Math.round((gray * alpha + 255 * (255 - alpha)) / 255);
      rgb[target] = blended;
      rgb[target + 1] = blended;
      rgb[target + 2] = blended;
    } else {
      const r = pixels[source] ?? 0;
      const g = pixels[source + 1] ?? 0;
      const b = pixels[source + 2] ?? 0;
      const alpha = pixels[source + 3] ?? 255;
      rgb[target] = Math.round((r * alpha + 255 * (255 - alpha)) / 255);
      rgb[target + 1] = Math.round((g * alpha + 255 * (255 - alpha)) / 255);
      rgb[target + 2] = Math.round((b * alpha + 255 * (255 - alpha)) / 255);
    }
  }
  return {
    width,
    height,
    colorSpace: "DeviceRGB",
    filter: "FlateDecode",
    data: deflateSync(rgb),
  };
}

function decodeJpeg(buffer: Buffer): DecodedImage | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    let marker = buffer[offset + 1] ?? 0;
    while (marker === 0xff && offset + 2 < buffer.length) {
      offset += 1;
      marker = buffer[offset + 1] ?? 0;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker >= 0xd0 && marker <= 0xd8) {
      offset += 2;
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > buffer.length) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && length >= 7) {
      const height = buffer.readUInt16BE(offset + 5);
      const width = buffer.readUInt16BE(offset + 7);
      const components = buffer[offset + 9] ?? 0;
      if (width <= 0 || height <= 0 || width > 8000 || height > 8000) return null;
      if (components !== 1 && components !== 3) return null;
      return {
        width,
        height,
        colorSpace: components === 1 ? "DeviceGray" : "DeviceRGB",
        filter: "DCTDecode",
        data: buffer,
      };
    }
    offset += 2 + length;
  }
  return null;
}

function decodeImage(input: PdfImageInput): DecodedImage | null {
  if (!input.data || input.data.length === 0 || input.data.length > MAX_IMAGE_BYTES) return null;
  const mime = input.mimeType.toLowerCase();
  if (mime === "image/png") return decodePng(input.data);
  if (mime === "image/jpeg" || mime === "image/jpg") return decodeJpeg(input.data);
  return null;
}

function buildPdf(title: string, blocks: PdfBlock[]): Buffer {
  const images: Array<{ id: number; decoded: DecodedImage }> = [];
  const imageKeyToName = new Map<string, string>();
  const pages: Array<{ commands: string[] }> = [];
  let currentPage: { commands: string[] } | null = null;
  let y = PAGE_HEIGHT - MARGIN;

  const startPage = () => {
    currentPage = { commands: [] };
    pages.push(currentPage);
    y = PAGE_HEIGHT - MARGIN;
  };
  const ensureSpace = (height: number) => {
    if (!currentPage || y - height < MARGIN) startPage();
  };
  const drawText = (text: string, style: PdfTextStyle) => {
    const spec = TEXT_STYLES[style];
    const lines = text
      .split(/\r?\n/)
      .flatMap((line) => wrapLine(line.replace(/\t/g, "  "), Math.floor(CONTENT_WIDTH / (spec.size * 0.52))));
    if (lines.length === 0) return;
    for (const line of lines) {
      ensureSpace(spec.lineHeight);
      const escaped = escapePdfText(line.slice(0, 220));
      currentPage!.commands.push(`BT /${spec.font} ${spec.size} Tf ${MARGIN} ${y - spec.size} Td (${escaped}) Tj ET`);
      y -= spec.lineHeight;
    }
  };
  const drawImage = (block: Extract<PdfBlock, { type: "image" }>) => {
    const cachedName = imageKeyToName.get(block.image.key);
    let name = cachedName;
    if (!name) {
      const decoded = decodeImage(block.image);
      if (decoded) {
        name = `Im${images.length + 1}`;
        imageKeyToName.set(block.image.key, name);
        images.push({ id: 0, decoded });
      } else {
        imageKeyToName.set(block.image.key, "");
      }
    }
    if (!name) {
      drawText(block.caption ? `[Image unavailable: ${block.caption}]` : "[Image unavailable]", "muted");
      return;
    }
    const image = images.find((item) => `Im${images.indexOf(item) + 1}` === name)?.decoded;
    if (!image) {
      drawText(block.caption ? `[Image unavailable: ${block.caption}]` : "[Image unavailable]", "muted");
      return;
    }
    const maxHeight = 380;
    const scale = Math.min(CONTENT_WIDTH / image.width, maxHeight / image.height, 4);
    const drawWidth = Math.max(1, image.width * scale);
    const drawHeight = Math.max(1, image.height * scale);
    const captionLines = block.caption
      ? wrapLine(block.caption.replace(/\s+/g, " ").trim(), Math.floor(CONTENT_WIDTH / (9 * 0.52)))
      : [];
    const captionHeight = captionLines.length > 0 ? captionLines.length * 13 + 4 : 0;
    ensureSpace(drawHeight + captionHeight + 8);
    currentPage!.commands.push(
      `q ${drawWidth.toFixed(2)} 0 0 ${drawHeight.toFixed(2)} ${MARGIN} ${(y - drawHeight).toFixed(2)} cm /${name} Do Q`,
    );
    y -= drawHeight + 6;
    for (const line of captionLines) {
      ensureSpace(13);
      const escaped = escapePdfText(line.slice(0, 200));
      currentPage!.commands.push(`BT /F1 9 Tf ${MARGIN} ${y - 9} Td (${escaped}) Tj ET`);
      y -= 13;
    }
    y -= 8;
  };

  startPage();
  drawText(title || "Untitled", "title");
  y -= 6;
  for (const block of blocks) {
    if (block.type === "text") {
      if (block.style === "heading" || block.style === "subheading" || block.style === "title") {
        ensureSpace(10);
        y -= 4;
      }
      drawText(block.text, block.style ?? "body");
    } else if (block.type === "image") {
      drawImage(block);
    } else if (block.type === "spacer") {
      const height = block.height ?? 8;
      if (y - height < MARGIN) startPage();
      else y -= height;
    } else if (block.type === "pagebreak") {
      startPage();
    }
  }
  if (pages.length === 0) startPage();

  const imageCount = images.length;
  const firstImageId = 5;
  images.forEach((image, index) => {
    image.id = firstImageId + index;
  });
  const firstPageId = firstImageId + imageCount;
  const pageObjectIds = pages.map((_, index) => firstPageId + index * 2);
  const xObjects = images.map((image, index) => `/Im${index + 1} ${image.id} 0 R`).join(" ");

  const objects: Buffer[] = [];
  const pushString = (value: string) => objects.push(Buffer.from(value, "latin1"));
  pushString("<< /Type /Catalog /Pages 2 0 R >>");
  pushString(`<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  pushString("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  pushString("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  for (const image of images) {
    const header = `<< /Type /XObject /Subtype /Image /Width ${image.decoded.width} /Height ${image.decoded.height} /ColorSpace /${image.decoded.colorSpace} /BitsPerComponent 8 /Filter /${image.decoded.filter} /Length ${image.decoded.data.length} >>\nstream\n`;
    objects.push(
      Buffer.concat([Buffer.from(header, "latin1"), image.decoded.data, Buffer.from("\nendstream", "latin1")]),
    );
  }
  pages.forEach((page, index) => {
    const contentId = pageObjectIds[index]! + 1;
    const resources = `<< /Font << /F1 3 0 R /F2 4 0 R >>${xObjects ? ` /XObject << ${xObjects} >>` : ""} >>`;
    pushString(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources ${resources} /Contents ${contentId} 0 R >>`,
    );
    const content = page.commands.join("\n");
    pushString(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
  });

  const chunks: Buffer[] = [];
  let length = 0;
  const append = (chunk: Buffer | string) => {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk, "latin1") : chunk;
    chunks.push(buffer);
    length += buffer.length;
  };
  append("%PDF-1.4\n");
  const offsets: number[] = [0];
  objects.forEach((body, index) => {
    offsets.push(length);
    append(`${index + 1} 0 obj\n`);
    append(body);
    append("\nendobj\n");
  });
  const xrefOffset = length;
  append(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (let index = 1; index <= objects.length; index += 1) {
    append(`${String(offsets[index]).padStart(10, "0")} 00000 n \n`);
  }
  append(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

export function generatePdf(input: { title: string; lines?: string[]; blocks?: PdfBlock[] }): Buffer {
  const blocks: PdfBlock[] =
    input.blocks ?? (input.lines ?? []).map((line) => ({ type: "text" as const, text: line, style: "body" as const }));
  return buildPdf(input.title, blocks);
}
