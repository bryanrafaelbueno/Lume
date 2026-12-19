/** Inline date mention helpers shared by the editor, public pages and exports. */

export const RELATIVE_DATE_MENTIONS = ["today", "tomorrow", "yesterday"] as const;
export type RelativeDateMention = (typeof RELATIVE_DATE_MENTIONS)[number];

export const DATE_MENTION_FORMATS = ["relative", "mdy", "dmy", "ymd"] as const;
export type DateMentionFormat = (typeof DATE_MENTION_FORMATS)[number];

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function normalizeDateMentionFormat(value: unknown): DateMentionFormat {
  return typeof value === "string" && (DATE_MENTION_FORMATS as readonly string[]).includes(value)
    ? (value as DateMentionFormat)
    : "relative";
}

export interface DateMentionInfo {
  key: string;
  label: string;
  iso: string;
  formatted: string;
  title: string;
  relative: boolean;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isValidDateMentionValue(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim().toLowerCase();
  if ((RELATIVE_DATE_MENTIONS as readonly string[]).includes(trimmed)) return true;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return false;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return (
    !Number.isNaN(date.getTime()) &&
    date.getFullYear() === Number(match[1]) &&
    date.getMonth() === Number(match[2]) - 1 &&
    date.getDate() === Number(match[3])
  );
}

function formatConcreteDate(date: Date, format: DateMentionFormat): string {
  const year = date.getFullYear();
  const monthIndex = date.getMonth();
  const day = date.getDate();
  if (format === "ymd") return `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
  if (format === "dmy") return `${day} ${SHORT_MONTHS[monthIndex]} ${year}`;
  return `${SHORT_MONTHS[monthIndex]} ${day}, ${year}`;
}

export function dateMentionInfo(
  value: string | undefined | null,
  now: Date = new Date(),
  format: DateMentionFormat = "relative",
): DateMentionInfo {
  const raw = (value ?? "today").trim().toLowerCase();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let relativeKey: "today" | "tomorrow" | "yesterday" | null = "today";
  if (raw === "tomorrow") {
    base.setDate(base.getDate() + 1);
    relativeKey = "tomorrow";
  } else if (raw === "yesterday") {
    base.setDate(base.getDate() - 1);
    relativeKey = "yesterday";
  } else if (raw !== "today" && isValidDateMentionValue(raw)) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)!;
    base.setFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    relativeKey = null;
  }
  const concrete = formatConcreteDate(base, format === "relative" ? "mdy" : format);
  if (format === "relative" && relativeKey) {
    const relativeLabel = relativeKey === "today" ? "Today" : relativeKey === "tomorrow" ? "Tomorrow" : "Yesterday";
    return {
      key: relativeKey,
      label: relativeLabel,
      iso: toIsoDate(base),
      formatted: concrete,
      title: `${relativeLabel} · ${concrete}`,
      relative: true,
    };
  }
  const key = relativeKey ?? raw;
  return {
    key,
    label: concrete,
    iso: toIsoDate(base),
    formatted: concrete,
    title: concrete,
    relative: false,
  };
}
