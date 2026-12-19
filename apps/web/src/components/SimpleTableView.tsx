import type { CSSProperties } from "react";
import type { Block } from "../types";

export const SIMPLE_TABLE_DEFAULT_COLUMN_WIDTH = 180;
export const SIMPLE_TABLE_MIN_COLUMN_WIDTH = 80;
export const SIMPLE_TABLE_MAX_COLUMN_WIDTH = 640;

export function simpleTableRows(block: Block): string[][] {
  if (!Array.isArray(block.content.rows)) return [];
  return (block.content.rows as unknown[])
    .filter((row): row is unknown[] => Array.isArray(row))
    .map((row) => row.map((cell) => String(cell ?? "")));
}

export function simpleTableColumnCount(rows: readonly string[][]): number {
  return Math.max(1, ...rows.map((row) => row.length));
}

export function clampSimpleTableColumnWidth(value: number): number {
  return Math.min(SIMPLE_TABLE_MAX_COLUMN_WIDTH, Math.max(SIMPLE_TABLE_MIN_COLUMN_WIDTH, Math.round(value)));
}

export function simpleTableColumnWidths(raw: unknown, columnCount: number): number[] {
  const values = Array.isArray(raw) ? raw : [];
  return Array.from({ length: columnCount }, (_, index) => {
    const value = values[index];
    const numeric = typeof value === "number" ? value : Number(value);
    return Number.isFinite(numeric) && numeric > 0
      ? clampSimpleTableColumnWidth(numeric)
      : SIMPLE_TABLE_DEFAULT_COLUMN_WIDTH;
  });
}

/** Read-only semantic table used on public pages and in the public collaborative editor. */
export function SimpleTableDisplay(props: { block: Block; style?: CSSProperties }) {
  const rawRows = simpleTableRows(props.block);
  const columnCount = simpleTableColumnCount(rawRows);
  const rows = (rawRows.length > 0 ? rawRows : [Array.from({ length: 2 }, () => "")]).map((row) =>
    Array.from({ length: columnCount }, (_, index) => row[index] ?? ""),
  );
  const widths = simpleTableColumnWidths(props.block.content.columnWidths, columnCount);
  const headerRow = props.block.content.headerRow !== false;
  const headerColumn = props.block.content.headerColumn === true;
  const totalWidth = widths.reduce((sum, width) => sum + width, 0);
  return (
    <div className="simple-table-block public-simple-table" style={props.style}>
      <div className="table-scroll">
        <table className="block-table simple-table-grid" style={{ tableLayout: "fixed", width: `${totalWidth}px` }}>
          <colgroup>
            {widths.map((width, index) => (
              <col key={index} style={{ width }} />
            ))}
          </colgroup>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, colIndex) => {
                  const isHeader = (headerRow && rowIndex === 0) || (headerColumn && colIndex === 0);
                  const CellTag = isHeader ? "th" : "td";
                  const scope =
                    headerRow && rowIndex === 0 ? "col" : headerColumn && colIndex === 0 ? "row" : undefined;
                  return (
                    <CellTag key={colIndex} scope={scope} className="simple-table-cell">
                      {cell}
                    </CellTag>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
