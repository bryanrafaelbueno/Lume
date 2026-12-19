import { useEffect, useState } from "react";

export type Locale = "pt-BR" | "en-US" | "es-ES";

const ENGLISH_MESSAGES: Record<string, string> = {
  "app.name": "Lume Workspace",
  "nav.search": "Search",
  "visibility.aria": "Page visibility",
  "visibility.private": "Private",
  "visibility.privateHint": "Only invited people",
  "visibility.workspace": "Workspace",
  "visibility.workspaceHint": "Everyone in the workspace",
  "visibility.public": "Public",
  "visibility.publicHint": "Anyone with the link can edit live",
  "nav.inbox": "Inbox",
  "nav.calendar": "Calendar",
  "nav.home": "Home",
  "nav.meetings": "Meetings",
  "nav.people": "People",
  "nav.library": "Library",
  "nav.templates": "Templates",
  "nav.automations": "Automations",
  "nav.ai": "Lume AI",
  "nav.mail": "Lume Mail",
  "nav.trash": "Trash",
  "nav.settings": "Settings",
  "nav.admin": "Admin & Security",
  "nav.developers": "Developers",
  "nav.newPage": "New page",
  "nav.settingsShort": "Settings",
  "nav.logout": "Sign out",
  "common.save": "Save",
  "common.cancel": "Cancel",
  "common.delete": "Delete",
  "common.create": "Create",
  "common.open": "Open",
  "common.close": "Close",
  "common.loading": "Loading…",
  "common.error": "Something went wrong",
  "common.retry": "Retry",
  "common.confirm": "Confirm",
  "common.edit": "Edit",
  "common.copy": "Copy",
  "common.copied": "Copied!",
  "common.add": "Add",
  "common.search": "Search",
  "common.name": "Name",
  "common.email": "Email",
  "common.role": "Role",
  "common.actions": "Actions",
  "common.empty": "Nothing here yet.",
  "common.invite": "Invite",
  "common.export": "Export",
  "common.import": "Import",
  "common.share": "Share",
  "common.comments": "Comments",
  "common.history": "History",
  "common.ai": "AI",
  "common.free": "Open source",
  "common.plan": "Open source",
  "auth.login": "Sign in",
  "auth.register": "Create account",
  "auth.email": "Email",
  "auth.password": "Password",
  "auth.name": "Name",
  "auth.forgot": "Forgot password",
  "auth.haveAccount": "I already have an account",
  "auth.noAccount": "Create an account",
  "search.title": "Search and Command Search",
  "search.placeholder": "Search pages, databases, records…",
  "search.commands": "Commands",
  "editor.untitled": "Untitled",
  "editor.addBlock": "Type '/' for commands",
  "editor.saving": "Saving…",
  "editor.saved": "Saved",
  "editor.offline": "Offline - changes queued",
  "editor.sync": "Sync queue",
  "editor.locked": "Page locked",
  "db.newRecord": "New record",
  "db.newProperty": "New property",
  "db.newView": "New view",
  "db.allRecords": "All",
  "inbox.title": "Inbox and activity",
  "calendar.title": "Calendar",
  "templates.title": "Templates",
  "automations.title": "Automations",
  "ai.title": "Lume AI",
  "settings.title": "Settings",
  "admin.title": "Administration & Security",
  "developers.title": "Developer platform",
  "locale.label": "Language",
  "theme.label": "Theme",
  "theme.light": "Light",
  "theme.dark": "Dark",
  "theme.system": "System",
  "contrast.label": "High contrast",
};

// The product is English-only; legacy locale codes resolve to the same English dictionary.
const messages: Record<Locale, Record<string, string>> = {
  "en-US": ENGLISH_MESSAGES,
  "pt-BR": ENGLISH_MESSAGES,
  "es-ES": ENGLISH_MESSAGES,
};

const LOCALE_KEY = "lume_locale";
let currentLocale: Locale = "en-US";

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(_locale: Locale): void {
  currentLocale = "en-US";
  localStorage.setItem(LOCALE_KEY, currentLocale);
  document.documentElement.lang = currentLocale;
  window.dispatchEvent(new Event("lume:locale"));
}

export function t(key: string, vars?: Record<string, string | number>): string {
  let value = messages[currentLocale][key] ?? messages["en-US"][key] ?? key;
  if (vars) {
    for (const [name, replacement] of Object.entries(vars)) value = value.replace(`{${name}}`, String(replacement));
  }
  return value;
}

export function useLocale(): {
  locale: Locale;
  t: typeof t;
  changeLocale: (locale: Locale) => void;
} {
  const [locale, setLocaleState] = useState<Locale>(currentLocale);
  useEffect(() => {
    const update = () => setLocaleState(currentLocale);
    window.addEventListener("lume:locale", update);
    return () => window.removeEventListener("lume:locale", update);
  }, []);
  return {
    locale,
    t,
    changeLocale: (next: Locale) => {
      setLocale(next);
      setLocaleState(getLocale());
    },
  };
}

export function formatDate(
  value: string | Date | null | undefined,
  locale: Locale = "en-US",
  options?: Intl.DateTimeFormatOptions,
): string {
  if (!value) return "-";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "-";
  const dateLocale = locale.startsWith("en") ? locale : "en-US";
  return new Intl.DateTimeFormat(dateLocale, options ?? { dateStyle: "medium", timeStyle: "short" }).format(date);
}
