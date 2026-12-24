import { deflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeBuffer = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function makePng(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      raw[row + 1 + x * 3] = 40;
      raw[row + 2 + x * 3] = 120;
      raw[row + 3 + x * 3] = 200;
    }
  }
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

test.describe("Notion parity - PDF export with subpages and assets", () => {
  test("exports page and workspace PDFs with nested subpages and embedded images from the UI", async ({ page }) => {
    test.setTimeout(150_000);
    const owner = await registerViaApi(page.request, uniqueEmail("pdf-export-e2e"), "PDF Export E2E");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `PDF Export E2E ${Date.now()}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      const parent = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "PDF Handbook", text: "Handbook intro text." },
        owner.csrfToken,
      );
      const parentId = parent.page.id;
      const child = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "PDF Child Page", text: "Child page content.", parentType: "page", parentId },
        owner.csrfToken,
      );
      const childId = child.page.id;
      await apiPost(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "PDF Grandchild", text: "Grandchild content.", parentType: "page", parentId: childId },
        owner.csrfToken,
      );
      await apiPost(
        page.request,
        `/api/pages/${parentId}/blocks`,
        { type: "heading_1", text: "PDF Section" },
        owner.csrfToken,
      );
      const upload = await page.request.post(`/api/workspaces/${workspaceId}/files`, {
        headers: { "x-csrf-token": owner.csrfToken },
        multipart: {
          file: { name: "diagram.png", mimeType: "image/png", buffer: makePng(48, 32) },
        },
      });
      expect(upload.ok(), await upload.text()).toBeTruthy();
      const fileId = ((await upload.json()) as { file: { id: string } }).file.id;
      await apiPost(
        page.request,
        `/api/pages/${parentId}/blocks`,
        {
          type: "image",
          content: { fileId, url: "https://example.com/diagram.png", caption: "PDF Diagram Caption" },
        },
        owner.csrfToken,
      );

      await page.goto(`/app/page/${parentId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("PDF Handbook");
      await page.getByRole("button", { name: "More actions", exact: true }).click();
      const pagePdfLink = page.getByRole("link", { name: ".pdf", exact: true });
      await expect(pagePdfLink).toBeVisible();
      const pageHref = await pagePdfLink.getAttribute("href");
      expect(pageHref).toBe(`/api/workspaces/${workspaceId}/export?pageId=${parentId}&format=pdf`);
      const pagePdfResponse = await page.request.get(pageHref!);
      expect(pagePdfResponse.status(), await pagePdfResponse.text().catch(() => "")).toBe(200);
      expect(pagePdfResponse.headers()["content-type"]).toContain("application/pdf");
      const pagePdf = Buffer.from(await pagePdfResponse.body());
      expect(pagePdf.subarray(0, 5).toString()).toBe("%PDF-");
      const pagePdfLatin = pagePdf.toString("latin1");
      expect(pagePdfLatin).toContain("/Subtype /Image");
      for (const text of [
        "PDF Handbook",
        "PDF Section",
        "PDF Diagram Caption",
        "PDF Child Page",
        "Child page content.",
        "PDF Grandchild",
        "Grandchild content.",
      ]) {
        expect(pagePdfLatin).toContain(text);
      }

      await page.goto("/app/settings?tab=importexport");
      const exportHeading = page.getByRole("heading", { name: "Export workspace", exact: true });
      await exportHeading.scrollIntoViewIfNeeded();
      await expect(page.getByText("PDF exports include subpages and embedded images.")).toBeVisible();
      const workspacePdfLink = page.getByRole("link", { name: "Export PDF", exact: true });
      await expect(workspacePdfLink).toHaveAttribute("href", `/api/workspaces/${workspaceId}/export?format=pdf`);
      const workspacePdfResponse = await page.request.get(`/api/workspaces/${workspaceId}/export?format=pdf`);
      expect(workspacePdfResponse.status(), await workspacePdfResponse.text().catch(() => "")).toBe(200);
      expect(workspacePdfResponse.headers()["content-type"]).toContain("application/pdf");
      const workspacePdf = Buffer.from(await workspacePdfResponse.body());
      expect(workspacePdf.subarray(0, 5).toString()).toBe("%PDF-");
      const workspaceLatin = workspacePdf.toString("latin1");
      expect(workspaceLatin).toContain("/Subtype /Image");
      for (const text of ["PDF Handbook", "PDF Child Page", "PDF Grandchild", "PDF Diagram Caption"]) {
        expect(workspaceLatin).toContain(text);
      }
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
    }
  });
});
