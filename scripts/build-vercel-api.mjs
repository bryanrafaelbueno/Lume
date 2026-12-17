import { build } from "esbuild";

await build({
  entryPoints: ["serverless/proxy.ts"],
  outfile: "api/proxy.js",
  bundle: true,
  minify: true,
  platform: "node",
  format: "esm",
  target: "node22",
  packages: "bundle",
  external: ["@electric-sql/pglite"],
  banner: {
    js: "import { createRequire as __lumeCreateRequire } from 'node:module'; const require = __lumeCreateRequire(import.meta.url);",
  },
  legalComments: "none",
  logLevel: "warning",
});
console.log("Vercel API bundle written to api/proxy.js");
