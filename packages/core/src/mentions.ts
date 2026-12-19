/** Inline date mention helpers shared by the editor, public pages and exports. */

export const RELATIVE_DATE_MENTIONS = ["today", "tomorrow", "yesterday"] as const;
export type RelativeDateMention = (typeof RELATIVE_DATE_MENTIONS)[number];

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

export function dateMentionInfo(value: string | undefined | null, now: Date = new Date()): DateMentionInfo {
  const raw = (value ?? "today").trim().toLowerCase();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (raw === "tomorrow") {
    base.setDate(base.getDate() + 1);
    const formatted = base.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    return {
      key: "tomorrow",
      label: "Tomorrow",
      iso: toIsoDate(base),
      formatted,
      title: `Tomorrow · ${formatted}`,
      relative: true,
    };
  }
  if (raw === "yesterday") {
    base.setDate(base.getDate() - 1);
    const formatted = base.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    return {
      key: "yesterday",
      label: "Yesterday",
      iso: toIsoDate(base),
      formatted,
      title: `Yesterday · ${formatted}`,
      relative: true,
    };
  }
  if (raw !== "today" && isValidDateMentionValue(raw)) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)!;
    base.setFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const formatted = base.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    return { key: raw, label: formatted, iso: raw, formatted, title: formatted, relative: false };
  }
  const formatted = base.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return {
    key: "today",
    label: "Today",
    iso: toIsoDate(base),
    formatted,
    title: `Today · ${formatted}`,
    relative: true,
  };
}
