import { describe, expect, it } from "vitest";
import { DEFAULT_SIDEBAR_PREFERENCES, normalizeSidebarPreferences } from "../src/sidebar";

describe("sidebar preferences", () => {
  it("normalizes defaults, duplicates, invalid ids and stale ordering", () => {
    expect(normalizeSidebarPreferences(undefined)).toEqual(DEFAULT_SIDEBAR_PREFERENCES);
    const normalized = normalizeSidebarPreferences({
      appOrder: ["ai", "inbox", "ai", "unknown"],
      hiddenApps: ["calendar", "calendar", "unknown"],
      shortcuts: [
        { pageId: "pg_1", label: "  Study plan  " },
        { pageId: "pg_1", label: "Duplicate" },
        { pageId: "pg_2" },
        { pageId: "" },
      ],
      sectionOrder: ["administration", "custom_study", "missing"],
      hiddenSections: ["productivity", "missing"],
      hiddenLinks: ["trash", "trash", "unknown"],
      customSections: [
        { id: "custom_study", name: "Study", pageIds: ["pg_1", "pg_1", "pg_2"] },
        { id: "custom_study", name: "Duplicate" },
        { id: "Bad Id", name: "Invalid" },
        { id: "custom_empty", name: "  Empty section  " },
      ],
    });
    expect(normalized.appOrder).toEqual(["ai", "inbox", "calendar", "mail"]);
    expect(normalized.hiddenApps).toEqual(["calendar"]);
    expect(normalized.shortcuts).toEqual([{ pageId: "pg_1", label: "Study plan" }, { pageId: "pg_2" }]);
    expect(normalized.sectionOrder).toEqual([
      "administration",
      "custom_study",
      "private",
      "productivity",
      "custom_empty",
    ]);
    expect(normalized.hiddenSections).toEqual(["productivity"]);
    expect(normalized.hiddenLinks).toEqual(["trash"]);
    expect(normalized.customSections).toEqual([
      { id: "custom_study", name: "Study", pageIds: ["pg_1", "pg_2"] },
      { id: "custom_empty", name: "Empty section", pageIds: [] },
    ]);
  });
});
