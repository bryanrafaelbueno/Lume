#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { LumeApiError, LumeClient } from "@lume/sdk";

const token = process.env.LUME_TOKEN ?? process.env.LUME_API_TOKEN ?? "";
const baseUrl = process.env.LUME_BASE_URL ?? process.env.LUME_URL ?? "http://localhost:8787";

function usage(): void {
  console.log(`Lume CLI - open source

Usage: lume <command> [options]

Commands:
  users me
  search <query>
  pages create --title <title> [--parent <pageId>]
  pages get <pageId>
  pages markdown <pageId>
  pages export <pageId> [--format markdown|html|pdf|json] --workspace <wid>
  blocks children <pageId|blockId>
  databases create --title <title> [--parent <pageId>]
  views query <viewId> [--limit N]
  files upload <path> [--type mime]
  mcp tools

Variables: LUME_TOKEN (required), LUME_BASE_URL (default http://localhost:8787)`);
}

function parseArgs(args: string[]): { positional: string[]; flags: Record<string, string> } {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = args[index + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        index += 1;
      } else {
        flags[key] = "true";
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

async function main(): Promise<void> {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [command, sub, ...rest] = positional;
  if (!command || command === "help" || command === "--help") {
    usage();
    return;
  }
  if (!token) {
    console.error("Set LUME_TOKEN to a PAT/service token.");
    process.exit(2);
  }
  const client = new LumeClient({ token, baseUrl });
  try {
    const key = `${command} ${sub ?? ""}`.trim();
    switch (key) {
      case "users me":
        console.log(JSON.stringify(await client.users.me(), null, 2));
        break;
      case "search": {
        const query = sub ?? rest.join(" ");
        console.log(
          JSON.stringify(await client.search.query({ query, page_size: Number(flags.limit ?? 20) }), null, 2),
        );
        break;
      }
      case "pages create": {
        const parent = flags.parent
          ? { type: "page_id", page_id: flags.parent }
          : { type: "workspace", workspace: true };
        const result = await client.pages.create(
          {
            parent,
            properties: { title: flags.title ?? "Untitled" },
            ...(flags.icon ? { icon: flags.icon } : {}),
          },
          flags["idempotency-key"],
        );
        console.log(JSON.stringify(result, null, 2));
        break;
      }
      case "pages get":
        if (!sub) throw new Error("Provide pageId");
        console.log(JSON.stringify(await client.pages.retrieve(sub), null, 2));
        break;
      case "pages markdown":
        if (!sub) throw new Error("Provide pageId");
        console.log((await client.pages.retrieveMarkdown<{ markdown: string }>(sub)).markdown);
        break;
      case "pages export": {
        if (!sub) throw new Error("Provide pageId");
        const format = flags.format ?? "markdown";
        const workspaceId = flags.workspace ?? process.env.LUME_WORKSPACE_ID;
        if (!workspaceId) throw new Error("Set --workspace or LUME_WORKSPACE_ID");
        const response = await fetch(
          `${baseUrl}/api/workspaces/${workspaceId}/export?pageId=${encodeURIComponent(sub)}&format=${encodeURIComponent(format)}`,
          { headers: { authorization: `Bearer ${token}` } },
        );
        if (!response.ok) throw new Error(`Export failed: HTTP ${response.status}`);
        process.stdout.write(await response.text());
        break;
      }
      case "blocks children":
        if (!sub) throw new Error("Provide pageId/blockId");
        console.log(
          JSON.stringify(await client.blocks.children(sub, { page_size: Number(flags.limit ?? 50) }), null, 2),
        );
        break;
      case "databases create": {
        const parent = flags.parent
          ? { type: "page_id", page_id: flags.parent }
          : { type: "workspace", workspace: true };
        console.log(
          JSON.stringify(
            await client.databases.create({
              parent,
              title: [{ type: "text", text: { content: flags.title ?? "Database" } }],
              properties: {
                Name: { title: {} },
                Status: { select: { options: [{ name: "To do" }, { name: "Done" }] } },
              },
            }),
            null,
            2,
          ),
        );
        break;
      }
      case "views query":
        if (!sub) throw new Error("Provide viewId");
        console.log(JSON.stringify(await client.views.query(sub, { page_size: Number(flags.limit ?? 25) }), null, 2));
        break;
      case "files upload": {
        if (!sub) throw new Error("Provide the file path");
        const data = await readFile(sub);
        const filename = sub.split("/").pop() ?? "file";
        const contentType = flags.type ?? "application/octet-stream";
        const upload = await client.files.createUpload<{ id: string; upload_url: string }>({
          filename,
          content_type: contentType,
          size_bytes: data.length,
        });
        await client.files.uploadBytes(upload.upload_url, new Uint8Array(data), contentType);
        console.log(JSON.stringify(await client.files.retrieve(upload.id), null, 2));
        break;
      }
      case "mcp tools": {
        const response = await fetch(`${baseUrl}/mcp`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        });
        console.log(JSON.stringify(await response.json(), null, 2));
        break;
      }
      default:
        console.error(`Unknown command: ${command} ${sub ?? ""}`);
        usage();
        process.exitCode = 2;
    }
  } catch (error) {
    if (error instanceof LumeApiError) {
      console.error(
        `Error ${error.status} ${error.code}: ${error.message}${error.requestId ? ` (request_id ${error.requestId})` : ""}`,
      );
    } else {
      console.error(error instanceof Error ? error.message : String(error));
    }
    process.exitCode = 1;
  }
}

void main();
