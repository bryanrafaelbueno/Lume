import { deflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import { createStoragePort } from "../src/lib/storage";
import { parsePdfBlocks } from "../src/services/importParsers";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "pdf-assets-secret", mailProvider: "none", aiProvider: "none" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function register(prefix: string, name: string) {
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
}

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
      raw[row + 1 + x * 3] = Math.floor((x / Math.max(1, width - 1)) * 255);
      raw[row + 2 + x * 3] = Math.floor((y / Math.max(1, height - 1)) * 255);
      raw[row + 3 + x * 3] = 120;
    }
  }
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pdfText(buffer: Buffer): string {
  return parsePdfBlocks(buffer)
    .map((block) => (block.richText ?? []).map((span) => span.text).join(""))
    .join("\n");
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe("PDF export with subpages and assets", () => {
  it("embeds PNG assets, includes nested subpages recursively and deduplicates reused images", async () => {
    const owner = await register("pdf-export-owner", "PDF Export Owner");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "PDF Export Workspace" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;

    const parent = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Handbook Parent", text: "Parent body text" },
    });
    expect(parent.statusCode, parent.body).toBe(201);
    const parentId = (parent.json() as { page: { id: string } }).page.id;
    const child = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Child Guide", text: "Child detail text", parentType: "page", parentId },
    });
    expect(child.statusCode, child.body).toBe(201);
    const childId = (child.json() as { page: { id: string } }).page.id;
    const grandchild = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Grandchild Notes", text: "Grandchild detail text", parentType: "page", parentId: childId },
    });
    expect(grandchild.statusCode, grandchild.body).toBe(201);

    const heading = await built.app.inject({
      method: "POST",
      url: `/api/pages/${parentId}/blocks`,
      headers: headers(owner),
      payload: { type: "heading_1", text: "Section One" },
    });
    expect(heading.statusCode, heading.body).toBe(201);

    const png = makePng(32, 24);
    const storage = createStoragePort(built.ctx.config, built.ctx.db);
    const fileId = `fil_pdf_${Date.now()}`;
    const storageKey = `${fileId}.png`;
    await storage.put(storageKey, png, "image/png");
    await built.ctx.db.query(
      `INSERT INTO files (id, workspace_id, uploader_id, name, mime_type, size_bytes, sha256, storage_key, status, scan_status)
       VALUES ($1, $2, $3, 'diagram.png', 'image/png', $4, 'test-sha', $5, 'uploaded', 'clean')`,
      [fileId, workspaceId, owner.userId, png.length, storageKey],
    );

    const parentImage = await built.app.inject({
      method: "POST",
      url: `/api/pages/${parentId}/blocks`,
      headers: headers(owner),
      payload: {
        type: "image",
        content: { fileId, url: "https://example.com/diagram.png", caption: "Architecture diagram" },
      },
    });
    expect(parentImage.statusCode, parentImage.body).toBe(201);
    const missingImage = await built.app.inject({
      method: "POST",
      url: `/api/pages/${parentId}/blocks`,
      headers: headers(owner),
      payload: {
        type: "image",
        content: { fileId: "fil_missing", url: "https://example.com/missing.png", caption: "Missing visual" },
      },
    });
    expect(missingImage.statusCode, missingImage.body).toBe(201);
    const childImage = await built.app.inject({
      method: "POST",
      url: `/api/pages/${childId}/blocks`,
      headers: headers(owner),
      payload: {
        type: "image",
        content: { fileId, url: "https://example.com/diagram.png", caption: "Shared diagram" },
      },
    });
    expect(childImage.statusCode, childImage.body).toBe(201);

    const pageExport = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/export?pageId=${parentId}&format=pdf`,
      headers: headers(owner),
    });
    expect(pageExport.statusCode, pageExport.body).toBe(200);
    expect(pageExport.headers["content-type"]).toContain("application/pdf");
    expect(pageExport.headers["content-disposition"]).toContain(".pdf");
    const pagePdf = pageExport.rawPayload;
    expect(pagePdf.subarray(0, 5).toString()).toBe("%PDF-");
    const pagePdfLatin = pagePdf.toString("latin1");
    expect(countOccurrences(pagePdfLatin, "/Subtype /Image")).toBe(1);
    expect(pagePdfLatin).toContain("/Filter /FlateDecode");
    const pageText = pdfText(pagePdf);
    for (const expected of [
      "Handbook Parent",
      "Parent body text",
      "Section One",
      "Architecture diagram",
      "Missing visual",
      "Child Guide",
      "Child detail text",
      "Shared diagram",
      "Grandchild Notes",
      "Grandchild detail text",
    ]) {
      expect(pageText, `expected PDF text to contain ${expected}`).toContain(expected);
    }

    const shallowExport = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/export?pageId=${parentId}&format=pdf&includeSubpages=false`,
      headers: headers(owner),
    });
    expect(shallowExport.statusCode, shallowExport.body).toBe(200);
    const shallowText = pdfText(shallowExport.rawPayload);
    expect(shallowText).toContain("Handbook Parent");
    expect(shallowText).toContain("Architecture diagram");
    expect(shallowText).not.toContain("Child Guide");
    expect(shallowText).not.toContain("Grandchild detail text");

    const workspaceExport = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/export?format=pdf`,
      headers: headers(owner),
    });
    expect(workspaceExport.statusCode, workspaceExport.body).toBe(200);
    expect(workspaceExport.headers["content-type"]).toContain("application/pdf");
    expect(workspaceExport.headers["content-disposition"]).toContain("pdf-export-workspace-export.pdf");
    const workspaceLatin = workspaceExport.rawPayload.toString("latin1");
    expect(countOccurrences(workspaceLatin, "/Subtype /Image")).toBe(1);
    const workspaceText = pdfText(workspaceExport.rawPayload);
    for (const expected of [
      "PDF Export Workspace",
      "Handbook Parent",
      "Parent body text",
      "Child Guide",
      "Child detail text",
      "Grandchild Notes",
      "Grandchild detail text",
      "Architecture diagram",
      "Shared diagram",
    ]) {
      expect(workspaceText, `expected workspace PDF to contain ${expected}`).toContain(expected);
    }
    const audit = await built.ctx.db.query<{ action: string }>(
      "SELECT action FROM audit_logs WHERE workspace_id = $1 AND action = 'export.completed'",
      [workspaceId],
    );
    expect(audit.rows.length).toBeGreaterThanOrEqual(1);
  });
});
