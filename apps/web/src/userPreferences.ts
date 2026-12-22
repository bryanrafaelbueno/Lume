import { type DateMentionFormat, normalizeDateMentionFormat } from "@lume/core";
import { useEffect, useState } from "react";

export type NumberFormatPreference = "default" | "comma" | "dot";
export type AiFollowUpPreference = "automatic" | "steer" | "queue";

export interface UserAppPreferences {
  weekStartsOn: 0 | 1;
  startupPage: "last" | "home";
  enterForNewLine: boolean;
  dateFormat: DateMentionFormat;
  numberFormat: NumberFormatPreference;
  showTextDirection: boolean;
  aiFollowUp: AiFollowUpPreference;
  profileDiscoverable: boolean;
}

const STORAGE_KEY = "lume_user_preferences";
const EVENT = "lume:preferences";

export function normalizeNumberFormat(value: unknown): NumberFormatPreference {
  return value === "comma" || value === "dot" ? value : "default";
}

export function normalizeAiFollowUp(value: unknown): AiFollowUpPreference {
  return value === "steer" || value === "queue" ? value : "automatic";
}

export function formatNumberWithPreference(
  value: number,
  format: NumberFormatPreference = "default",
  precision?: number,
): string {
  if (!Number.isFinite(value)) return String(value);
  if (format === "default") {
    if (precision !== undefined) {
      const fixed = value.toFixed(precision);
      return fixed === "-0" || /^-0\.0+$/.test(fixed) ? fixed.slice(1) : fixed;
    }
    if (Number.isInteger(value)) return String(value);
    return String(Number(value.toFixed(4)));
  }
  const locale = format === "comma" ? "en-US" : "de-DE";
  const options: Intl.NumberFormatOptions =
    precision !== undefined
      ? { minimumFractionDigits: precision, maximumFractionDigits: precision }
      : { maximumFractionDigits: 4 };
  return new Intl.NumberFormat(locale, options).format(value);
}

export function getUserAppPreferences(): UserAppPreferences {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    return {
      weekStartsOn: raw.weekStartsOn === 1 ? 1 : 0,
      startupPage: raw.startupPage === "home" ? "home" : "last",
      enterForNewLine: raw.enterForNewLine === true,
      dateFormat: normalizeDateMentionFormat(raw.dateFormat),
      numberFormat: normalizeNumberFormat(raw.numberFormat),
      showTextDirection: raw.showTextDirection === true,
      aiFollowUp: normalizeAiFollowUp(raw.aiFollowUp),
      profileDiscoverable: raw.profileDiscoverable !== false,
    };
  } catch {
    return {
      weekStartsOn: 0,
      startupPage: "last",
      enterForNewLine: false,
      dateFormat: "relative",
      numberFormat: "default",
      showTextDirection: false,
      aiFollowUp: "automatic",
      profileDiscoverable: true,
    };
  }
}

export function setUserAppPreferences(preferences: UserAppPreferences): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Storage can be unavailable in hardened browsing contexts.
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useUserAppPreferences(): UserAppPreferences {
  const [preferences, setPreferences] = useState(getUserAppPreferences);
  useEffect(() => {
    const update = () => setPreferences(getUserAppPreferences());
    window.addEventListener(EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return preferences;
}

export function detectDeviceTimezone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!zone) return null;
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

export function isComposerSendShortcut(
  event: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey?: boolean },
  enterForNewLine: boolean,
): boolean {
  if (event.key !== "Enter" || event.altKey) return false;
  if (enterForNewLine) return event.metaKey || event.ctrlKey;
  return !event.shiftKey;
}

export function composerShortcutHint(enterForNewLine: boolean): string {
  return enterForNewLine
    ? "Ctrl/Cmd+Enter sends, Enter adds a line break"
    : "Enter sends, Shift+Enter adds a line break";
}
