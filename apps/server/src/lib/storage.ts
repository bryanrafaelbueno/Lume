import { createHash, createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "../config";
import type { DbClient } from "../db/client";
import { errors } from "./errors";

export interface StoragePort {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  signedUrl(fileId: string, expiresAt: number, baseUrl: string): string;
}

function safeKey(key: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(key)) throw errors.validation("Invalid storage key");
  return key;
}

export class LocalDiskStorage implements StoragePort {
  constructor(
    private readonly root: string,
    private readonly signingSecret: string,
  ) {}

  private resolve(key: string): string {
    const clean = safeKey(key);
    const root = path.resolve(this.root);
    const target = path.resolve(root, clean);
    if (!target.startsWith(`${root}${path.sep}`) && target !== root) throw errors.validation("Invalid file path");
    return target;
  }

  async put(key: string, data: Buffer, _contentType: string): Promise<void> {
    fs.mkdirSync(this.root, { recursive: true });
    await fs.promises.writeFile(this.resolve(key), data);
  }

  async get(key: string): Promise<Buffer> {
    try {
      return await fs.promises.readFile(this.resolve(key));
    } catch {
      throw errors.notFound("File not found");
    }
  }

  async delete(key: string): Promise<void> {
    await fs.promises.rm(this.resolve(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await fs.promises.access(this.resolve(key));
      return true;
    } catch {
      return false;
    }
  }

  signedUrl(fileId: string, expiresAt: number, baseUrl: string): string {
    const signature = signFileAccess(this.signingSecret, fileId, expiresAt);
    return `${baseUrl}/api/files/${encodeURIComponent(fileId)}/content?expires=${expiresAt}&signature=${signature}`;
  }
}

/** Minimal S3-compatible adapter using AWS Signature V4 (works with MinIO, R2, S3). */
export class S3CompatibleStorage implements StoragePort {
  constructor(
    private readonly options: {
      endpoint: string;
      bucket: string;
      accessKey: string;
      secretKey: string;
      region: string;
    },
    private readonly signingSecret: string,
  ) {}

  private async request(method: string, key: string, body?: Buffer, contentType?: string): Promise<Response> {
    const cleanKey = safeKey(key);
    const endpoint = this.options.endpoint.replace(/\/$/, "");
    const url = new URL(`${endpoint}/${this.options.bucket}/${cleanKey}`);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = createHash("sha256")
      .update(body ?? Buffer.alloc(0))
      .digest("hex");
    const headers: Record<string, string> = {
      host: url.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      ...(contentType ? { "content-type": contentType } : {}),
    };
    const sortedHeaderKeys = Object.keys(headers).sort();
    const canonicalHeaders = sortedHeaderKeys.map((name) => `${name}:${headers[name]!.trim()}\n`).join("");
    const signedHeaders = sortedHeaderKeys.join(";");
    const canonicalRequest = [method, url.pathname, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
    const credentialScope = `${dateStamp}/${this.options.region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      createHash("sha256").update(canonicalRequest).digest("hex"),
    ].join("\n");
    const kDate = createHmac("sha256", `AWS4${this.options.secretKey}`).update(dateStamp).digest();
    const kRegion = createHmac("sha256", kDate).update(this.options.region).digest();
    const kService = createHmac("sha256", kRegion).update("s3").digest();
    const kSigning = createHmac("sha256", kService).update("aws4_request").digest();
    const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.options.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    return fetch(url, { method, headers, ...(body ? { body: new Uint8Array(body) } : {}) });
  }

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    const response = await this.request("PUT", key, data, contentType);
    if (!response.ok) throw errors.validation(`Failed to write to object storage (${response.status})`);
  }

  async get(key: string): Promise<Buffer> {
    const response = await this.request("GET", key);
    if (!response.ok) throw errors.notFound("File not found");
    return Buffer.from(await response.arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    await this.request("DELETE", key).catch(() => undefined);
  }

  async exists(key: string): Promise<boolean> {
    const response = await this.request("HEAD", key).catch(() => null);
    return Boolean(response?.ok);
  }

  signedUrl(fileId: string, expiresAt: number, baseUrl: string): string {
    const signature = signFileAccess(this.signingSecret, fileId, expiresAt);
    return `${baseUrl}/api/files/${encodeURIComponent(fileId)}/content?expires=${expiresAt}&signature=${signature}`;
  }
}

/** PostgreSQL-backed object storage: persists uploads across serverless invocations without S3 credentials. */
export class DatabaseStorage implements StoragePort {
  constructor(
    private readonly db: DbClient,
    private readonly signingSecret: string,
  ) {}

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    const cleanKey = safeKey(key);
    await this.db.query(
      `INSERT INTO storage_objects (key, data, content_type, size_bytes)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, content_type = EXCLUDED.content_type, size_bytes = EXCLUDED.size_bytes`,
      [cleanKey, data, contentType || "application/octet-stream", data.length],
    );
  }

  async get(key: string): Promise<Buffer> {
    const cleanKey = safeKey(key);
    const result = await this.db.query<{ data: Buffer | Uint8Array | string }>(
      "SELECT data FROM storage_objects WHERE key = $1",
      [cleanKey],
    );
    const row = result.rows[0];
    if (!row) throw errors.notFound("File not found");
    if (typeof row.data === "string") return Buffer.from(row.data, "binary");
    return Buffer.from(row.data);
  }

  async delete(key: string): Promise<void> {
    await this.db.query("DELETE FROM storage_objects WHERE key = $1", [safeKey(key)]);
  }

  async exists(key: string): Promise<boolean> {
    const result = await this.db.query<{ exists: boolean }>(
      "SELECT true AS exists FROM storage_objects WHERE key = $1 LIMIT 1",
      [safeKey(key)],
    );
    return Boolean(result.rows[0]?.exists);
  }

  signedUrl(fileId: string, expiresAt: number, baseUrl: string): string {
    const signature = signFileAccess(this.signingSecret, fileId, expiresAt);
    return `${baseUrl}/api/files/${encodeURIComponent(fileId)}/content?expires=${expiresAt}&signature=${signature}`;
  }
}

export function signFileAccess(secret: string, fileId: string, expiresAt: number): string {
  return createHmac("sha256", secret).update(`${fileId}:${expiresAt}`).digest("hex");
}

export function createStoragePort(config: AppConfig, db?: DbClient): StoragePort {
  if (config.storageDriver === "db") {
    if (!db) throw errors.validation("Database storage requires a database client");
    return new DatabaseStorage(db, config.signingSecret);
  }
  if (
    config.storageDriver === "s3" &&
    config.s3Endpoint &&
    config.s3Bucket &&
    config.s3AccessKey &&
    config.s3SecretKey
  ) {
    return new S3CompatibleStorage(
      {
        endpoint: config.s3Endpoint,
        bucket: config.s3Bucket,
        accessKey: config.s3AccessKey,
        secretKey: config.s3SecretKey,
        region: config.s3Region,
      },
      config.signingSecret,
    );
  }
  return new LocalDiskStorage(config.uploadsDir, config.signingSecret);
}

const MALICIOUS_PATTERNS = [
  /X5O!P%@AP\[4\\PZX54\(P\^\)7CC\)7\}\$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!/,
  /<script[\s>]/i,
  /javascript:/i,
];

/** Deterministic scan hook for the local test double; production can replace with ClamAV/queue. */
export function scanFileContent(data: Buffer, name: string): { clean: boolean; reason?: string } {
  if (/\.(exe|bat|cmd|com|scr|msi|ps1|sh)$/i.test(name))
    return { clean: false, reason: "Executable extension blocked" };
  const text = data.subarray(0, 64 * 1024).toString("utf8");
  for (const pattern of MALICIOUS_PATTERNS) {
    if (pattern.test(text)) return { clean: false, reason: "Potentially malicious content detected" };
  }
  return { clean: true };
}
