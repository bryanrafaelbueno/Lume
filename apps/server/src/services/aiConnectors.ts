import type { DbClient } from "../db/client";
import { newId } from "../lib/ids";
import type { OAuthProvider } from "./oauthProviders";

export const AI_PROVIDERS = ["google_drive", "github", "gmail", "calendar", "figma", "zendesk"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export const AI_PROVIDER_INFO: Record<AiProvider, { label: string; envVars: string[] }> = {
  google_drive: {
    label: "Google Drive",
    envVars: ["LUME_GOOGLE_CLIENT_ID", "LUME_GOOGLE_CLIENT_SECRET"],
  },
  github: {
    label: "GitHub",
    envVars: ["LUME_GITHUB_CLIENT_ID", "LUME_GITHUB_CLIENT_SECRET"],
  },
  gmail: {
    label: "Gmail",
    envVars: ["LUME_GOOGLE_CLIENT_ID", "LUME_GOOGLE_CLIENT_SECRET"],
  },
  calendar: {
    label: "Google Calendar",
    envVars: ["LUME_GOOGLE_CLIENT_ID", "LUME_GOOGLE_CLIENT_SECRET"],
  },
  figma: {
    label: "Figma",
    envVars: ["LUME_FIGMA_CLIENT_ID", "LUME_FIGMA_CLIENT_SECRET"],
  },
  zendesk: {
    label: "Zendesk",
    envVars: ["LUME_ZENDESK_CLIENT_ID", "LUME_ZENDESK_CLIENT_SECRET"],
  },
};

export function aiOAuthProvider(provider: string): OAuthProvider | null {
  if (provider === "github") return "github";
  if (provider === "google_drive" || provider === "gmail" || provider === "calendar") return "google";
  if (provider === "figma") return "figma";
  if (provider === "zendesk") return "zendesk";
  return null;
}

export function aiProvidersForOAuthProvider(oauthProvider: string): AiProvider[] {
  if (oauthProvider === "github") return ["github"];
  if (oauthProvider === "google") return ["google_drive", "gmail", "calendar"];
  if (oauthProvider === "figma") return ["figma"];
  if (oauthProvider === "zendesk") return ["zendesk"];
  return [];
}

async function ensureAiConnector(
  db: DbClient,
  workspaceId: string,
  provider: AiProvider,
  userId?: string | null,
): Promise<void> {
  const existing = await db.query<{ id: string }>(
    "SELECT id FROM ai_connectors WHERE workspace_id = $1 AND provider = $2 ORDER BY created_at ASC LIMIT 1",
    [workspaceId, provider],
  );
  if (existing.rows[0]) return;
  await db.query(
    "INSERT INTO ai_connectors (id, workspace_id, provider, name, status, config, created_by) VALUES ($1, $2, $3, $4, 'connected', '{}'::jsonb, $5)",
    [newId("con"), workspaceId, provider, `${AI_PROVIDER_INFO[provider].label} search`, userId ?? null],
  );
}

/**
 * Connecting an OAuth app enables its supported AI search sources automatically,
 * unless the workspace already has an explicit connector row (for example one the user disconnected).
 */
export async function ensureAiConnectorsForOAuthProvider(
  db: DbClient,
  workspaceId: string,
  oauthProvider: string,
  userId?: string | null,
): Promise<void> {
  for (const provider of aiProvidersForOAuthProvider(oauthProvider)) {
    await ensureAiConnector(db, workspaceId, provider, userId);
  }
}

/** Backfills AI connectors for existing OAuth connections and applies newly connected apps. */
export async function ensureAiConnectorsForConnectedApps(
  db: DbClient,
  workspaceId: string,
  userId?: string | null,
): Promise<void> {
  const rows = await db.query<{ provider: string }>(
    "SELECT DISTINCT provider FROM oauth_connections WHERE workspace_id = $1 AND status = 'connected'",
    [workspaceId],
  );
  for (const row of rows.rows) {
    await ensureAiConnectorsForOAuthProvider(db, workspaceId, row.provider, userId);
  }
}

export async function disconnectAiConnectorsForOAuthProvider(
  db: DbClient,
  workspaceId: string,
  oauthProvider: string,
): Promise<void> {
  const providers = aiProvidersForOAuthProvider(oauthProvider);
  if (providers.length === 0) return;
  const remaining = await db.query<{ id: string }>(
    "SELECT id FROM oauth_connections WHERE workspace_id = $1 AND provider = $2 AND status = 'connected' LIMIT 1",
    [workspaceId, oauthProvider],
  );
  if (remaining.rows[0]) return;
  await db.query(
    "UPDATE ai_connectors SET status = 'disconnected', updated_at = now() WHERE workspace_id = $1 AND provider = ANY($2::text[])",
    [workspaceId, providers],
  );
}
