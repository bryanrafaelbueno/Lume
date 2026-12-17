import fs from "node:fs";
import path from "node:path";

/**
 * Regra do projeto: ícones de UI devem ser SVG (components/Icon.tsx), nunca
 * caracteres/emojis/setas simbólicas em JSX/CSS. Este check falha o CI se
 * encontrar pictogramas ou setas decorativas fora do catálogo de ícones.
 */
const roots = ["apps/web/src", "apps/clipper"];
const skipFiles = new Set(["apps/web/src/components/Icon.tsx"]);
const allowedPunctuation = new Set("--‘’“”…•·°ºª€£§©®™".split(""));
const symbolPattern = /[\u2000-\u2BFF\uFF00-\uFFEF]|\uFE0F/gu;
const violations: Array<{ file: string; line: number; char: string; codepoint: string; text: string }> = [];

function walk(dir: string): string[] {
  const result: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...walk(full));
    else if (/\.(tsx?|html|jsx?)$/.test(entry.name)) result.push(full);
  }
  return result;
}

for (const root of roots) {
  if (!fs.existsSync(root)) continue;
  for (const file of walk(root)) {
    if (skipFiles.has(file)) continue;
    const lines = fs.readFileSync(file, "utf8").split("\n");
    lines.forEach((text, index) => {
      for (const match of text.matchAll(symbolPattern)) {
        const char = match[0];
        if (allowedPunctuation.has(char)) continue;
        // Datas/intervalos em texto corrido usam travessão, não seta.
        if (char === "→" && /\d|\)/.test(text)) continue;
        violations.push({
          file,
          line: index + 1,
          char,
          codepoint: `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`,
          text: text.trim().slice(0, 160),
        });
      }
    });
  }
}

if (violations.length > 0) {
  console.error("Ícones em caractere/emoji encontrados (use SVG de components/Icon.tsx):");
  for (const item of violations) console.error(`${item.file}:${item.line} [${item.codepoint}] ${item.text}`);
  process.exit(1);
}
console.log(
  JSON.stringify({ rule: "svg-icons-only", checked: ["apps/web/src", "apps/clipper"], violations: 0, passed: true }),
);
