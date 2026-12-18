import type { IconName } from "./Icon";

export function propertyIcon(type: string): IconName {
  if (type === "title" || type === "rich_text") return "type";
  if (type === "number" || type === "unique_id") return "hash";
  if (type === "select" || type === "status") return "circle-dot";
  if (type === "multi_select") return "list";
  if (type === "date" || type === "created_time" || type === "last_edited_time") return "calendar";
  if (type === "checkbox") return "check-circle";
  if (type === "url" || type === "relation") return "link";
  if (type === "email") return "mail";
  if (type === "phone") return "message-circle";
  if (type === "people" || type === "created_by" || type === "last_edited_by") return "user";
  if (type === "files") return "paperclip";
  if (
    type === "google_drive_file" ||
    type === "figma_file" ||
    type === "github_pull_request" ||
    type === "zendesk_ticket"
  )
    return "link";
  if (type === "formula") return "sigma";
  if (type === "rollup") return "trending-up";
  if (type === "button") return "play";
  if (type === "place") return "map-pin";
  if (type === "verification") return "shield";
  return "file-text";
}
