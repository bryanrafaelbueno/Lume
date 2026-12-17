import { createHash, timingSafeEqual } from "node:crypto";
import { getPlanLimits, UPLOAD_LIMITS } from "@lume/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth, requireUserId } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { createStoragePort, scanFileContent, signFileAccess } from "../lib/storage";
import { sanitizeSvg } from "./icons";

export function registerFileRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;
  const storage = createStoragePort(config, db);

  function baseUrl(request: { protocol: string; headers: Record<string, unknown> }): string {
    const forwardedProto = request.headers["x-forwarded-proto"];
    const forwardedHost = request.headers["x-forwarded-host"];
    const protocol =
      typeof forwardedProto === "string" && forwardedProto.trim()
        ? forwardedProto.split(",")[0]!.trim()
        : request.protocol;
    const host =
      typeof forwardedHost === "string" && forwardedHost.trim()
        ? forwardedHost.split(",")[0]!.trim()
        : typeof request.headers.host === "string"
          ? request.headers.host
          : `localhost:${config.port}`;
    return `${protocol}://${host}`;
  }

  function fileJson(
    row: {
      id: string;
      workspace_id: string;
      name: string;
      mime_type: string;
      size_bytes: string | number;
      sha256: string;
      status: string;
      scan_status: string;
      created_at: string;
      uploader_id: string | null;
    },
    request: { protocol: string; headers: Record<string, unknown> },
  ) {
    const expiresAt = Date.now() + UPLOAD_LIMITS.signedUrlTtlMs;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes),
      sha256: row.sha256,
      status: row.status,
      scanStatus: row.scan_status,
      createdBy: row.uploader_id,
      createdAt: row.created_at,
      downloadUrl: row.status === "uploaded" ? storage.signedUrl(row.id, expiresAt, baseUrl(request)) : null,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  app.post("/api/workspaces/:wid/files", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!request.isMultipart()) throw errors.validation("Upload requires multipart/form-data");
    const part = await request.file({ limits: { fileSize: UPLOAD_LIMITS.directMaxBytes } }).catch(() => null);
    if (!part) throw errors.validation("Missing file");
    const data = await part.toBuffer();
    const limits = getPlanLimits(workspace.plan);
    const maxBytes = Math.min(limits.maxUploadBytes, UPLOAD_LIMITS.directMaxBytes);
    if (data.length > maxBytes)
      throw errors.payloadTooLarge(`File exceeds the plan limit of ${Math.floor(maxBytes / (1024 * 1024))} MiB`);
    if (data.length === 0) throw errors.validation("Empty file");
    const fileId = newId("fil");
    const originalName = part.filename.replace(/[\\/]/g, "_").slice(0, 200) || "file";
    const sha256 = createHash("sha256").update(data).digest("hex");
    const scan = scanFileContent(data, originalName);
    // Deduplicate blob by sha256; metadata rows stay per workspace.
    const existing = await db.query<{ storage_key: string }>(
      "SELECT storage_key FROM files WHERE workspace_id = $1 AND sha256 = $2 AND status = 'uploaded' LIMIT 1",
      [wid, sha256],
    );
    const storageKey = existing.rows[0]?.storage_key ?? sha256;
    if (!existing.rows[0]) await storage.put(storageKey, data, part.mimetype);
    const status = scan.clean ? "uploaded" : "quarantined";
    const inserted = await db.query<{
      id: string;
      workspace_id: string;
      name: string;
      mime_type: string;
      size_bytes: string;
      sha256: string;
      status: string;
      scan_status: string;
      created_at: string;
      uploader_id: string | null;
    }>(
      `INSERT INTO files (id, workspace_id, uploader_id, name, mime_type, size_bytes, sha256, storage_key, status, scan_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [
        fileId,
        wid,
        auth.userId,
        originalName,
        part.mimetype || "application/octet-stream",
        data.length,
        sha256,
        storageKey,
        status,
        scan.clean ? "clean" : "infected",
      ],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "file.uploaded",
      resourceType: "file",
      resourceId: fileId,
      metadata: {
        name: originalName,
        sizeBytes: data.length,
        scan: scan.clean ? "clean" : "quarantined",
      },
    });
    if (!scan.clean) {
      reply.code(422);
      return {
        error: "file_quarantined",
        detail: scan.reason,
        file: fileJson(inserted.rows[0]!, request),
      };
    }
    reply.code(201);
    return { file: fileJson(inserted.rows[0]!, request) };
  });

  // Multipart planning/upload for larger files (FUN-028, FUN-117).
  app.post("/api/workspaces/:wid/uploads", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace } = await requireWorkspaceMember(db, wid, auth.userId);
    const input = z
      .object({
        name: z.string().trim().min(1).max(200),
        mimeType: z.string().max(120).default("application/octet-stream"),
        sizeBytes: z.number().int().min(1),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .parse(request.body);
    const limits = getPlanLimits(workspace.plan);
    if (input.sizeBytes > limits.maxUploadBytes) throw errors.payloadTooLarge("File exceeds the plan limit");
    const fileId = newId("fil");
    const status = input.sizeBytes > UPLOAD_LIMITS.directMaxBytes ? "pending" : "uploaded";
    const cleanName = input.name.replace(/[\\/]/g, "_");
    await db.query(
      `INSERT INTO files (id, workspace_id, uploader_id, name, mime_type, size_bytes, sha256, storage_key, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [fileId, wid, auth.userId, cleanName, input.mimeType, input.sizeBytes, input.sha256, input.sha256, status],
    );
    if (input.sizeBytes <= UPLOAD_LIMITS.directMaxBytes) {
      const signed = `upload:${fileId}`;
      const expiresAt = Date.now() + 3_600_000;
      reply.code(201);
      return {
        fileId,
        mode: "direct",
        uploadUrl: `${baseUrl(request)}/api/files/${fileId}/upload?expires=${expiresAt}&signature=${signFileAccess(config.signingSecret, signed, expiresAt)}`,
      };
    }
    const sessionId = newId("upl");
    const partSize = UPLOAD_LIMITS.multipartPartSizeBytes;
    const totalParts = Math.ceil(input.sizeBytes / partSize);
    await db.query(
      "INSERT INTO upload_sessions (id, workspace_id, file_id, part_size, total_parts, status, expires_at) VALUES ($1, $2, $3, $4, $5, 'pending', now() + interval '1 hour')",
      [sessionId, wid, fileId, partSize, totalParts],
    );
    reply.code(201);
    return {
      fileId,
      mode: "multipart",
      uploadSessionId: sessionId,
      partSize,
      totalParts,
      expiresAt: new Date(Date.now() + UPLOAD_LIMITS.multipartSessionTtlMs).toISOString(),
    };
  });

  app.put("/api/files/:fileId/upload", { bodyLimit: UPLOAD_LIMITS.directMaxBytes + 1024 }, async (request, reply) => {
    const { fileId } = z.object({ fileId: z.string() }).parse(request.params);
    const query = z.object({ expires: z.coerce.number(), signature: z.string() }).parse(request.query);
    const expected = signFileAccess(config.signingSecret, `upload:${fileId}`, query.expires);
    if (!signatureMatches(expected, query.signature) || query.expires < Date.now())
      throw errors.forbidden("Invalid or expired upload URL");
    const fileRow = await db.query<{
      workspace_id: string;
      status: string;
      mime_type: string;
      size_bytes: string;
      sha256: string;
      name: string;
    }>("SELECT workspace_id, status, mime_type, size_bytes, sha256, name FROM files WHERE id = $1", [fileId]);
    const file = fileRow.rows[0];
    if (!file) throw errors.notFound("File not found");
    const body = Buffer.isBuffer(request.body)
      ? request.body
      : typeof request.body === "string"
        ? Buffer.from(request.body, "utf8")
        : null;
    if (!body) throw errors.validation("Binary body is required");
    if (body.length === 0) throw errors.validation("Empty file");
    const plannedSize = Number(file.size_bytes);
    if (plannedSize > 0 && body.length !== plannedSize)
      throw errors.validation("Upload size differs from the planned size");
    if (body.length > UPLOAD_LIMITS.directMaxBytes)
      throw errors.payloadTooLarge("Direct upload exceeds 20 MiB; use multipart upload");
    const sha256 = createHash("sha256").update(body).digest("hex");
    if (plannedSize > 0 && file.sha256 && file.sha256 !== "0".repeat(64) && file.sha256 !== sha256)
      throw errors.validation("Divergent SHA-256 checksum");
    const scan = scanFileContent(body, file.name);
    await storage.put(sha256, body, file.mime_type);
    await db.query(
      "UPDATE files SET status = $2, storage_key = $3, size_bytes = $4, sha256 = $5, scan_status = $6 WHERE id = $1",
      [fileId, scan.clean ? "uploaded" : "quarantined", sha256, body.length, sha256, scan.clean ? "clean" : "infected"],
    );
    reply.code(204).send();
  });

  app.put(
    "/api/uploads/:sessionId/parts/:partNumber",
    { bodyLimit: UPLOAD_LIMITS.multipartPartSizeBytes + 1024 },
    async (request, reply) => {
      const { sessionId, partNumber } = z
        .object({ sessionId: z.string(), partNumber: z.coerce.number().int().min(1) })
        .parse(request.params);
      const auth = requireUserId(request);
      const session = await db.query<{
        id: string;
        workspace_id: string;
        file_id: string;
        part_size: number;
        total_parts: number;
        status: string;
        expires_at: string;
      }>("SELECT * FROM upload_sessions WHERE id = $1", [sessionId]);
      const row = session.rows[0];
      if (!row) throw errors.notFound("Upload session not found");
      await requireWorkspaceMember(db, row.workspace_id, auth);
      if (row.status !== "pending" || new Date(row.expires_at).getTime() < Date.now())
        throw errors.validation("Upload session expired or completed");
      if (partNumber > row.total_parts) throw errors.validation("Part out of range");
      const body = request.body;
      if (!Buffer.isBuffer(body)) throw errors.validation("Part must be binary");
      if (body.length > row.part_size) throw errors.validation("Part exceeds the defined size");
      const file = await db.query<{ mime_type: string; sha256: string }>(
        "SELECT mime_type, sha256 FROM files WHERE id = $1",
        [row.file_id],
      );
      await storage.put(
        `${row.file_id}.part${partNumber}`,
        body,
        file.rows[0]?.mime_type ?? "application/octet-stream",
      );
      reply.code(204).send();
    },
  );

  app.post("/api/uploads/:sessionId/complete", async (request, reply) => {
    const { sessionId } = z.object({ sessionId: z.string() }).parse(request.params);
    const auth = requireUserId(request);
    const session = await db.query<{
      id: string;
      workspace_id: string;
      file_id: string;
      part_size: number;
      total_parts: number;
      status: string;
      expires_at: string;
    }>("SELECT * FROM upload_sessions WHERE id = $1", [sessionId]);
    const row = session.rows[0];
    if (!row) throw errors.notFound("Upload session not found");
    await requireWorkspaceMember(db, row.workspace_id, auth);
    if (row.status !== "pending" || new Date(row.expires_at).getTime() < Date.now())
      throw errors.validation("Upload session expired or completed");
    const fileRow = await db.query<{
      name: string;
      mime_type: string;
      size_bytes: string;
      sha256: string;
    }>("SELECT name, mime_type, size_bytes, sha256 FROM files WHERE id = $1", [row.file_id]);
    const file = fileRow.rows[0];
    if (!file) throw errors.notFound("File not found");
    const chunks: Buffer[] = [];
    for (let part = 1; part <= row.total_parts; part += 1) {
      try {
        chunks.push(await storage.get(`${row.file_id}.part${part}`));
      } catch {
        throw errors.validation(`Missing part ${part}`);
      }
    }
    const assembled = Buffer.concat(chunks);
    if (assembled.length !== Number(file.size_bytes))
      throw errors.validation("Final size differs from the planned size");
    const sha256 = createHash("sha256").update(assembled).digest("hex");
    if (sha256 !== file.sha256) throw errors.validation("Divergent SHA-256 checksum");
    const scan = scanFileContent(assembled, file.name);
    await storage.put(sha256, assembled, file.mime_type);
    for (let part = 1; part <= row.total_parts; part += 1) await storage.delete(`${row.file_id}.part${part}`);
    await db.query("UPDATE files SET status = $2, storage_key = $3, scan_status = $4 WHERE id = $1", [
      row.file_id,
      scan.clean ? "uploaded" : "quarantined",
      sha256,
      scan.clean ? "clean" : "infected",
    ]);
    await db.query("UPDATE upload_sessions SET status = 'completed' WHERE id = $1", [sessionId]);
    reply.code(200);
    return { ok: true, file: { id: row.file_id, status: scan.clean ? "uploaded" : "quarantined" } };
  });

  app.get("/api/files/:fileId", async (request) => {
    const { fileId } = z.object({ fileId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const row = await db.query<{
      id: string;
      workspace_id: string;
      name: string;
      mime_type: string;
      size_bytes: string;
      sha256: string;
      status: string;
      scan_status: string;
      created_at: string;
      uploader_id: string | null;
    }>("SELECT * FROM files WHERE id = $1 AND deleted_at IS NULL", [fileId]);
    const file = row.rows[0];
    if (!file) throw errors.notFound("File not found");
    const membership = await requireWorkspaceMember(db, file.workspace_id, auth.userId).catch(() => null);
    if (!membership) throw errors.notFound("File not found");
    if (file.status === "quarantined") throw errors.forbidden("File is quarantined");
    return { file: fileJson(file, request) };
  });

  // Public custom icon endpoint: serves only uploaded image files by unguessable ID.
  app.get("/api/icons/file/:fileId", async (request, reply) => {
    const { fileId } = z.object({ fileId: z.string() }).parse(request.params);
    const row = await db.query<{
      name: string;
      mime_type: string;
      storage_key: string;
      status: string;
      deleted_at: string | null;
    }>("SELECT name, mime_type, storage_key, status, deleted_at FROM files WHERE id = $1", [fileId]);
    const file = row.rows[0];
    if (!file || file.deleted_at || file.status !== "uploaded") throw errors.notFound("Icon not found");
    const mime = file.mime_type.toLowerCase();
    const allowed = new Set(["image/svg+xml", "image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"]);
    if (!allowed.has(mime)) throw errors.notFound("Icon not found");
    let data = await storage.get(file.storage_key);
    if (mime === "image/svg+xml") data = Buffer.from(sanitizeSvg(data.toString("utf8")), "utf8");
    reply.header("content-type", mime === "image/jpg" ? "image/jpeg" : mime);
    reply.header("content-disposition", "inline");
    reply.header("cache-control", "public, max-age=86400, immutable");
    reply.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    reply.header("x-content-type-options", "nosniff");
    return reply.send(data);
  });

  // Public uploaded cover endpoint: stable URL backed by an unguessable file ID.
  app.get("/api/covers/file/:fileId", async (request, reply) => {
    const { fileId } = z.object({ fileId: z.string() }).parse(request.params);
    const row = await db.query<{
      name: string;
      mime_type: string;
      storage_key: string;
      status: string;
      deleted_at: string | null;
    }>("SELECT name, mime_type, storage_key, status, deleted_at FROM files WHERE id = $1", [fileId]);
    const file = row.rows[0];
    if (!file || file.deleted_at || file.status !== "uploaded") throw errors.notFound("Cover not found");
    const mime = file.mime_type.toLowerCase();
    const allowed = new Set([
      "image/svg+xml",
      "image/png",
      "image/jpeg",
      "image/jpg",
      "image/webp",
      "image/gif",
      "image/avif",
    ]);
    if (!allowed.has(mime)) throw errors.notFound("Cover not found");
    let data = await storage.get(file.storage_key);
    if (mime === "image/svg+xml") data = Buffer.from(sanitizeSvg(data.toString("utf8")), "utf8");
    reply.header("content-type", mime === "image/jpg" ? "image/jpeg" : mime);
    reply.header("content-disposition", "inline");
    reply.header("cache-control", "public, max-age=86400, immutable");
    reply.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    reply.header("x-content-type-options", "nosniff");
    return reply.send(data);
  });

  app.get("/api/files/:fileId/content", async (request, reply) => {
    const { fileId } = z.object({ fileId: z.string() }).parse(request.params);
    const query = z.object({ expires: z.coerce.number(), signature: z.string() }).parse(request.query);
    const expected = signFileAccess(config.signingSecret, fileId, query.expires);
    if (!signatureMatches(expected, query.signature)) throw errors.forbidden("Invalid download signature");
    if (query.expires < Date.now()) throw errors.forbidden("Expired download URL");
    const row = await db.query<{
      name: string;
      mime_type: string;
      storage_key: string;
      status: string;
      deleted_at: string | null;
    }>("SELECT name, mime_type, storage_key, status, deleted_at FROM files WHERE id = $1", [fileId]);
    const file = row.rows[0];
    if (!file || file.deleted_at) throw errors.notFound("File not found");
    if (file.status === "quarantined") throw errors.forbidden("File is quarantined");
    if (file.status !== "uploaded") throw errors.notFound("File not uploaded yet");
    const data = await storage.get(file.storage_key);
    const inlineSafe = /^(image\/(png|jpeg|gif|webp)|audio\/|video\/|application\/pdf$|text\/plain$)/.test(
      file.mime_type,
    );
    reply.header("content-type", inlineSafe ? file.mime_type : "application/octet-stream");
    reply.header(
      "content-disposition",
      `${inlineSafe ? "inline" : "attachment"}; filename="${file.name.replace(/["\\\r\n]/g, "_")}"`,
    );
    reply.header("x-content-type-options", "nosniff");
    reply.header("cache-control", "private, max-age=60");
    reply.send(data);
  });

  app.delete("/api/files/:fileId", async (request) => {
    const { fileId } = z.object({ fileId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const row = await db.query<{ workspace_id: string; uploader_id: string | null }>(
      "SELECT workspace_id, uploader_id FROM files WHERE id = $1 AND deleted_at IS NULL",
      [fileId],
    );
    if (!row.rows[0]) throw errors.notFound("File not found");
    const { membership } = await requireWorkspaceMember(db, row.rows[0].workspace_id, auth.userId);
    if (row.rows[0].uploader_id !== auth.userId && !["owner", "admin"].includes(membership.role))
      throw errors.forbidden();
    await db.query("UPDATE files SET deleted_at = now(), status = 'deleted' WHERE id = $1", [fileId]);
    return { ok: true };
  });
}

function signatureMatches(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
