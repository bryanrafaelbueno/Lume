import { useEffect, useState } from "react";

export type ThemePreference = "light" | "dark" | "high" | "system";
export type ResolvedTheme = "light" | "dark" | "high";

export const THEME_KEY = "lume_theme";
const EVENT = "lume:theme";

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "high" || value === "system";
}

export function getThemePreference(fallback: ThemePreference = "dark"): ThemePreference {
  try {
    const raw = window.localStorage.getItem(THEME_KEY);
    return isThemePreference(raw) ? raw : fallback;
  } catch {
    return fallback;
  }
}

export function themeFallbackFromUser(theme?: string | null): ThemePreference {
  if (theme === "light") return "light";
  if (theme === "high") return "high";
  return "dark";
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === "system") {
    try {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } catch {
      return "dark";
    }
  }
  return preference;
}

export function applyResolvedTheme(resolved: ResolvedTheme): void {
  const root = document.documentElement;
  if (resolved === "light") {
    root.dataset.theme = "light";
    delete root.dataset.contrast;
  } else if (resolved === "high") {
    root.dataset.theme = "dark";
    root.dataset.contrast = "high";
  } else {
    root.dataset.theme = "dark";
    delete root.dataset.contrast;
  }
}

export function applyThemePreference(preference: ThemePreference, options: { persist?: boolean } = {}): ResolvedTheme {
  const resolved = resolveTheme(preference);
  applyResolvedTheme(resolved);
  if (options.persist !== false) {
    try {
      window.localStorage.setItem(THEME_KEY, preference);
    } catch {
      // Storage can be unavailable in hardened browsing contexts.
    }
  }
  window.dispatchEvent(new Event(EVENT));
  return resolved;
}

export function setThemePreference(preference: ThemePreference): ResolvedTheme {
  return applyThemePreference(preference);
}

export function useThemePreference(fallback: ThemePreference = "dark") {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => getThemePreference(fallback));
  useEffect(() => {
    const update = () => setPreferenceState(getThemePreference(fallback));
    const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const onMediaChange = () => {
      if (getThemePreference(fallback) === "system") {
        applyThemePreference("system", { persist: false });
        setPreferenceState("system");
      }
    };
    window.addEventListener(EVENT, update);
    window.addEventListener("storage", update);
    media?.addEventListener?.("change", onMediaChange);
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener("storage", update);
      media?.removeEventListener?.("change", onMediaChange);
    };
  }, [fallback]);
  useEffect(() => {
    applyThemePreference(preference, { persist: false });
  }, [preference]);
  return {
    preference,
    resolved: resolveTheme(preference),
    setPreference: setThemePreference,
  };
}
