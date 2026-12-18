import type { CSSProperties } from "react";

export function statusTone(value: string): string {
  const normalized = value.toLowerCase();
  if (/(done|complete|conclu|feito|feita|aprovad|paid|pago|active|ativo|success|concluído)/.test(normalized)) {
    return "green";
  }
  if (/(progress|doing|andamento|review|análise|analise|pending|pendente|warning|atenção|atencao)/.test(normalized)) {
    return "yellow";
  }
  if (
    /(not started|não iniciou|nao iniciou|todo|to do|backlog|blocked|bloquead|error|erro|atrasad|late|urgent|failed)/.test(
      normalized,
    )
  ) {
    return "red";
  }
  if (/(blue|info|novo|new)/.test(normalized)) return "blue";
  if (/(purple|roxo|design)/.test(normalized)) return "purple";
  if (/(pink|rosa|rose)/.test(normalized)) return "pink";
  return "gray";
}

function toneStyle(value: string): CSSProperties {
  return { "--status-tone": statusTone(value) } as CSSProperties;
}

export function StatusPill(props: { value: string; className?: string }) {
  const value = props.value || "-";
  return (
    <span
      className={`status-pill status-tone-${statusTone(props.value)}${props.className ? ` ${props.className}` : ""}`}
      style={toneStyle(props.value)}
    >
      {value}
    </span>
  );
}

export function StatusPillSelect(props: {
  value: string;
  options: string[];
  onChange: (value: string | null) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const options = [...new Set([...(props.value ? [props.value] : []), ...props.options])];
  return (
    <span className={`status-select-wrap status-tone-${statusTone(props.value)}`} style={toneStyle(props.value)}>
      <StatusPill value={props.value} />
      <select
        className="status-select-native"
        aria-label={props.ariaLabel}
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value || null)}
      >
        <option value="">-</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </span>
  );
}
