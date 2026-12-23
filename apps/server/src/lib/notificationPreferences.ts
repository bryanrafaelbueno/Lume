export const NOTIFICATION_CATEGORIES = ["comments", "sharing", "reminders", "invitations"] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export type DigestFrequency = "daily" | "weekly";
export type NotificationPreferences = Record<NotificationCategory, boolean> & {
  email: boolean;
  pageUpdatesEmail: boolean;
  workspaceDigestEmail: boolean;
  productUpdateEmails: boolean;
  digestFrequency: DigestFrequency;
};

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  comments: true,
  sharing: true,
  reminders: true,
  invitations: true,
  email: false,
  pageUpdatesEmail: false,
  workspaceDigestEmail: false,
  productUpdateEmails: false,
  digestFrequency: "weekly",
};

export function normalizeNotificationPreferences(raw: unknown): NotificationPreferences {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    comments: typeof value.comments === "boolean" ? value.comments : true,
    sharing: typeof value.sharing === "boolean" ? value.sharing : true,
    reminders: typeof value.reminders === "boolean" ? value.reminders : true,
    invitations: typeof value.invitations === "boolean" ? value.invitations : true,
    email: typeof value.email === "boolean" ? value.email : false,
    pageUpdatesEmail: typeof value.pageUpdatesEmail === "boolean" ? value.pageUpdatesEmail : false,
    workspaceDigestEmail: typeof value.workspaceDigestEmail === "boolean" ? value.workspaceDigestEmail : false,
    productUpdateEmails: typeof value.productUpdateEmails === "boolean" ? value.productUpdateEmails : false,
    digestFrequency: value.digestFrequency === "daily" ? "daily" : "weekly",
  };
}

export function notificationCategory(type: string): NotificationCategory | null {
  if (type === "comment" || type === "suggestion") return "comments";
  if (
    type === "share" ||
    type === "access_request" ||
    type === "access_request_approved" ||
    type === "access_request_rejected"
  ) {
    return "sharing";
  }
  if (type === "reminder" || type === "automation" || type === "button") return "reminders";
  if (type === "invitation") return "invitations";
  return null;
}

export function isNotificationEnabled(raw: unknown, type: string): boolean {
  const category = notificationCategory(type);
  if (!category) return true;
  return normalizeNotificationPreferences(raw)[category];
}
