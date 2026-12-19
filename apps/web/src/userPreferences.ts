import { useEffect, useState } from "react";

export interface UserAppPreferences {
  weekStartsOn: 0 | 1;
  startupPage: "last" | "home";
}

const STORAGE_KEY = "lume_user_preferences";
const EVENT = "lume:preferences";

export function getUserAppPreferences(): UserAppPreferences {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    return {
      weekStartsOn: raw.weekStartsOn === 1 ? 1 : 0,
      startupPage: raw.startupPage === "home" ? "home" : "last",
    };
  } catch {
    return { weekStartsOn: 0, startupPage: "last" };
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
  const [preferences, setPreferences] = useState<UserAppPreferences>(getUserAppPreferences);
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
