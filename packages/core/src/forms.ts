export interface FormLogicRule {
  when: string;
  equals: string;
  show: string;
}

export interface FormLogicField {
  name: string;
  type: string;
}

export const FORM_LOGIC_SOURCE_TYPES = ["select", "status", "multi_select", "checkbox"] as const;

export function sanitizeFormLogic(input: unknown): FormLogicRule[] {
  if (!Array.isArray(input)) return [];
  const rules: FormLogicRule[] = [];
  for (const raw of input.slice(0, 50)) {
    if (!raw || typeof raw !== "object") continue;
    const rule = raw as Record<string, unknown>;
    if (typeof rule.when !== "string" || typeof rule.equals !== "string" || typeof rule.show !== "string") {
      continue;
    }
    const when = rule.when.trim();
    const equals = rule.equals.trim();
    const show = rule.show.trim();
    if (!when || !equals || !show || when === show) continue;
    if (rules.some((item) => item.when === when && item.equals === equals && item.show === show)) continue;
    rules.push({ when, equals, show });
  }
  return rules;
}

export function validateFormLogicRules(
  input: unknown,
  fields: ReadonlyArray<FormLogicField>,
  displayedFields?: ReadonlySet<string>,
): string | null {
  if (input === undefined) return null;
  if (!Array.isArray(input)) return "Form logic must be a list";
  if (input.length > 50) return "Form supports up to 50 conditional rules";
  const fieldMap = new Map(fields.map((field) => [field.name, field]));
  const edges = new Map<string, string[]>();
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return "Invalid form condition";
    const rule = raw as Record<string, unknown>;
    if (typeof rule.when !== "string" || typeof rule.equals !== "string" || typeof rule.show !== "string") {
      return "Invalid form condition";
    }
    const when = rule.when.trim();
    const equals = rule.equals.trim();
    const show = rule.show.trim();
    if (!when || !equals || !show) return "Form condition requires a question, answer and follow-up question";
    if (when === show) return "A form condition cannot show its own question";
    const source = fieldMap.get(when);
    if (!source) return `Form condition references a nonexistent question: ${when}`;
    if (!(FORM_LOGIC_SOURCE_TYPES as readonly string[]).includes(source.type)) {
      return `Form condition question must be multiple choice, multi-select or checkbox: ${when}`;
    }
    if (!fieldMap.has(show)) return `Form condition references a nonexistent follow-up question: ${show}`;
    if (displayedFields && (!displayedFields.has(when) || !displayedFields.has(show))) {
      return `Form condition question is not displayed on the form: ${!displayedFields.has(when) ? when : show}`;
    }
    const next = edges.get(when) ?? [];
    next.push(show);
    edges.set(when, next);
  }
  const state = new Map<string, 0 | 1 | 2>();
  const visit = (name: string): boolean => {
    const current = state.get(name) ?? 0;
    if (current === 1) return false;
    if (current === 2) return true;
    state.set(name, 1);
    for (const next of edges.get(name) ?? []) {
      if (!visit(next)) return false;
    }
    state.set(name, 2);
    return true;
  };
  for (const name of edges.keys()) {
    if (!visit(name)) return "Form logic cannot contain circular conditions";
  }
  return null;
}

export function formValueText(type: string, value: unknown): string {
  if (type === "checkbox") {
    return value === true || value === "true" || value === "yes" || value === "1" ? "true" : "false";
  }
  if (type === "multi_select") {
    if (Array.isArray(value)) return value.map(String).join(",");
    return typeof value === "string" ? value : "";
  }
  if (value === null || value === undefined) return "";
  return String(value);
}

/**
 * Returns the names of fields visible for the supplied values. Fields with no incoming rule are
 * always visible; fields with incoming rules are visible when at least one rule matches its
 * (visible) source value. Rules form an acyclic graph validated on save.
 */
export function visibleFormFieldNames(
  fields: ReadonlyArray<FormLogicField>,
  logic: unknown,
  values: Record<string, unknown>,
): string[] {
  const rules = sanitizeFormLogic(logic);
  const byName = new Map(fields.map((field) => [field.name, field]));
  const incoming = new Map<string, FormLogicRule[]>();
  for (const rule of rules) {
    if (!byName.has(rule.when) || !byName.has(rule.show)) continue;
    const list = incoming.get(rule.show) ?? [];
    list.push(rule);
    incoming.set(rule.show, list);
  }
  const memo = new Map<string, boolean>();
  const visiting = new Set<string>();
  const matches = (source: FormLogicField, equals: string): boolean => {
    const raw = formValueText(source.type, values[source.name]);
    if (source.type === "checkbox") {
      const checked = raw === "true";
      const expected = ["true", "yes", "1", "Checked"].includes(equals);
      return checked === expected;
    }
    if (source.type === "multi_select") {
      return raw
        .split(",")
        .map((item) => item.trim())
        .includes(equals);
    }
    return raw === equals;
  };
  const isVisible = (name: string): boolean => {
    if (memo.has(name)) return memo.get(name)!;
    if (visiting.has(name)) return false;
    const rulesForField = incoming.get(name);
    if (!rulesForField || rulesForField.length === 0) {
      memo.set(name, true);
      return true;
    }
    visiting.add(name);
    const result = rulesForField.some((rule) => {
      const source = byName.get(rule.when);
      if (!source) return false;
      if (!isVisible(rule.when)) return false;
      return matches(source, rule.equals);
    });
    visiting.delete(name);
    memo.set(name, result);
    return result;
  };
  return fields.filter((field) => isVisible(field.name)).map((field) => field.name);
}
