import type { PropertyDef } from "../types";
import { formatNumberWithPreference, type NumberFormatPreference } from "../userPreferences";

export const FORMULA_BAR_COLORS = ["green", "blue", "yellow", "red", "purple", "pink", "gray"] as const;
export type FormulaBarColor = (typeof FORMULA_BAR_COLORS)[number];

export interface FormulaDisplaySettings {
  isProgress: boolean;
  maxValue: number;
  showValue: boolean;
  color?: FormulaBarColor;
  numberFormat: "number" | "percent";
  precision?: number;
}

function parsePrecision(raw: unknown): number | undefined {
  const numeric =
    typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : Number.NaN;
  if (!Number.isFinite(numeric)) return undefined;
  return Math.max(0, Math.min(12, Math.round(numeric)));
}

export function formulaDisplaySettings(property: PropertyDef): FormulaDisplaySettings {
  const config = property.config ?? {};
  const isProgress = config.display === "progress";
  const numberFormat = config.numberFormat === "percent" ? "percent" : "number";
  const precision = parsePrecision(config.precision);
  const rawMax =
    typeof config.maxValue === "number"
      ? config.maxValue
      : typeof config.maxValue === "string" && config.maxValue.trim() !== ""
        ? Number(config.maxValue)
        : Number.NaN;
  const maxValue = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : isProgress && numberFormat === "percent" ? 1 : 100;
  const color =
    typeof config.color === "string" && (FORMULA_BAR_COLORS as readonly string[]).includes(config.color)
      ? (config.color as FormulaBarColor)
      : undefined;
  return {
    isProgress,
    maxValue,
    showValue: config.showValue !== false,
    color,
    numberFormat,
    precision,
  };
}

function formatNumberValue(
  value: number,
  precision?: number,
  numberFormat: NumberFormatPreference = "default",
): string {
  return formatNumberWithPreference(value, numberFormat, precision);
}

export function readableValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value))
    return value
      .map((item) => readableValue(item))
      .filter(Boolean)
      .join(", ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.error) return `#${String(record.code ?? "ERROR")}`;
    if (record.start) return String(record.start) + (record.end ? ` - ${String(record.end)}` : "");
    if (record.title) return String(record.title);
    if (record.name) return String(record.name);
    if (record.kind === "person") return String(record.name ?? record.email ?? record.id ?? "");
    if (record.id) return String(record.id);
    return JSON.stringify(value);
  }
  return String(value);
}

export function formatFormulaValue(
  property: PropertyDef,
  value: unknown,
  numberFormat: NumberFormatPreference = "default",
): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && !Array.isArray(value) && (value as { error?: unknown }).error) {
    return readableValue(value);
  }
  if (
    typeof value === "number" ||
    (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
  ) {
    const numeric = typeof value === "number" ? value : Number(value);
    const settings = formulaDisplaySettings(property);
    if (settings.numberFormat === "percent") {
      return `${formatNumberValue(numeric * 100, settings.precision ?? 0, numberFormat)}%`;
    }
    if (settings.isProgress && settings.maxValue === 100) {
      return `${formatNumberValue(numeric, settings.precision ?? 0, numberFormat)}%`;
    }
    return formatNumberValue(numeric, settings.precision, numberFormat);
  }
  return readableValue(value);
}

export function progressColorValue(color?: FormulaBarColor): string {
  switch (color) {
    case "green":
      return "var(--color-success-fg)";
    case "blue":
      return "var(--color-accent-default)";
    case "yellow":
      return "var(--color-warning-fg)";
    case "red":
      return "var(--color-danger-fg)";
    case "purple":
      return "#a78bfa";
    case "pink":
      return "#f472b6";
    case "gray":
      return "var(--color-text-secondary)";
    default:
      return "var(--color-accent-default)";
  }
}

export function FormulaProgressCell(props: { property: PropertyDef; value: unknown; ariaLabel: string }) {
  const settings = formulaDisplaySettings(props.property);
  const numeric =
    typeof props.value === "number"
      ? props.value
      : typeof props.value === "string" && props.value.trim() !== ""
        ? Number(props.value)
        : Number.NaN;
  if (!Number.isFinite(numeric)) {
    const text = formatFormulaValue(props.property, props.value);
    return <span>{text || <span className="muted">-</span>}</span>;
  }
  const percent = Math.max(0, Math.min(100, (numeric / settings.maxValue) * 100));
  const text = formatFormulaValue(props.property, props.value);
  return (
    <div className={`cell-progress${settings.showValue ? "" : " no-value"}`} title={text || `${Math.round(percent)}%`}>
      <div
        className="cell-progress-track"
        role="progressbar"
        aria-label={props.ariaLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        aria-valuetext={text || `${Math.round(percent)}%`}
      >
        <div
          className="cell-progress-fill"
          style={{ width: `${percent}%`, background: progressColorValue(settings.color) }}
        />
      </div>
      {settings.showValue ? <span className="small cell-progress-value">{text}</span> : null}
    </div>
  );
}
