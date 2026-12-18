import { useRef, useState } from "react";
import { Icon } from "./Icon";

const FORMULA_GROUPS: ReadonlyArray<{ label: string; functions: readonly string[] }> = [
  {
    label: "Logic",
    functions: ["if", "ifs", "and", "or", "equal", "unequal", "empty", "let", "lets"],
  },
  {
    label: "Text",
    functions: [
      "length",
      "substring",
      "contains",
      "test",
      "match",
      "replace",
      "replaceAll",
      "lower",
      "upper",
      "repeat",
      "padStart",
      "padEnd",
      "link",
      "style",
      "unstyle",
      "format",
      "trim",
      "startsWith",
      "endsWith",
      "indexOf",
    ],
  },
  {
    label: "Numbers",
    functions: [
      "add",
      "subtract",
      "multiply",
      "divide",
      "mod",
      "pow",
      "min",
      "max",
      "sum",
      "median",
      "mean",
      "average",
      "abs",
      "round",
      "ceil",
      "floor",
      "sqrt",
      "cbrt",
      "exp",
      "ln",
      "log10",
      "log2",
      "sign",
      "pi",
      "e",
      "toNumber",
      "formatNumber",
    ],
  },
  {
    label: "Dates",
    functions: [
      "now",
      "today",
      "minute",
      "hour",
      "day",
      "date",
      "week",
      "month",
      "year",
      "dateAdd",
      "dateSubtract",
      "dateBetween",
      "dateRange",
      "dateStart",
      "dateEnd",
      "timestamp",
      "fromTimestamp",
      "formatDate",
      "dateFormat",
      "parseDate",
      "inTimeZone",
    ],
  },
  {
    label: "Lists",
    functions: [
      "at",
      "first",
      "last",
      "slice",
      "concat",
      "sort",
      "reverse",
      "join",
      "split",
      "unique",
      "count",
      "includes",
      "find",
      "findIndex",
      "filter",
      "some",
      "every",
      "map",
      "flat",
      "splice",
    ],
  },
  {
    label: "People and pages",
    functions: ["name", "email", "id"],
  },
  {
    label: "Conversions",
    functions: ["toText", "toBoolean", "isError", "regexTest"],
  },
];

export function FormulaEditor(props: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  rows?: number;
  compact?: boolean;
  properties?: Array<{ name: string; type?: string }>;
}) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [query, setQuery] = useState("");

  function insertFunction(name: string) {
    const input = inputRef.current;
    const start = input?.selectionStart ?? props.value.length;
    const end = input?.selectionEnd ?? start;
    const snippet = `${name}(`;
    const next = `${props.value.slice(0, start)}${snippet}${props.value.slice(end)}`;
    props.onChange(next);
    window.requestAnimationFrame(() => {
      const element = inputRef.current;
      if (!element) return;
      const position = start + snippet.length;
      element.focus();
      element.setSelectionRange(position, position);
    });
  }

  function insertProperty(name: string) {
    const input = inputRef.current;
    const start = input?.selectionStart ?? props.value.length;
    const end = input?.selectionEnd ?? start;
    const snippet = `prop(${JSON.stringify(name)})`;
    const next = `${props.value.slice(0, start)}${snippet}${props.value.slice(end)}`;
    props.onChange(next);
    window.requestAnimationFrame(() => {
      const element = inputRef.current;
      if (!element) return;
      const position = start + snippet.length;
      element.focus();
      element.setSelectionRange(position, position);
    });
  }

  const normalized = query.trim().toLowerCase();
  const filteredProperties = (props.properties ?? []).filter(
    (property) => !normalized || property.name.toLowerCase().includes(normalized),
  );
  const filteredGroups = FORMULA_GROUPS.map((group) => ({
    label: group.label,
    functions: group.functions.filter((name) => !normalized || name.toLowerCase().includes(normalized)),
  })).filter((group) => group.functions.length > 0);

  return (
    <div className={`formula-editor${props.compact ? " formula-editor-compact" : ""}`}>
      <textarea
        ref={inputRef}
        id={props.id}
        className="textarea formula-expression-input"
        rows={props.rows ?? 2}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        aria-label={props.ariaLabel}
        placeholder={props.placeholder ?? 'prop("Budget") * 1.1'}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
      <div className="formula-editor-toolbar">
        <span className="small">Write Notion-compatible formulas. Use prop(&quot;Name&quot;) to read properties.</span>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          aria-expanded={helpOpen}
          onClick={() => setHelpOpen((open) => !open)}
        >
          <Icon name="sigma" size={14} /> Functions
        </button>
      </div>
      {helpOpen ? (
        <div className="formula-reference-panel">
          <div className="formula-reference-search">
            <Icon name="search" size={14} />
            <input
              className="input input-sm"
              aria-label="Search formula functions"
              placeholder="Search functions…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {filteredGroups.length === 0 && filteredProperties.length === 0 ? (
            <p className="small muted">No formula functions or properties match this search.</p>
          ) : (
            <div className="formula-reference-groups">
              {filteredProperties.length > 0 ? (
                <div className="formula-reference-group">
                  <span className="formula-reference-label">Properties</span>
                  <div className="formula-reference-chips">
                    {filteredProperties.map((property) => (
                      <button
                        key={property.name}
                        type="button"
                        className="formula-function-chip"
                        title={`Insert prop("${property.name}")`}
                        onClick={() => insertProperty(property.name)}
                      >
                        {property.name}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {filteredGroups.map((group) => (
                <div key={group.label} className="formula-reference-group">
                  <span className="formula-reference-label">{group.label}</span>
                  <div className="formula-reference-chips">
                    {group.functions.map((name) => (
                      <button
                        key={name}
                        type="button"
                        className="formula-function-chip"
                        title={`Insert ${name}()`}
                        onClick={() => insertFunction(name)}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
