/** Automations, buttons and reminders domain rules (FUN-090..FUN-092). */

export const TRIGGER_TYPES = [
  "record.created",
  "record.property_changed",
  "record.entered_date_window",
  "button.clicked",
  "schedule.daily",
  "form.submitted",
] as const;

export type TriggerType = (typeof TRIGGER_TYPES)[number];

export const ACTION_TYPES = [
  "edit_property",
  "create_record",
  "send_notification",
  "send_webhook",
  "open_url",
  "add_comment",
  "run_ai",
  "create_page",
  "show_confirmation",
  "schedule_reminder",
] as const;

export type ActionType = (typeof ACTION_TYPES)[number];

export interface AutomationAction {
  type: ActionType;
  config: Record<string, unknown>;
}

export interface AutomationDefinition {
  id?: string;
  name: string;
  enabled?: boolean;
  trigger: { type: TriggerType; config?: Record<string, unknown> };
  actions: AutomationAction[];
  maxRunsPerDay?: number;
  workspaceId?: string;
}

export interface AutomationValidation {
  ok: boolean;
  errors: string[];
}

export const MAX_ACTIONS_PER_AUTOMATION = 20;
export const MAX_AUTOMATION_CHAIN_DEPTH = 2;

export function validateAutomation(definition: AutomationDefinition): AutomationValidation {
  const errors: string[] = [];
  if (!definition.name || definition.name.trim().length === 0) errors.push("Automation requires a name");
  if (definition.name && definition.name.length > 120) errors.push("Automation name exceeds 120 characters");
  if (!definition.trigger || !TRIGGER_TYPES.includes(definition.trigger.type)) {
    errors.push(`Invalid trigger: ${String(definition.trigger?.type)}`);
  }
  if (!Array.isArray(definition.actions) || definition.actions.length === 0) {
    errors.push("Automation requires at least one action");
  } else {
    if (definition.actions.length > MAX_ACTIONS_PER_AUTOMATION) {
      errors.push(`Automation exceeds ${MAX_ACTIONS_PER_AUTOMATION} actions`);
    }
    definition.actions.forEach((action, index) => {
      if (!ACTION_TYPES.includes(action.type)) errors.push(`Invalid action ${index + 1}: ${String(action.type)}`);
      validateActionConfig(action, errors, `Action ${index + 1}`);
    });
  }
  if (definition.trigger?.type === "schedule.daily" && definition.trigger.config?.time !== undefined) {
    if (
      typeof definition.trigger.config.time !== "string" ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(definition.trigger.config.time)
    ) {
      errors.push("Scheduled time must use HH:MM");
    }
  }
  if (
    definition.maxRunsPerDay !== undefined &&
    (!Number.isInteger(definition.maxRunsPerDay) || definition.maxRunsPerDay < 1)
  ) {
    errors.push("maxRunsPerDay must be a positive integer");
  }
  return { ok: errors.length === 0, errors };
}

function validateActionConfig(action: AutomationAction, errors: string[], label: string): void {
  const config = action.config ?? {};
  switch (action.type) {
    case "edit_property":
      if (typeof config.property !== "string" || config.property === "") errors.push(`${label}: property is required`);
      if (
        typeof config.value !== "string" &&
        typeof config.value !== "number" &&
        typeof config.value !== "boolean" &&
        config.value !== null
      ) {
        if (typeof config.valueExpression !== "string") errors.push(`${label}: value or valueExpression is required`);
      }
      break;
    case "create_record":
    case "create_page":
      if (typeof config.targetDataSourceId !== "string" && typeof config.parentPageId !== "string") {
        errors.push(`${label}: target is required`);
      }
      break;
    case "send_notification":
      if (typeof config.message !== "string" || config.message === "") errors.push(`${label}: message is required`);
      break;
    case "send_webhook":
      if (typeof config.url !== "string" || !/^https?:\/\//.test(config.url))
        errors.push(`${label}: http(s) URL is required`);
      break;
    case "open_url":
      if (typeof config.url !== "string" || !/^(https?:\/\/|\/)/.test(config.url)) errors.push(`${label}: invalid URL`);
      break;
    case "add_comment":
      if (typeof config.text !== "string" || config.text === "") errors.push(`${label}: text is required`);
      break;
    case "run_ai":
      if (typeof config.prompt !== "string" || config.prompt === "") errors.push(`${label}: prompt is required`);
      break;
    case "schedule_reminder":
      if (typeof config.dateProperty !== "string") errors.push(`${label}: dateProperty is required`);
      break;
    default:
      break;
  }
}

/** Interpolates `{{trigger.Field}}`, `{{now}}` and `{{action.result}}` templates. */
export function interpolateTemplate(
  template: string,
  scope: { trigger?: Record<string, unknown>; now?: Date; variables?: Record<string, unknown> },
): string {
  return template.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (_match, path: string) => {
    const segments = path.split(".");
    let current: unknown;
    if (segments[0] === "trigger") {
      current = scope.trigger;
      segments.shift();
    } else if (segments[0] === "now") {
      return (scope.now ?? new Date()).toISOString();
    } else if (segments[0] === "vars") {
      current = scope.variables;
      segments.shift();
    } else {
      return "";
    }
    for (const segment of segments) {
      if (typeof current !== "object" || current === null) return "";
      current = (current as Record<string, unknown>)[segment];
    }
    if (current === null || current === undefined) return "";
    return typeof current === "object" ? JSON.stringify(current) : String(current);
  });
}

/** Evaluates the trigger condition (optional config.condition as formula-like object). */
export function triggerMatches(
  definition: AutomationDefinition,
  event: {
    type: TriggerType;
    record?: Record<string, unknown>;
    previous?: Record<string, unknown>;
    changedProperty?: string;
  },
): boolean {
  if (definition.enabled === false) return false;
  if (definition.trigger.type !== event.type) return false;
  const config = definition.trigger.config ?? {};
  if (definition.trigger.type === "record.property_changed" && typeof config.property === "string") {
    if (event.changedProperty !== config.property) return false;
    if (event.previous && event.record && Object.is(event.previous[config.property], event.record[config.property]))
      return false;
  }
  if (definition.trigger.type === "record.entered_date_window") {
    if (!event.record) return false;
    const property = typeof config.dateProperty === "string" ? config.dateProperty : null;
    if (property) {
      const raw = event.record[property];
      const date =
        typeof raw === "string"
          ? Date.parse(raw)
          : typeof raw === "object" && raw !== null && "start" in raw
            ? Date.parse(String((raw as { start: unknown }).start))
            : Number.NaN;
      if (Number.isNaN(date)) return false;
      const daysBefore = typeof config.daysBefore === "number" ? config.daysBefore : 0;
      const target = date - daysBefore * 86_400_000;
      const today = new Date();
      const windowStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - 86_400_000;
      const windowEnd = windowStart + 2 * 86_400_000;
      if (target < windowStart || target >= windowEnd) return false;
    }
  }
  if (typeof config.conditionProperty === "string") {
    const actual = event.record?.[config.conditionProperty];
    if (actual !== config.conditionEquals) return false;
  }
  return true;
}

export interface ExecutionState {
  chainDepth: number;
  runsInWindow: number;
  maxRunsPerWindow: number;
}

export interface ExecutionDecision {
  allowed: boolean;
  reason?: "disabled" | "loop" | "quota" | "no_match";
}

/** Automations never trigger other automations recursively; buttons can start one chain. */
export function decideAutomationExecution(
  definition: AutomationDefinition,
  event: {
    type: TriggerType;
    record?: Record<string, unknown>;
    previous?: Record<string, unknown>;
    changedProperty?: string;
  },
  state: ExecutionState,
): ExecutionDecision {
  if (definition.enabled === false) return { allowed: false, reason: "disabled" };
  if (state.chainDepth > MAX_AUTOMATION_CHAIN_DEPTH) return { allowed: false, reason: "loop" };
  if (state.runsInWindow >= state.maxRunsPerWindow) return { allowed: false, reason: "quota" };
  if (!triggerMatches(definition, event)) return { allowed: false, reason: "no_match" };
  return { allowed: true };
}

export interface ButtonAction {
  type:
    | "insert_blocks"
    | "open_page"
    | "open_url"
    | "edit_properties"
    | "edit_pages"
    | "add_page"
    | "show_confirmation"
    | "run_automation"
    | "duplicate_page"
    | "archive_page"
    | "delete_page"
    | "add_record"
    | "send_notification"
    | "send_mail"
    | "send_webhook"
    | "send_slack"
    | "define_variables";
  config: Record<string, unknown>;
}

export function validateButtonActions(actions: readonly ButtonAction[]): string[] {
  const errors: string[] = [];
  if (actions.length === 0) errors.push("Button requires at least one action");
  if (actions.length > 10) errors.push("Button exceeds 10 actions");
  actions.forEach((action, index) => {
    const label = `Action ${index + 1}`;
    if (
      action.type === "open_url" &&
      (typeof action.config.url !== "string" || !/^(https?:\/\/|\/)/.test(action.config.url))
    ) {
      errors.push(`${label}: invalid URL`);
    }
    if (action.type === "run_automation" && typeof action.config.automationId !== "string") {
      errors.push(`${label}: automationId is required`);
    }
    if (action.type === "show_confirmation" && typeof action.config.message !== "string") {
      errors.push(`${label}: message is required`);
    }
  });
  return errors;
}

export interface ReminderInput {
  title: string;
  remindAt: string;
  timezone?: string;
  channel?: "in_app" | "email" | "push" | "desktop";
}

export function validateReminder(input: ReminderInput): string[] {
  const errors: string[] = [];
  if (!input.title || input.title.trim() === "") errors.push("Reminder requires a title");
  if (Number.isNaN(Date.parse(input.remindAt))) errors.push("remindAt must be ISO 8601");
  if (input.channel && !["in_app", "email", "push", "desktop"].includes(input.channel))
    errors.push("Invalid reminder channel");
  return errors;
}

/** Expands a simple recurring reminder (daily/weekly/monthly) up to `limit` occurrences. */
export function expandRecurringReminder(first: string, rule: "daily" | "weekly" | "monthly", limit = 10): string[] {
  const base = new Date(first);
  if (Number.isNaN(base.getTime())) throw new Error("Invalid start date");
  const occurrences: string[] = [];
  for (let index = 0; index < limit; index += 1) {
    const next = new Date(base);
    if (rule === "daily") next.setUTCDate(next.getUTCDate() + index);
    if (rule === "weekly") next.setUTCDate(next.getUTCDate() + index * 7);
    if (rule === "monthly") next.setUTCMonth(next.getUTCMonth() + index);
    occurrences.push(next.toISOString());
  }
  return occurrences;
}
