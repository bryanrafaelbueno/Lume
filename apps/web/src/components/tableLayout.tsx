import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import type { PropertyDef } from "../types";

const DEFAULT_COLUMN_WIDTH = 160;
const MIN_COLUMN_WIDTH = 80;
const MAX_COLUMN_WIDTH = 640;

function widthsFromConfig(config: Record<string, unknown> | undefined): Record<string, number> {
  const raw = config?.columnWidths;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, number> = {};
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    const width = Number(value);
    if (Number.isFinite(width) && width >= MIN_COLUMN_WIDTH && width <= MAX_COLUMN_WIDTH) {
      result[name] = Math.round(width);
    }
  }
  return result;
}

export function useColumnLayout(options: {
  properties: PropertyDef[];
  viewConfig: Record<string, unknown>;
  canEdit: boolean;
  onUpdate?: (patch: Record<string, unknown>) => void | Promise<void>;
  extraColumnsWidth?: number;
}) {
  const [widths, setWidths] = useState<Record<string, number>>(() => widthsFromConfig(options.viewConfig));
  const widthsRef = useRef(widths);
  widthsRef.current = widths;
  const [frozenColumn, setFrozenColumn] = useState<string>(() =>
    typeof options.viewConfig?.frozenColumn === "string" ? options.viewConfig.frozenColumn : "",
  );
  const [wrapText, setWrapText] = useState(() => options.viewConfig?.wrapText === true);
  const [menuProperty, setMenuProperty] = useState<string | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const resizingRef = useRef<{ property: string; startX: number; startWidth: number; lastWidth: number } | null>(null);
  const configKey = JSON.stringify({
    columnWidths: options.viewConfig?.columnWidths ?? null,
    frozenColumn: options.viewConfig?.frozenColumn ?? null,
    wrapText: options.viewConfig?.wrapText === true,
  });

  useEffect(() => {
    const parsed = JSON.parse(configKey) as {
      columnWidths?: Record<string, unknown> | null;
      frozenColumn?: unknown;
      wrapText?: unknown;
    };
    const nextWidths = widthsFromConfig({ columnWidths: parsed.columnWidths ?? undefined });
    setWidths(nextWidths);
    widthsRef.current = nextWidths;
    setFrozenColumn(typeof parsed.frozenColumn === "string" ? parsed.frozenColumn : "");
    setWrapText(parsed.wrapText === true);
  }, [configKey]);

  useEffect(() => {
    if (!menuProperty) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (target?.closest?.(".db-col-menu") || target?.closest?.(".db-col-menu-btn")) return;
      setMenuProperty(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuProperty(null);
    };
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuProperty]);

  function startResize(event: ReactPointerEvent<HTMLSpanElement>, property: PropertyDef) {
    if (!options.canEdit) return;
    event.preventDefault();
    event.stopPropagation();
    const header = event.currentTarget.closest("th");
    const measured = header?.getBoundingClientRect().width ?? DEFAULT_COLUMN_WIDTH;
    const startWidth = widthsRef.current[property.name] ?? Math.round(measured) ?? DEFAULT_COLUMN_WIDTH;
    resizingRef.current = { property: property.name, startX: event.clientX, startWidth, lastWidth: startWidth };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    document.body.classList.add("is-resizing-column");
  }

  function moveResize(event: ReactPointerEvent<HTMLSpanElement>) {
    const state = resizingRef.current;
    if (!state) return;
    const next = Math.max(
      MIN_COLUMN_WIDTH,
      Math.min(MAX_COLUMN_WIDTH, Math.round(state.startWidth + event.clientX - state.startX)),
    );
    state.lastWidth = next;
    if (widthsRef.current[state.property] === next) return;
    const updated = { ...widthsRef.current, [state.property]: next };
    widthsRef.current = updated;
    setWidths(updated);
  }

  function finishResize(event?: ReactPointerEvent<HTMLSpanElement>) {
    const state = resizingRef.current;
    if (!state) return;
    resizingRef.current = null;
    document.body.classList.remove("is-resizing-column");
    if (event) event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (state.lastWidth !== state.startWidth) {
      void options.onUpdate?.({ columnWidths: { ...widthsRef.current } });
    }
  }

  async function toggleFreeze(property: PropertyDef) {
    if (!options.canEdit) return;
    const nextFrozen = frozenColumn === property.name ? "" : property.name;
    let nextWidths = { ...widthsRef.current };
    if (nextFrozen) {
      const targetIndex = options.properties.findIndex((item) => item.name === property.name);
      const headers = [...(tableRef.current?.querySelectorAll("thead th") ?? [])];
      for (let index = 0; index <= targetIndex; index += 1) {
        const item = options.properties[index];
        if (!item || nextWidths[item.name]) continue;
        const measured = headers[index]?.getBoundingClientRect().width ?? 0;
        if (measured > 0) nextWidths[item.name] = Math.round(measured);
      }
      if (Object.keys(nextWidths).length !== Object.keys(widthsRef.current).length) {
        widthsRef.current = nextWidths;
        setWidths(nextWidths);
      }
      nextWidths = { ...widthsRef.current };
    }
    setFrozenColumn(nextFrozen);
    setMenuProperty(null);
    await options.onUpdate?.({
      frozenColumn: nextFrozen || null,
      ...(nextFrozen ? { columnWidths: nextWidths } : {}),
    });
  }

  async function toggleWrapText() {
    if (!options.canEdit) return;
    const next = !wrapText;
    setWrapText(next);
    setMenuProperty(null);
    await options.onUpdate?.({ wrapText: next });
  }

  function resetWidth(property: PropertyDef) {
    if (!options.canEdit) return;
    const next = { ...widthsRef.current };
    const frozenIndex = options.properties.findIndex((item) => item.name === frozenColumn);
    const propertyIndex = options.properties.findIndex((item) => item.name === property.name);
    if (frozenIndex >= 0 && propertyIndex >= 0 && propertyIndex <= frozenIndex) {
      next[property.name] = DEFAULT_COLUMN_WIDTH;
    } else {
      delete next[property.name];
    }
    widthsRef.current = next;
    setWidths(next);
    setMenuProperty(null);
    void options.onUpdate?.({ columnWidths: next });
  }

  function resizeWithKeyboard(event: ReactKeyboardEvent<HTMLSpanElement>, property: PropertyDef) {
    if (!options.canEdit) return;
    let delta: number | null = null;
    if (event.key === "ArrowLeft") delta = -10;
    else if (event.key === "ArrowRight") delta = 10;
    else if (event.key === "Home") delta = MIN_COLUMN_WIDTH;
    else if (event.key === "End") delta = MAX_COLUMN_WIDTH;
    if (delta === null) return;
    event.preventDefault();
    event.stopPropagation();
    const header = event.currentTarget.closest("th");
    const measured = Math.round(header?.getBoundingClientRect().width ?? DEFAULT_COLUMN_WIDTH);
    const current = widthsRef.current[property.name] ?? measured;
    const target = event.key === "Home" || event.key === "End" ? delta : current + delta;
    const next = Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, Math.round(target)));
    if (next === widthsRef.current[property.name]) return;
    const updated = { ...widthsRef.current, [property.name]: next };
    widthsRef.current = updated;
    setWidths(updated);
    void options.onUpdate?.({ columnWidths: updated });
  }

  function resizeHandleProps(property: PropertyDef) {
    return {
      role: "separator" as const,
      tabIndex: 0,
      "aria-orientation": "vertical" as const,
      "aria-label": `Resize column ${property.name}`,
      "aria-valuemin": MIN_COLUMN_WIDTH,
      "aria-valuemax": MAX_COLUMN_WIDTH,
      "aria-valuenow": widths[property.name] ?? DEFAULT_COLUMN_WIDTH,
      title: "Drag or use arrow keys to resize column",
      onKeyDown: (event: ReactKeyboardEvent<HTMLSpanElement>) => resizeWithKeyboard(event, property),
      onPointerDown: (event: ReactPointerEvent<HTMLSpanElement>) => startResize(event, property),
      onPointerMove: (event: ReactPointerEvent<HTMLSpanElement>) => moveResize(event),
      onPointerUp: (event: ReactPointerEvent<HTMLSpanElement>) => finishResize(event),
      onPointerCancel: (event: ReactPointerEvent<HTMLSpanElement>) => finishResize(event),
    };
  }

  const frozenIndex = frozenColumn ? options.properties.findIndex((property) => property.name === frozenColumn) : -1;
  const frozenCount = frozenIndex >= 0 ? Math.min(frozenIndex + 1, 12) : 0;
  const styleVars: Record<string, string> = {};
  let left = 0;
  for (let index = 0; index <= frozenIndex; index += 1) {
    const property = options.properties[index];
    if (!property) break;
    styleVars[`--freeze-left-${index + 1}`] = `${left}px`;
    left += widths[property.name] ?? DEFAULT_COLUMN_WIDTH;
  }
  const hasWidths = Object.keys(widths).length > 0;
  if (hasWidths) {
    const cellsWidth = options.properties.reduce(
      (total, property) => total + (widths[property.name] ?? DEFAULT_COLUMN_WIDTH),
      0,
    );
    styleVars.minWidth = `${cellsWidth + (options.extraColumnsWidth ?? 0)}px`;
  }
  const tableClass = [
    hasWidths ? "has-custom-widths" : "",
    frozenCount > 0 ? `has-frozen-columns freeze-cols-${frozenCount}` : "",
    wrapText ? "wrap-text" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const tableStyle = styleVars as CSSProperties;

  return {
    tableRef: tableRef as RefObject<HTMLTableElement | null>,
    widths,
    frozenColumn,
    frozenCount,
    tableClass,
    tableStyle,
    hasWidths,
    menuProperty,
    toggleColumnMenu: (name: string) => setMenuProperty((current) => (current === name ? null : name)),
    closeColumnMenu: () => setMenuProperty(null),
    toggleFreeze,
    toggleWrapText,
    wrapText,
    resetWidth,
    resizeHandleProps,
    columnWidth: (name: string) => widths[name],
    isFrozen: (name: string) => frozenCount > 0 && options.properties.findIndex((p) => p.name === name) < frozenCount,
  };
}
