import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { extractEmailBody, extractTextFromBytes } from "../src/services/connectorContent";

describe("connector content extraction", () => {
  it("extracts text from DOCX, PDF, XLSX, PPTX and plain/HTML files", () => {
    const docx = zipSync({
      "word/document.xml": strToU8(
        '<w:document><w:body><w:p><w:r><w:t>Termo de uso de imagem</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Segunda </w:t></w:r><w:r><w:t>linha</w:t></w:r></w:p></w:body></w:document>',
      ),
    });
    expect(
      extractTextFromBytes(
        docx,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "termo.docx",
      ),
    ).toEqual({ supported: true, text: "Termo de uso de imagem\nSegunda linha" });

    const stream = "BT /F1 12 Tf 72 720 Td (Resumo do PDF) Tj ET";
    const pdf = `%PDF-1.4\n1 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n%%EOF`;
    expect(extractTextFromBytes(new TextEncoder().encode(pdf), "application/pdf", "resumo.pdf")).toMatchObject({
      supported: true,
      text: expect.stringContaining("Resumo do PDF"),
    });

    const xlsx = zipSync({
      "xl/sharedStrings.xml": strToU8("<sst><si><t>Matéria</t></si><si><t>Nota</t></si></sst>"),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row><row><c><v>8</v></c></row></sheetData></worksheet>',
      ),
    });
    expect(
      extractTextFromBytes(xlsx, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "notas.xlsx")
        .text,
    ).toBe("Matéria\tNota\n8");

    const pptx = zipSync({
      "ppt/slides/slide1.xml": strToU8("<p:sld><a:t>Slide de abertura</a:t><a:t>Meta 2026</a:t></p:sld>"),
    });
    expect(
      extractTextFromBytes(
        pptx,
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "deck.pptx",
      ).text,
    ).toBe("Slide de abertura Meta 2026");

    expect(
      extractTextFromBytes(strToU8("<h1>Olá</h1><script>x</script><p>Mundo &amp; cia</p>"), "text/html", "a.html"),
    ).toEqual({
      supported: true,
      text: "Olá\nMundo & cia",
    });
    expect(extractTextFromBytes(new Uint8Array([1, 2, 3]), "image/png", "photo.png")).toEqual({
      supported: false,
      text: "",
    });
  });

  it("extracts plain or HTML bodies from Gmail message payloads", () => {
    const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
    const payload = {
      mimeType: "multipart/alternative",
      parts: [
        { mimeType: "text/plain", body: { data: base64("Corpo em texto puro") } },
        { mimeType: "text/html", body: { data: base64("<p>Corpo HTML</p>") } },
      ],
    };
    expect(extractEmailBody(payload)).toBe("Corpo em texto puro");
    const htmlOnly = {
      mimeType: "text/html",
      body: { data: base64("<div>Olá <strong>equipe</strong></div>") },
    };
    expect(extractEmailBody(htmlOnly)).toBe("Olá equipe");
  });
});
