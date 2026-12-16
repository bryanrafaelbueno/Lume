import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const webDist = path.resolve(root, "../web/dist");
const out = path.join(root, "dist");
if (!fs.existsSync(webDist)) {
  console.error("Build apps/web primeiro (pnpm --filter @lume/web build).");
  process.exit(1);
}
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(webDist, out, { recursive: true });
const manifest = {
  name: "Lume Workspace",
  shortName: "Lume",
  startUrl: "/app",
  display: "standalone",
  themeColor: "#2352D8",
  backgroundColor: "#F3F3EF",
  offline:
    "Service worker cacheia shell; fila offline do editor persiste em localStorage e sincroniza via /blocks/batch.",
  generatedAt: new Date().toISOString(),
};
fs.writeFileSync(path.join(out, "mobile-build.json"), JSON.stringify(manifest, null, 2));
console.log(`Mobile PWA bundle pronto em ${out}`);
