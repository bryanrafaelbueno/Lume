export type DatabaseStructure = "simple" | "tabs";

export interface DatabasePageLayout {
  structure: DatabaseStructure;
  inlineComments: "default" | "minimal";
  pageDiscussions: boolean;
  propertyIcons: boolean;
  fullWidth: boolean;
  databaseTemplates: boolean;
  propertyLabels: boolean;
  headerProperties: string[];
  hiddenProperties: string[];
  propertyOrder: string[];
}

export const DEFAULT_DATABASE_PAGE_LAYOUT: DatabasePageLayout = {
  structure: "simple",
  inlineComments: "default",
  pageDiscussions: true,
  propertyIcons: false,
  fullWidth: false,
  databaseTemplates: true,
  propertyLabels: true,
  headerProperties: [],
  hiddenProperties: [],
  propertyOrder: [],
};

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0))];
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
    headerProperties: stringList(record.headerProperties),
    hiddenProperties: stringList(record.hiddenProperties),
    propertyOrder: stringList(record.propertyOrder),
  };
}

export function databasePageLayoutFromPage(layout: Record<string, unknown> | undefined): DatabasePageLayout {
  return normalizeDatabasePageLayout(layout?.databasePage);
}
