import fs from "node:fs";
import path from "node:path";

/** Regra editorial do projeto: sem travessões em-dash/en-dash (marca d'água de IA). */
const forbidden = { "\u2014": "em-dash", "\u2013": "en-dash" } as Record<string, string>;
const roots = ["apps", "packages", "tests", "scripts", "api", "infra", "docs", ".github"];
const rootFiles = [
  "README.md",
  "HANDOFF.md",
  "PLAN.md",
  "IMPLEMENTATION_NOTES.md",
  "IMPLEMENTATION_STATUS.md",
  "CHANGELOG.md",
  ".env.example",
  "docker-compose.yml",
  "playwright.config.ts",
  "vitest.config.ts",
  "vercel.json",
];
const skipDirs = new Set(["node_modules", ".git", "dist", ".vercel", "snapshots", "artifacts", "html"]);
const skipFiles = new Set(["api/proxy.js"]);
const skipExt = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".zip",
  ".wasm",
  ".woff",
  ".woff2",
  ".ttf",
  ".pdf",
  ".jar",
  ".log",
  ".json",
]);
const violations: Array<{ file: string; line: number; char: string }> = [];

function scan(file: string) {
  if (skipFiles.has(file.split(path.sep).join("/"))) return;
  if (skipExt.has(path.extname(file))) return;
  let content: string;
  try {
    content = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }
  content.split("\n").forEach((line, index) => {
    for (const [char] of Object.entries(forbidden)) {
      if (line.includes(char)) violations.push({ file, line: index + 1, char: forbidden[char]! });
    }
  });
}
function walk(dir: string) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else scan(full);
  }
}
for (const root of roots) if (fs.existsSync(root)) walk(root);
for (const file of rootFiles) if (fs.existsSync(file)) scan(file);
if (violations.length > 0) {
  for (const item of violations) console.error(`${item.file}:${item.line} [${item.char}]`);
  process.exit(1);
}
console.log(JSON.stringify({ rule: "no-ai-dashes", checked: [...roots, ...rootFiles], violations: 0, passed: true }));
