import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

const file = path.resolve(process.cwd(), "api/openapi.yaml");
const doc = YAML.parse(fs.readFileSync(file, "utf8")) as {
  openapi?: string;
  info?: { title?: string; version?: string };
  paths?: Record<string, unknown>;
};
const errors: string[] = [];
if (!doc.openapi?.startsWith("3.1")) errors.push("openapi must be 3.1.x");
if (!doc.info?.title || !doc.info?.version) errors.push("info.title/version are required");
if (!doc.paths || Object.keys(doc.paths).length === 0) errors.push("paths is empty");
const operationCount = Object.values(doc.paths ?? {}).reduce(
  (total, item) =>
    total +
    Object.keys(item as Record<string, unknown>).filter((key) =>
      ["get", "post", "put", "patch", "delete"].includes(key),
    ).length,
  0,
);
if (errors.length > 0) {
  console.error("Invalid OpenAPI:", errors);
  process.exit(1);
}
console.log(
  JSON.stringify({
    valid: true,
    openapi: doc.openapi,
    paths: Object.keys(doc.paths!).length,
    operations: operationCount,
  }),
);
