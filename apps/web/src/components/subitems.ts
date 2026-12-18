import type { RecordRow } from "../types";

export type SubitemDisplayMode = "nested" | "flattened";

export interface OrderedSubitemRow {
  record: RecordRow;
  depth: number;
  hasChildren: boolean;
}

export function readSubitemDisplayMode(config?: Record<string, unknown> | null): SubitemDisplayMode {
  return config?.subitemDisplayMode === "flattened" ? "flattened" : "nested";
}

/** Orders records so sub-items render under their parent with stable depth and collapse state. */
export function arrangeSubitemRows(
  records: RecordRow[],
  displayMode: SubitemDisplayMode,
  collapsed: ReadonlySet<string>,
): OrderedSubitemRow[] {
  if (displayMode === "flattened") {
    return records.map((record) => ({ record, depth: 0, hasChildren: false }));
  }
  const ids = new Set(records.map((record) => record.id));
  const childrenByParent = new Map<string, RecordRow[]>();
  const roots: RecordRow[] = [];
  for (const record of records) {
    const parentId =
      record.parentRecordId && record.parentRecordId !== record.id && ids.has(record.parentRecordId)
        ? record.parentRecordId
        : null;
    if (parentId) {
      const list = childrenByParent.get(parentId) ?? [];
      list.push(record);
      childrenByParent.set(parentId, list);
    } else {
      roots.push(record);
    }
  }
  const rows: OrderedSubitemRow[] = [];
  const visited = new Set<string>();
  const markHidden = (record: RecordRow): void => {
    for (const child of childrenByParent.get(record.id) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      markHidden(child);
    }
  };
  const visit = (record: RecordRow, depth: number): void => {
    if (visited.has(record.id)) return;
    visited.add(record.id);
    const children = childrenByParent.get(record.id) ?? [];
    rows.push({ record, depth, hasChildren: children.length > 0 });
    if (children.length === 0) return;
    if (collapsed.has(record.id)) {
      markHidden(record);
      return;
    }
    for (const child of children) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);
  for (const record of records) {
    if (!visited.has(record.id)) visit(record, 0);
  }
  return rows;
}
