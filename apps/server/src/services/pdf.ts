/** Minimal dependency-free PDF 1.4 generator for page/database exports (FUN-097). */
function escapePdfText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[^\x20-\x7E\xC0-\xFF]/g, "?");
}

function wrapLine(line: string, maxChars = 90): string[] {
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

export function generatePdf(input: { title: string; lines: string[] }): Buffer {
  const wrapped = [`${input.title}`, "", ...input.lines.flatMap((line) => wrapLine(line.replace(/\t/g, "  ")))];
  const linesPerPage = 48;
  const pages: string[][] = [];
  for (let index = 0; index < wrapped.length; index += linesPerPage) {
    pages.push(wrapped.slice(index, index + linesPerPage));
  }
  if (pages.length === 0) pages.push([""]);
  const pageCount = pages.length;
  // Object layout: 1 Catalog, 2 Pages, 3 Font, then for each page: page object + content stream.
  const objects: string[] = [];
  const pageObjectIds: number[] = [];
  for (let index = 0; index < pageCount; index += 1) pageObjectIds.push(4 + index * 2);
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  pages.forEach((pageLines, index) => {
    const contentLines = pageLines
      .map((line, lineIndex) => {
        const escaped = escapePdfText(line.slice(0, 120));
        const size = index === 0 && lineIndex === 0 ? 20 : 11;
        const y = 800 - lineIndex * 15;
        return `BT /F1 ${size} Tf 50 ${y} Td (${escaped}) Tj ET`;
      })
      .join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
    );
    objects.push(`<< /Length ${Buffer.byteLength(contentLines, "latin1")} >>\nstream\n${contentLines}\nendstream`);
  });
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
