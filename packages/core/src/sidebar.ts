export const SIDEBAR_APP_IDS = ["inbox", "calendar", "ai", "mail"] as const;
export type SidebarAppId = (typeof SIDEBAR_APP_IDS)[number];

export const SIDEBAR_BUILTIN_SECTIONS = ["private", "productivity", "administration"] as const;
export type SidebarBuiltinSectionId = (typeof SIDEBAR_BUILTIN_SECTIONS)[number];

export const SIDEBAR_BUILTIN_LINKS = [
  "library",
  "templates",
  "automations",
  "trash",
  "settings",
  "admin",
  "developers",
] as const;
export type SidebarBuiltinLinkId = (typeof SIDEBAR_BUILTIN_LINKS)[number];

export interface SidebarShortcut {
  pageId: string;
  label?: string;
}

export interface SidebarCustomSection {
  id: string;
  name: string;
  pageIds: string[];
}

export interface SidebarPreferences {
  appOrder: SidebarAppId[];
  hiddenApps: SidebarAppId[];
  shortcuts: SidebarShortcut[];
  sectionOrder: string[];
  hiddenSections: string[];
  hiddenLinks: SidebarBuiltinLinkId[];
  customSections: SidebarCustomSection[];
}

export const DEFAULT_SIDEBAR_PREFERENCES: SidebarPreferences = {
  appOrder: [...SIDEBAR_APP_IDS],
  hiddenApps: [],
  shortcuts: [],
  sectionOrder: [...SIDEBAR_BUILTIN_SECTIONS],
  hiddenSections: [],
  hiddenLinks: [],
  customSections: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringList(value: unknown, maxItems = 80): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 120 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= maxItems) break;
  }
  return result;
}

/**
 * Normalizes stored or user-provided sidebar preferences into a safe,
 * deterministic shape with every built-in item present exactly once.
 */
export function normalizeSidebarPreferences(input: unknown): SidebarPreferences {
  const raw = isRecord(input) ? input : {};
  const validApps = new Set<string>(SIDEBAR_APP_IDS);
  const validLinks = new Set<string>(SIDEBAR_BUILTIN_LINKS);
  const builtinSections = new Set<string>(SIDEBAR_BUILTIN_SECTIONS);

  const orderedApps = stringList(raw.appOrder).filter((id): id is SidebarAppId => validApps.has(id));
  const appOrder = [...orderedApps, ...SIDEBAR_APP_IDS.filter((id) => !orderedApps.includes(id))];
  const hiddenApps = stringList(raw.hiddenApps).filter((id): id is SidebarAppId => validApps.has(id));

  const shortcuts: SidebarShortcut[] = [];
  const seenShortcuts = new Set<string>();
  if (Array.isArray(raw.shortcuts)) {
    for (const item of raw.shortcuts) {
      if (!isRecord(item) || typeof item.pageId !== "string") continue;
      const pageId = item.pageId.trim();
      if (!pageId || pageId.length > 100 || seenShortcuts.has(pageId)) continue;
      seenShortcuts.add(pageId);
      const label = typeof item.label === "string" ? item.label.trim().slice(0, 120) : "";
      shortcuts.push({ pageId, ...(label ? { label } : {}) });
      if (shortcuts.length >= 30) break;
    }
  }

  const customSections: SidebarCustomSection[] = [];
  const seenSections = new Set<string>(builtinSections);
  if (Array.isArray(raw.customSections)) {
    for (const item of raw.customSections) {
      if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string") continue;
      const id = item.id.trim();
      const name = item.name.trim().slice(0, 80);
      if (!/^[a-z0-9_-]{1,80}$/.test(id) || !name || seenSections.has(id)) continue;
      seenSections.add(id);
      customSections.push({ id, name, pageIds: stringList(item.pageIds, 50) });
      if (customSections.length >= 20) break;
    }
  }

  const allowedSections = new Set<string>([...SIDEBAR_BUILTIN_SECTIONS, ...customSections.map((item) => item.id)]);
  const orderedSections = stringList(raw.sectionOrder).filter((id) => allowedSections.has(id));
  const sectionOrder = [
    ...orderedSections,
    ...SIDEBAR_BUILTIN_SECTIONS.filter((id) => !orderedSections.includes(id)),
    ...customSections.map((item) => item.id).filter((id) => !orderedSections.includes(id)),
  ];
  const hiddenSections = stringList(raw.hiddenSections).filter((id) => allowedSections.has(id));
  const hiddenLinks = stringList(raw.hiddenLinks).filter((id): id is SidebarBuiltinLinkId => validLinks.has(id));

  return {
    appOrder,
    hiddenApps,
    shortcuts,
    sectionOrder,
    hiddenSections,
    hiddenLinks,
    customSections,
  };
}
