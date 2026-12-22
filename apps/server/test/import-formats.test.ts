import { deflateSync } from "node:zlib";
import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import { generatePdf } from "../src/services/pdf";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "import-formats-test-secret" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

async function createSession(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const reg = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`,
      name: "Import User",
      password: "StrongPassword123",
    },
  });
  expect(reg.statusCode, reg.body).toBe(201);
  const setCookie = reg.headers["set-cookie"];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
  const csrf = (reg.json() as { csrfToken: string }).csrfToken;
  const headers = { cookie, "x-csrf-token": csrf };
  const wsRes = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers,
    payload: { name: `${prefix} WS ${stamp}` },
  });
  expect(wsRes.statusCode, wsRes.body).toBe(201);
  const workspace = (wsRes.json() as { workspace: { id: string } }).workspace;
  return { workspaceId: workspace.id, headers, cookie };
}

function pageDetail(pageId: string, headers: Record<string, string>) {
  return built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers });
}

function minimalPdf(title: string, body: string, compressed: boolean): Buffer {
  const lines = [title, ...body.split("\n")];
  const content = lines
    .map((line, index) => `BT /F1 12 Tf 50 ${780 - index * 16} Td (${line.replace(/[()\\]/g, "\\$&")}) Tj ET`)
    .join("\n");
  const stream = compressed ? deflateSync(Buffer.from(content, "latin1")) : Buffer.from(content, "latin1");
  const dict = compressed ? `<< /Length ${stream.length} /Filter /FlateDecode >>` : `<< /Length ${stream.length} >>`;
  return Buffer.concat([
    Buffer.from(`%PDF-1.4\n1 0 obj\n${dict}\nstream\n`, "latin1"),
    stream,
    Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1"),
  ]);
}

function docxBuffer(): Buffer {
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Quarterly Plan</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Goals</w:t></w:r></w:p>
<w:p><w:r><w:t>Ship the </w:t></w:r><w:r><w:t>import &amp; export feature</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>First item</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Metric</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Value</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Users</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>42</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
</w:body></w:document>`;
  return Buffer.from(
    zipSync({
      "[Content_Types].xml": strToU8(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
      ),
      "word/document.xml": strToU8(documentXml),
    }),
  );
}

function epubBuffer(): Buffer {
  return Buffer.from(
    zipSync({
      mimetype: strToU8("application/epub+zip"),
      "META-INF/container.xml": strToU8(
        '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
      ),
      "OEBPS/content.opf": strToU8(
        '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Lume Handbook</dc:title></metadata><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>',
      ),
      "OEBPS/ch1.xhtml": strToU8(
        '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter One</h1><p>Welcome to the handbook.</p></body></html>',
      ),
      "OEBPS/ch2.xhtml": strToU8(
        '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter Two</h1><p>Second chapter content.</p></body></html>',
      ),
    }),
  );
}

describe("Import formats - PDF, TXT, DOCX, EPUB, Evernote, Trello and ZIP", () => {
  it("imports TXT, generated and compressed PDFs, DOCX and EPUB into pages with blocks", async () => {
    const { workspaceId, headers } = await createSession("Import Docs");
    const base = `/api/workspaces/${workspaceId}`;

    const txt = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: {
        format: "txt",
        filename: "meeting-notes.txt",
        content: "First paragraph from a text file.\n\nSecond paragraph with details.",
      },
    });
    expect(txt.statusCode, txt.body).toBe(201);
    const txtPageId = (txt.json() as { pageIds: string[] }).pageIds[0]!;
    const txtPage = await pageDetail(txtPageId, { cookie: headers.cookie });
    expect(txtPage.statusCode, txtPage.body).toBe(200);
    expect(txtPage.json() as { page: { title: string } }).toMatchObject({ page: { title: "meeting-notes" } });
    const txtBlocks = (txtPage.json() as { blocks: Array<{ type: string; richText: Array<{ text: string }> }> }).blocks;
    expect(txtBlocks.map((block) => block.type)).toEqual(["paragraph", "paragraph"]);
    expect(txtBlocks[0]?.richText[0]?.text).toBe("First paragraph from a text file.");

    // Lume-generated PDF export can be re-imported as text.
    const generatedPdf = generatePdf({
      title: "Roadmap PDF",
      lines: ["Launch the import pipeline", "Track owners and due dates"],
    });
    const pdf = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: { format: "pdf", filename: "roadmap.pdf", base64: generatedPdf.toString("base64") },
    });
    expect(pdf.statusCode, pdf.body).toBe(201);
    const pdfPageId = (pdf.json() as { pageIds: string[] }).pageIds[0]!;
    const pdfPage = (await pageDetail(pdfPageId, { cookie: headers.cookie })).json() as {
      blocks: Array<{ richText: Array<{ text: string }> }>;
    };
    const pdfText = pdfPage.blocks.map((block) => block.richText.map((span) => span.text).join("")).join("\n");
    expect(pdfText).toContain("Roadmap PDF");
    expect(pdfText).toContain("Launch the import pipeline");
    expect(pdfText).toContain("Track owners and due dates");

    // FlateDecode compressed PDF content streams are inflated before extraction.
    const compressed = minimalPdf("Compressed PDF", "Reads compressed streams correctly", true);
    const compressedPdf = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: { format: "pdf", filename: "compressed.pdf", base64: compressed.toString("base64") },
    });
    expect(compressedPdf.statusCode, compressedPdf.body).toBe(201);
    const compressedPageId = (compressedPdf.json() as { pageIds: string[] }).pageIds[0]!;
    const compressedPage = (await pageDetail(compressedPageId, { cookie: headers.cookie })).json() as {
      blocks: Array<{ richText: Array<{ text: string }> }>;
    };
    expect(compressedPage.blocks.map((block) => block.richText.map((span) => span.text).join("")).join("\n")).toContain(
      "Reads compressed streams correctly",
    );

    const docx = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: { format: "docx", filename: "quarterly-plan.docx", base64: docxBuffer().toString("base64") },
    });
    expect(docx.statusCode, docx.body).toBe(201);
    const docxPageId = (docx.json() as { pageIds: string[] }).pageIds[0]!;
    const docxPage = (await pageDetail(docxPageId, { cookie: headers.cookie })).json() as {
      page: { title: string };
      blocks: Array<{ type: string; richText: Array<{ text: string }>; content: Record<string, unknown> }>;
    };
    expect(docxPage.page.title).toBe("quarterly-plan");
    expect(docxPage.blocks.map((block) => block.type)).toEqual([
      "heading_1",
      "heading_1",
      "paragraph",
      "bulleted_list_item",
      "table",
    ]);
    expect(docxPage.blocks[0]?.richText[0]?.text).toBe("Quarterly Plan");
    expect(docxPage.blocks[2]?.richText[0]?.text).toBe("Ship the import & export feature");
    expect(docxPage.blocks[4]?.content.rows).toEqual([
      ["Metric", "Value"],
      ["Users", "42"],
    ]);

    const epub = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: { format: "epub", filename: "handbook.epub", base64: epubBuffer().toString("base64") },
    });
    expect(epub.statusCode, epub.body).toBe(201);
    const epubPageId = (epub.json() as { pageIds: string[] }).pageIds[0]!;
    const epubPage = (await pageDetail(epubPageId, { cookie: headers.cookie })).json() as {
      page: { title: string };
      blocks: Array<{ type: string; richText: Array<{ text: string }> }>;
    };
    expect(epubPage.page.title).toBe("Lume Handbook");
    const epubTexts = epubPage.blocks.map((block) => block.richText.map((span) => span.text).join(""));
    expect(epubTexts).toContain("Chapter One");
    expect(epubTexts).toContain("Welcome to the handbook.");
    expect(epubTexts).toContain("Chapter Two");
    expect(epubTexts).toContain("Second chapter content.");
    expect(epubTexts.indexOf("Chapter One")).toBeLessThan(epubTexts.indexOf("Chapter Two"));

    // Invalid binary files are rejected with validation errors.
    const invalidPdf = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: { format: "pdf", base64: Buffer.from("not a pdf").toString("base64") },
    });
    expect(invalidPdf.statusCode).toBe(400);
    const invalidDocx = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: { format: "docx", base64: Buffer.from("not a zip").toString("base64") },
    });
    expect(invalidDocx.statusCode).toBe(400);
  });

  it("imports Evernote notes, Trello boards and mixed ZIP archives and lists completed imports", async () => {
    const { workspaceId, headers, cookie } = await createSession("Import Apps");
    const base = `/api/workspaces/${workspaceId}`;

    const enex = `<?xml version="1.0" encoding="UTF-8"?>
<en-export>
<note><title>Meeting notes</title><content><![CDATA[<?xml version="1.0"?><en-note><h2>Agenda</h2><p>Discuss roadmap.</p><ul><li>Item A</li></ul></en-note>]]></content></note>
<note><title>Second &amp; note</title><content><en-note><div>Plain body text</div></en-note></content></note>
</en-export>`;
    const enexRes = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: { format: "enex", filename: "notebook.enex", content: enex },
    });
    expect(enexRes.statusCode, enexRes.body).toBe(201);
    const enexPageIds = (enexRes.json() as { pageIds: string[] }).pageIds;
    expect(enexPageIds).toHaveLength(2);
    const firstNote = (await pageDetail(enexPageIds[0]!, { cookie })).json() as {
      page: { title: string };
      blocks: Array<{ type: string; richText: Array<{ text: string }> }>;
    };
    expect(firstNote.page.title).toBe("Meeting notes");
    expect(firstNote.blocks.map((block) => block.type)).toEqual(["heading_2", "paragraph", "bulleted_list_item"]);
    expect(firstNote.blocks[1]?.richText[0]?.text).toBe("Discuss roadmap.");
    const secondNote = (await pageDetail(enexPageIds[1]!, { cookie })).json() as {
      page: { title: string };
      blocks: Array<{ richText: Array<{ text: string }> }>;
    };
    expect(secondNote.page.title).toBe("Second & note");
    expect(secondNote.blocks[0]?.richText[0]?.text).toBe("Plain body text");

    const trello = {
      name: "Launch Board",
      lists: [
        { id: "l1", name: "Todo" },
        { id: "l2", name: "Done" },
      ],
      labels: [{ id: "lb1", name: "Urgent", color: "red" }],
      cards: [
        {
          name: "Ship docs",
          desc: "Write import guide",
          idList: "l1",
          idLabels: ["lb1"],
          due: "2026-12-31T12:00:00.000Z",
          closed: false,
        },
        {
          name: "Archive old plan",
          desc: "",
          idList: "l2",
          labels: [{ name: "Later" }],
          due: null,
          closed: true,
        },
      ],
    };
    const trelloRes = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: { format: "trello", filename: "board.json", content: JSON.stringify(trello) },
    });
    expect(trelloRes.statusCode, trelloRes.body).toBe(201);
    const trelloBody = trelloRes.json() as {
      databaseId: string;
      databaseIds: string[];
      recordsImported: number;
    };
    expect(trelloBody.recordsImported).toBe(2);
    expect(trelloBody.databaseIds).toHaveLength(1);
    const databaseId = trelloBody.databaseId;
    expect(databaseId).toBeTruthy();
    const database = await built.app.inject({
      method: "GET",
      url: `/api/databases/${databaseId}`,
      headers: { cookie },
    });
    expect(database.statusCode, database.body).toBe(200);
    const response = database.json() as {
      database: {
        database: { name: string };
        dataSources: Array<{
          id: string;
          properties: Array<{ name: string; type: string; config: Record<string, unknown> }>;
        }>;
      };
    };
    expect(response.database.database.name).toBe("Launch Board");
    const dataSource = response.database.dataSources[0]!;
    expect(dataSource.properties.map((property) => `${property.name}:${property.type}`)).toEqual([
      "Name:title",
      "List:select",
      "Description:rich_text",
      "Labels:multi_select",
      "Due:date",
      "Closed:checkbox",
    ]);
    expect(dataSource.properties.find((property) => property.name === "List")?.config.options).toEqual([
      "Todo",
      "Done",
    ]);
    const records = await built.ctx.db.query<{ properties: Record<string, unknown> }>(
      "SELECT properties FROM records WHERE workspace_id = $1 AND data_source_id = $2 AND is_template = false ORDER BY created_at",
      [workspaceId, dataSource.id],
    );
    expect(records.rows).toHaveLength(2);
    expect(records.rows[0]?.properties).toMatchObject({
      Name: "Ship docs",
      List: "Todo",
      Description: "Write import guide",
      Labels: ["Urgent"],
      Due: "2026-12-31",
      Closed: false,
    });
    expect(records.rows[1]?.properties).toMatchObject({
      Name: "Archive old plan",
      List: "Done",
      Labels: ["Later"],
      Closed: true,
    });

    const zip = Buffer.from(
      zipSync({
        "notes/hello.txt": strToU8("Hello from a ZIP text file."),
        "guide.md": strToU8("# Zip Guide\n\nBody from markdown."),
      }),
    );
    const zipRes = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: { format: "zip", filename: "archive.zip", base64: zip.toString("base64") },
    });
    expect(zipRes.statusCode, zipRes.body).toBe(201);
    expect((zipRes.json() as { pageIds: string[] }).pageIds).toHaveLength(2);

    const history = await built.app.inject({ method: "GET", url: `${base}/imports`, headers: { cookie } });
    expect(history.statusCode, history.body).toBe(200);
    const imports = (
      history.json() as {
        imports: Array<{ format: string; filename: string | null; pageCount: number; recordCount: number }>;
      }
    ).imports;
    expect(imports.map((item) => item.format)).toEqual(["zip", "trello", "enex"]);
    expect(imports[1]).toMatchObject({ format: "trello", filename: "board.json", recordCount: 2 });
    expect(imports[2]).toMatchObject({ format: "enex", filename: "notebook.enex", pageCount: 2 });

    // Validation errors for malformed third-party exports.
    const invalidEnex = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: { format: "enex", content: "<en-export></en-export>" },
    });
    expect(invalidEnex.statusCode).toBe(400);
    const invalidTrello = await built.app.inject({
      method: "POST",
      url: `${base}/import`,
      headers,
      payload: { format: "trello", content: "{}" },
    });
    expect(invalidTrello.statusCode).toBe(400);

    // Import history is scoped per workspace.
    const other = await createSession("Import Other");
    const otherHistory = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${other.workspaceId}/imports`,
      headers: { cookie: other.cookie },
    });
    expect((otherHistory.json() as { imports: unknown[] }).imports).toEqual([]);
  });
});
