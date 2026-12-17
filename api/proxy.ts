/**
 * Vercel serverless proxy para a API Lume (Fastify) e WebSockets em infraestrutura externa.
 * Configure LUME_API_ORIGIN (ex.: https://api.seu-dominio.com) nas Environment Variables da Vercel.
 * O backend Fastify/PostgreSQL/Yjs deve rodar em host persistente (WebSocket/DB), ex.: Railway/Fly/Neon;
 * a Vercel serve o web/PWA e faz proxy same-origin de /api, /v1, /mcp e /scim.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const origin = process.env.LUME_API_ORIGIN;
  if (!origin) {
    res.statusCode = 503;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ code: "api_origin_missing", detail: "Defina LUME_API_ORIGIN na Vercel." }));
    return;
  }
  const incoming = new URL(req.url ?? "/", `https://${req.headers.host ?? "localhost"}`);
  const forwardedPath = incoming.searchParams.get("path") ?? incoming.pathname.replace(/^\/api\/proxy\/?/, "");
  const search = new URLSearchParams(incoming.searchParams);
  search.delete("path");
  const target = new URL(forwardedPath + (search.toString() ? `?${search.toString()}` : ""), origin);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (!value || ["host", "connection", "content-length"].includes(key.toLowerCase())) continue;
    headers.set(key, Array.isArray(value) ? value.join(",") : value);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const upstream = await fetch(target, {
    method: req.method,
    headers,
    ...(body && req.method !== "GET" && req.method !== "HEAD" ? { body } : {}),
    redirect: "manual",
  });
  res.statusCode = upstream.status;
  upstream.headers.forEach((value, key) => {
    if (["content-encoding", "transfer-encoding", "connection"].includes(key.toLowerCase())) return;
    res.setHeader(key, value);
  });
  res.end(Buffer.from(await upstream.arrayBuffer()));
}
