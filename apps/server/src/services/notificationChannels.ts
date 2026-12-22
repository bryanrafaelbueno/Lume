export type NotificationChannelProvider = "discord" | "teams" | "generic";

export const NOTIFICATION_CHANNEL_PROVIDERS = ["discord", "teams", "generic"] as const;
export const NOTIFICATION_CHANNEL_MAX_ATTEMPTS = 3;

export interface NotificationChannelPayload {
  title: string;
  body: string;
  type: string;
  pageId?: string | null;
  workspaceId?: string;
  createdAt?: string;
}

export function formatNotificationChannelPayload(
  provider: NotificationChannelProvider,
  payload: NotificationChannelPayload,
): Record<string, unknown> {
  const body = payload.body || "You have a new notification in Lume Workspace.";
  if (provider === "discord") {
    return { content: `**${payload.title}**\n${body}` };
  }
  if (provider === "teams") {
    return {
      "@type": "MessageCard",
      "@context": "https://schema.org/extensions",
      summary: payload.title,
      themeColor: "2F6FED",
      title: payload.title,
      text: body,
    };
  }
  return {
    title: payload.title,
    body,
    type: payload.type,
    pageId: payload.pageId ?? null,
    workspaceId: payload.workspaceId ?? null,
    createdAt: payload.createdAt ?? null,
  };
}

export async function sendNotificationChannelMessage(
  url: string,
  provider: NotificationChannelProvider,
  payload: NotificationChannelPayload,
): Promise<{ sent: boolean; error?: string }> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "Lume-Notifications/1.0" },
      body: JSON.stringify(formatNotificationChannelPayload(provider, payload)),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      const text = (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
      return { sent: false, error: `HTTP ${response.status}${text ? `: ${text}` : ""}` };
    }
    return { sent: true };
  } catch (error) {
    return { sent: false, error: (error as Error).message.slice(0, 200) };
  }
}
