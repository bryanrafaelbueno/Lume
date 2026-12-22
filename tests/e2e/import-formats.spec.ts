import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(entries: Record<string, string | Buffer>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const [name, value] of Object.entries(entries)) {
    const data = typeof value === "string" ? Buffer.from(value, "utf8") : value;
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBytes, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, end]);
}

function pdfBuffer(text: string): Buffer {
  const content = `BT /F1 12 Tf 50 750 Td (${text}) Tj ET`;
  return Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n%%EOF\n`,
    "latin1",
  );
}

function docxBuffer(): Buffer {
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Quarterly Plan</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Goals</w:t></w:r></w:p>
<w:p><w:r><w:t>Ship the import and export feature.</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Metric</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Value</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
</w:body></w:document>`;
  return makeZip({
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
    "word/document.xml": documentXml,
  });
}

function epubBuffer(): Buffer {
  return makeZip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml":
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    "OEBPS/content.opf":
      '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Lume Handbook</dc:title></metadata><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>',
    "OEBPS/ch1.xhtml":
      '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter One</h1><p>Welcome to the handbook.</p></body></html>',
    "OEBPS/ch2.xhtml":
      '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter Two</h1><p>Second chapter content.</p></body></html>',
  });
}

const enexContent = `<?xml version="1.0" encoding="UTF-8"?>
<en-export>
<note><title>Meeting notes</title><content><![CDATA[<?xml version="1.0"?><en-note><h2>Agenda</h2><p>Discuss roadmap.</p><ul><li>Item A</li></ul></en-note>]]></content></note>
<note><title>Second &amp; note</title><content><en-note><div>Plain body text</div></en-note></content></note>
</en-export>`;

const trelloContent = JSON.stringify({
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
    { name: "Archive old plan", desc: "", idList: "l2", labels: [{ name: "Later" }], due: null, closed: true },
  ],
});

test.describe("Notion parity - file and third-party imports", () => {
  test("imports TXT, PDF, DOCX, EPUB, Evernote and Trello files and lists completed imports", async ({ page }) => {
    test.setTimeout(180_000);
    const user = await registerViaApi(page.request, uniqueEmail("import-formats"), "Import Formats User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Import Formats Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const upload = async (name: string, mimeType: string, buffer: Buffer) => {
      await page.getByLabel("File to import").setInputFiles({ name, mimeType, buffer });
      await expect(page.locator(".item-row").filter({ hasText: name }).first()).toBeVisible();
    };
    try {
      await page.goto("/app/settings?tab=importexport");
      await expect(page.getByRole("heading", { name: "Import content", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Import history", exact: true })).toBeVisible();
      await expect(page.getByText("No completed imports yet")).toBeVisible();

      await upload("notes.txt", "text/plain", Buffer.from("Hello from TXT import.\n\nSecond paragraph."));
      await upload("report.pdf", "application/pdf", pdfBuffer("Hello from PDF import"));
      await upload(
        "plan.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        docxBuffer(),
      );
      await upload("handbook.epub", "application/epub+zip", epubBuffer());
      await upload("notebook.enex", "application/xml", Buffer.from(enexContent, "utf8"));
      await upload("board.json", "application/json", Buffer.from(trelloContent, "utf8"));

      // Paste a plain text note through the format picker.
      await chooseSelectMenu(page, page, "Format", "Plain text (TXT)");
      await page.getByLabel("Title (optional)").fill("Pasted note");
      await page.getByLabel("Content", { exact: true }).fill("Body from a pasted note.");
      await page.getByRole("button", { name: "Import content", exact: true }).click();
      await expect(page.locator(".item-row").filter({ hasText: "Pasted note" }).first()).toBeVisible();
      await expect(page.getByText(/Imported: 1 page\(s\)/).first()).toBeVisible();

      // Import history lists every completed import with format badges.
      for (const [name, badge] of [
        ["notes.txt", "Plain text"],
        ["report.pdf", "PDF"],
        ["plan.docx", "Word"],
        ["handbook.epub", "EPUB"],
        ["notebook.enex", "Evernote"],
        ["board.json", "Trello"],
        ["Pasted note", "Plain text"],
      ] as const) {
        const row = page.locator(".item-row").filter({ hasText: name }).first();
        await expect(row).toBeVisible();
        await expect(row.getByText(badge, { exact: true })).toBeVisible();
      }

      // Imported content is readable through the API.
      const pagesResponse = await page.request.get(`/api/workspaces/${workspaceId}/pages`);
      expect(pagesResponse.ok(), await pagesResponse.text()).toBeTruthy();
      const pages = (
        (await pagesResponse.json()) as {
          pages: Array<{ id: string; title: string; layout?: { databaseId?: string } }>;
        }
      ).pages;
      const pageByTitle = (title: string) => pages.find((item) => item.title === title);
      const pageText = async (title: string) => {
        const pageItem = pageByTitle(title);
        expect(pageItem, `missing page ${title}`).toBeTruthy();
        const detail = await page.request.get(`/api/pages/${pageItem!.id}`);
        const body = (await detail.json()) as {
          blocks: Array<{ type: string; richText?: Array<{ text: string }> }>;
        };
        return body.blocks.map((block) => (block.richText ?? []).map((span) => span.text).join("")).join("\n");
      };
      expect(await pageText("report")).toContain("Hello from PDF import");
      expect(await pageText("plan")).toContain("Quarterly Plan");
      expect(await pageText("plan")).toContain("Ship the import and export feature.");
      expect(await pageText("Lume Handbook")).toContain("Chapter One");
      expect(await pageText("Lume Handbook")).toContain("Welcome to the handbook.");
      expect(await pageText("Meeting notes")).toContain("Discuss roadmap.");
      expect(await pageText("Second & note")).toContain("Plain body text");
      expect(await pageText("Pasted note")).toContain("Body from a pasted note.");

      const boardPage = pageByTitle("Launch Board");
      expect(boardPage?.layout?.databaseId).toBeTruthy();
      const databaseResponse = await page.request.get(`/api/databases/${boardPage!.layout!.databaseId}`);
      expect(databaseResponse.ok(), await databaseResponse.text()).toBeTruthy();
      const database = (await databaseResponse.json()) as {
        database: { database: { name: string }; dataSources: Array<{ properties: Array<{ name: string }> }> };
      };
      expect(database.database.database.name).toBe("Launch Board");
      expect(database.database.dataSources[0]?.properties.map((property) => property.name)).toEqual([
        "Name",
        "List",
        "Description",
        "Labels",
        "Due",
        "Closed",
      ]);

      const historyResponse = await page.request.get(`/api/workspaces/${workspaceId}/imports`);
      expect(historyResponse.ok(), await historyResponse.text()).toBeTruthy();
      const history = (await historyResponse.json()) as {
        imports: Array<{
          format: string;
          filename: string | null;
          title: string | null;
          pageCount: number;
          databaseCount: number;
          recordCount: number;
        }>;
      };
      expect(history.imports.map((item) => item.format)).toEqual([
        "txt",
        "trello",
        "enex",
        "epub",
        "docx",
        "pdf",
        "txt",
      ]);
      const trelloHistory = history.imports.find((item) => item.format === "trello");
      expect(trelloHistory).toMatchObject({
        filename: "board.json",
        databaseCount: 1,
        recordCount: 2,
      });
      const enexHistory = history.imports.find((item) => item.format === "enex");
      expect(enexHistory).toMatchObject({ filename: "notebook.enex", pageCount: 2 });
      const pastedHistory = history.imports.find((item) => item.title === "Pasted note");
      expect(pastedHistory).toMatchObject({ format: "txt", pageCount: 1 });
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
