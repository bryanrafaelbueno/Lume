export type DatabaseStructure = "simple" | "tabs";
export type DatabaseModuleId = "header" | "properties" | "discussions" | "content";

export const DATABASE_MODULE_IDS: DatabaseModuleId[] = ["header", "properties", "discussions", "content"];

export interface DatabasePropertySection {
  id: string;
  title: string;
  propertyNames: string[];
}

export interface DatabaseTab {
  id: string;
  title: string;
  modules: DatabaseModuleId[];
}

export interface DatabasePageLayout {
  structure: DatabaseStructure;
  inlineComments: "default" | "minimal";
  pageDiscussions: boolean;
  propertyIcons: boolean;
  fullWidth: boolean;
  databaseTemplates: boolean;
  propertyLabels: boolean;
  headerBacklinks: boolean;
  moduleOrder: DatabaseModuleId[];
  panelPageIds: string[];
  headerProperties: string[];
  hiddenProperties: string[];
  propertyOrder: string[];
  propertySections: DatabasePropertySection[];
  tabs: DatabaseTab[];
}

export const DEFAULT_DATABASE_TABS: DatabaseTab[] = [
  { id: "properties", title: "Properties", modules: ["header", "properties"] },
  { id: "details", title: "Details", modules: ["content", "discussions"] },
];

export const DEFAULT_DATABASE_PAGE_LAYOUT: DatabasePageLayout = {
  structure: "simple",
  inlineComments: "default",
  pageDiscussions: true,
  propertyIcons: false,
  fullWidth: false,
  databaseTemplates: true,
  propertyLabels: true,
  headerBacklinks: true,
  moduleOrder: [...DATABASE_MODULE_IDS],
  panelPageIds: [],
  headerProperties: [],
  hiddenProperties: [],
  propertyOrder: [],
  propertySections: [],
  tabs: DEFAULT_DATABASE_TABS.map((tab) => ({ ...tab, modules: [...tab.modules] })),
};

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0))];
}

function moduleOrder(value: unknown): DatabaseModuleId[] {
  const requested = Array.isArray(value)
    ? value.filter(
        (item): item is DatabaseModuleId =>
          typeof item === "string" && (DATABASE_MODULE_IDS as string[]).includes(item),
      )
    : [];
  const ordered = [...new Set(requested)];
  for (const id of DATABASE_MODULE_IDS) {
    if (!ordered.includes(id)) ordered.push(id);
  }
  return ordered;
}

function propertySections(value: unknown): DatabasePropertySection[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const sections: DatabasePropertySection[] = [];
  value.slice(0, 20).forEach((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const record = raw as Record<string, unknown>;
    let id =
      typeof record.id === "string" && record.id.trim() ? record.id.trim().slice(0, 100) : `section-${index + 1}`;
    while (seen.has(id)) id = `${id}-${index + 1}`;
    seen.add(id);
    const title =
      typeof record.title === "string" && record.title.trim()
        ? record.title.trim().slice(0, 120)
        : `Section ${index + 1}`;
    sections.push({ id, title, propertyNames: stringList(record.propertyNames) });
  });
  return sections;
}

function tabs(value: unknown): DatabaseTab[] {
  if (!Array.isArray(value)) return DEFAULT_DATABASE_TABS.map((tab) => ({ ...tab, modules: [...tab.modules] }));
  const seen = new Set<string>();
  const result: DatabaseTab[] = [];
  value.slice(0, 10).forEach((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const record = raw as Record<string, unknown>;
    let id = typeof record.id === "string" && record.id.trim() ? record.id.trim().slice(0, 100) : `tab-${index + 1}`;
    while (seen.has(id)) id = `${id}-${index + 1}`;
    seen.add(id);
    const title =
      typeof record.title === "string" && record.title.trim() ? record.title.trim().slice(0, 120) : `Tab ${index + 1}`;
    const modules = Array.isArray(record.modules)
      ? [
          ...new Set(
            record.modules.filter(
              (item): item is DatabaseModuleId =>
                typeof item === "string" && (DATABASE_MODULE_IDS as string[]).includes(item),
            ),
          ),
        ]
      : [];
    result.push({ id, title, modules });
  });
  if (result.length === 0) return DEFAULT_DATABASE_TABS.map((tab) => ({ ...tab, modules: [...tab.modules] }));
  return result;
}

export function normalizeDatabasePageLayout(raw: unknown): DatabasePageLayout {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_DATABASE_PAGE_LAYOUT };
  const record = raw as Record<string, unknown>;
  return {
    structure: record.structure === "tabs" ? "tabs" : "simple",
    inlineComments: record.inlineComments === "minimal" ? "minimal" : "default",
    pageDiscussions: record.pageDiscussions !== false,
    propertyIcons: record.propertyIcons === true,
    fullWidth: record.fullWidth === true,
    databaseTemplates: record.databaseTemplates !== false,
    propertyLabels: record.propertyLabels !== false,
    headerBacklinks: record.headerBacklinks !== false,
    moduleOrder: moduleOrder(record.moduleOrder),
    panelPageIds: stringList(record.panelPageIds),
    headerProperties: stringList(record.headerProperties),
    hiddenProperties: stringList(record.hiddenProperties),
    propertyOrder: stringList(record.propertyOrder),
    propertySections: propertySections(record.propertySections),
    tabs: tabs(record.tabs),
  };
}

export function databasePageLayoutFromPage(layout: Record<string, unknown> | undefined): DatabasePageLayout {
  return normalizeDatabasePageLayout(layout?.databasePage);
}
