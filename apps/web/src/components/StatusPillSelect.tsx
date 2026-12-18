import type { CSSProperties } from "react";

const SELECT_COLORS = new Set([
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
  "default",
]);

export interface NormalizedSelectOption {
  value: string;
  color?: string;
}

export function normalizeSelectOptions(options: unknown): NormalizedSelectOption[] {
  if (!Array.isArray(options)) return [];
  const seen = new Set<string>();
  const result: NormalizedSelectOption[] = [];
  for (const option of options) {
    let value = "";
    let color: string | undefined;
    if (typeof option === "string") value = option;
    else if (option && typeof option === "object") {
      const record = option as Record<string, unknown>;
      value = String(record.value ?? record.name ?? record.label ?? "").trim();
      if (typeof record.color === "string") color = record.color.trim().toLowerCase();
    }
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(color ? { value, color } : { value });
  }
  return result;
}

export function optionColor(options: unknown, value: string): string | undefined {
  return normalizeSelectOptions(options).find((option) => option.value === value)?.color;
}

export function parseSelectOptionInput(input: string): Array<string | { name: string; color: string }> {
  return input
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const index = item.lastIndexOf(":");
      if (index > 0) {
        const name = item.slice(0, index).trim();
        const color = item
          .slice(index + 1)
          .trim()
          .toLowerCase();
        if (name && SELECT_COLORS.has(color)) return { name, color: color === "default" ? "gray" : color };
      }
      return item;
    });
}

export function statusTone(value: string, color?: string): string {
  if (color) {
    const normalizedColor = color.trim().toLowerCase();
    if (normalizedColor === "default") return "gray";
    if (SELECT_COLORS.has(normalizedColor)) return normalizedColor;
  }
  const normalized = value.toLowerCase();
  if (
    /(done|complete|conclu|atingiu|atingido|aprovad|paid|pago|active|ativo|success|concluído|meta)/.test(normalized)
  ) {
    return "green";
  }
  if (/(progress|doing|andamento|em progresso|in progress)/.test(normalized)) {
    return "blue";
  }
  if (/(review|análise|analise|pending|pendente|warning|atenção|atencao)/.test(normalized)) {
    return "yellow";
  }
  if (
    /(not started|não iniciou|nao iniciou|não iniciada|nao iniciada|to-do|todo|to do|backlog|blocked|bloquead|error|erro|atrasad|late|urgent|failed)/.test(
      normalized,
    )
  ) {
    return "red";
  }
  if (/(blue|info|novo|new|em andamento)/.test(normalized)) return "blue";
  if (/(purple|roxo|design)/.test(normalized)) return "purple";
  if (/(pink|rosa|rose)/.test(normalized)) return "pink";
  if (/(orange|laranja)/.test(normalized)) return "orange";
  if (/(brown|marrom)/.test(normalized)) return "brown";
  return "gray";
}

function toneStyle(value: string, color?: string): CSSProperties {
  return { "--status-tone": statusTone(value, color) } as CSSProperties;
}

export function StatusPill(props: { value: string; className?: string; color?: string }) {
  const value = props.value || "-";
  const tone = statusTone(props.value, props.color);
  return (
    <span
      className={`status-pill status-tone-${tone}${props.className ? ` ${props.className}` : ""}`}
      style={toneStyle(props.value, props.color)}
    >
      {value}
    </span>
  );
}

export function StatusPillSelect(props: {
  value: string;
  options: unknown;
  onChange: (value: string | null) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const normalized = normalizeSelectOptions(props.options);
  const values = [...new Set([...(props.value ? [props.value] : []), ...normalized.map((option) => option.value)])];
  const color = normalized.find((option) => option.value === props.value)?.color;
  const tone = statusTone(props.value, color);
  return (
    <span className={`status-select-wrap status-tone-${tone}`} style={toneStyle(props.value, color)}>
      <StatusPill value={props.value} color={color} />
      <select
        className="status-select-native"
        aria-label={props.ariaLabel}
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value || null)}
      >
        <option value="">-</option>
        {values.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </span>
  );
}
