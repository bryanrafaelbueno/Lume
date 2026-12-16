import os from "node:os";
import { buildApp } from "../apps/server/src/app";
import { evaluateFormula, generateFractionalIndex, searchDocuments, validateBlock } from "../packages/core/src/index";

function percentile(sorted: number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? 0;
}
async function measure(label: string, iterations: number, work: () => Promise<unknown> | unknown) {
  for (let index = 0; index < 5; index += 1) await work();
  const durations: number[] = [];
  for (let index = 0; index < iterations; index += 1) {
    const start = process.hrtime.bigint();
    await work();
    durations.push(Number(process.hrtime.bigint() - start) / 1_000_000);
  }
  durations.sort((a, b) => a - b);
  return {
    label,
    iterations,
    p50Ms: Number(percentile(durations, 50).toFixed(3)),
    p95Ms: Number(percentile(durations, 95).toFixed(3)),
    p99Ms: Number(percentile(durations, 99).toFixed(3)),
  };
}
const built = await buildApp({ config: { nodeEnv: "test", signingSecret: "bench-secret" }, memoryDb: true });
const register = await built.app.inject({
  method: "POST",
  url: "/api/auth/register",
  payload: { email: "bench@example.com", name: "Bench", password: "SenhaForte123" },
});
const csrf = (register.json() as { csrfToken: string }).csrfToken;
const cookie = String(register.headers["set-cookie"]).split(";")[0]!;
const ws = await built.app.inject({
  method: "POST",
  url: "/api/workspaces",
  headers: { cookie, "x-csrf-token": csrf },
  payload: { name: "Bench WS" },
});
const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
const page = await built.app.inject({
  method: "POST",
  url: `/api/workspaces/${workspaceId}/pages`,
  headers: { cookie, "x-csrf-token": csrf },
  payload: { title: "Bench Page", text: "Conteúdo de benchmark com várias palavras para busca." },
});
const pageId = (page.json() as { page: { id: string } }).page.id;
for (let index = 0; index < 20; index += 1) {
  await built.app.inject({
    method: "POST",
    url: `/api/pages/${pageId}/blocks`,
    headers: { cookie, "x-csrf-token": csrf },
    payload: { type: "paragraph", text: `Bloco ${index} com texto de preenchimento.` },
  });
}
const docs = Array.from({ length: 2000 }, (_, index) => ({
  id: `p${index}`,
  type: "page" as const,
  workspaceId,
  title: `Documento ${index} roadmap`,
  content: "conteúdo colaboração busca unificada ".repeat(10),
  accessible: true,
}));
let counter = 0;
const results = await Promise.all([
  measure("formula-eval-simple", 2000, () =>
    evaluateFormula('if(prop("Points") > 10, round(prop("Points") * 1.5, 0), 0)', { props: { Points: 20 } }),
  ),
  measure("formula-eval-regex-list", 500, () =>
    evaluateFormula('match(prop("Text"), "\\\\d+").map(current + 1).sum()', { props: { Text: "a1 b2 c3 d4" } }),
  ),
  measure("block-validation", 2000, () =>
    validateBlock({ type: "paragraph", content: {}, richText: [{ text: "ok" }] }),
  ),
  measure("fractional-index", 2000, () => generateFractionalIndex("V", "W")),
  measure("search-2000-docs", 200, () => searchDocuments(docs, { text: "roadmap colaboração", limit: 20 })),
  measure("api-page-read-20-blocks", 100, () =>
    built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: { cookie } }),
  ),
  measure("api-block-update", 100, () =>
    built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: { cookie, "x-csrf-token": csrf },
      payload: { type: "paragraph", text: `Novo bloco ${counter++}` },
    }),
  ),
]);
console.log(
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      environment: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        cpus: os.cpus().length,
        model: os.cpus()[0]?.model ?? "unknown",
        totalMemoryMb: Math.round(os.totalmem() / 1024 / 1024),
        hostnote: "container/local; não é o ambiente de referência PER-AC-002",
      },
      database: built.ctx.db.kind,
      results,
    },
    null,
    2,
  ),
);
await built.close();
