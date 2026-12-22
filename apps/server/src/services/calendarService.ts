import { createHash } from "node:crypto";
import type { DbClient } from "../db/client";

export interface CalendarView {
  id: string;
  provider: string;
  externalId: string;
  name: string;
  color: string;
  primary: boolean;
  visible: boolean;
}

export interface CalendarAccountView {
  id: string;
  provider: string;
  email: string;
  status: string;
}

export function localCalendarId(workspaceId: string): string {
  return `cal_local_${workspaceId}`;
}

export function googleCalendarId(workspaceId: string, externalId: string): string {
  if (externalId === "primary") return `cal_g_${workspaceId}_primary`;
  return `cal_g_${createHash("sha256").update(`${workspaceId}:${externalId}`).digest("hex").slice(0, 16)}`;
}

/** Ensures the workspace has its default local calendar and a Google primary entry when connected. */
export async function ensureDefaultCalendars(db: DbClient, workspaceId: string, userId?: string | null): Promise<void> {
  await db.query(
    `INSERT INTO calendar_calendars (id, workspace_id, provider, external_id, name, color, is_primary, created_by)
     VALUES ($1, $2, 'local', 'default', 'Lume Calendar', '#2352D8', true, $3)
     ON CONFLICT (workspace_id, provider, external_id) DO NOTHING`,
    [localCalendarId(workspaceId), workspaceId, userId ?? null],
  );
  const googleConnection = await db.query<{ account_email: string }>(
    "SELECT account_email FROM oauth_connections WHERE workspace_id = $1 AND provider = 'google' AND status = 'connected' ORDER BY updated_at DESC LIMIT 1",
    [workspaceId],
  );
  if (googleConnection.rows[0]) {
    const email = googleConnection.rows[0].account_email;
    await db.query(
      `INSERT INTO calendar_calendars (id, workspace_id, provider, external_id, name, color, is_primary, created_by)
       VALUES ($1, $2, 'google', 'primary', $3, '#0F9D58', true, $4)
       ON CONFLICT (workspace_id, provider, external_id) DO NOTHING`,
      [
        googleCalendarId(workspaceId, "primary"),
        workspaceId,
        email ? `Google Calendar (${email})` : "Google Calendar",
        userId ?? null,
      ],
    );
  }
}

export async function listCalendarsForUser(db: DbClient, workspaceId: string, userId: string): Promise<CalendarView[]> {
  await ensureDefaultCalendars(db, workspaceId, userId);
  const rows = await db.query<{
    id: string;
    provider: string;
    external_id: string;
    name: string;
    color: string;
    is_primary: boolean;
    visible: boolean;
  }>(
    `SELECT c.id, c.provider, c.external_id, c.name, c.color, c.is_primary, COALESCE(v.visible, true) AS visible
     FROM calendar_calendars c
     LEFT JOIN calendar_visibility v
       ON v.calendar_id = c.id AND v.workspace_id = c.workspace_id AND v.user_id = $2
     WHERE c.workspace_id = $1
     ORDER BY c.provider ASC, c.is_primary DESC, c.created_at ASC`,
    [workspaceId, userId],
  );
  return rows.rows.map((row) => ({
    id: row.id,
    provider: row.provider,
    externalId: row.external_id,
    name: row.name,
    color: row.color,
    primary: row.is_primary,
    visible: row.visible !== false,
  }));
}

export async function visibleCalendarIds(db: DbClient, workspaceId: string, userId: string): Promise<Set<string>> {
  const calendars = await listCalendarsForUser(db, workspaceId, userId);
  return new Set(calendars.filter((calendar) => calendar.visible).map((calendar) => calendar.id));
}

export async function calendarAccountsForUser(
  db: DbClient,
  workspaceId: string,
  userId: string,
): Promise<CalendarAccountView[]> {
  const rows = await db.query<{ id: string; provider: string; account_email: string; status: string }>(
    `SELECT id, provider, account_email, status FROM oauth_connections
     WHERE workspace_id = $1 AND user_id = $2 AND provider = 'google' AND status = 'connected'
     ORDER BY updated_at DESC`,
    [workspaceId, userId],
  );
  return rows.rows.map((row) => ({
    id: row.id,
    provider: row.provider,
    email: row.account_email,
    status: row.status,
  }));
}
