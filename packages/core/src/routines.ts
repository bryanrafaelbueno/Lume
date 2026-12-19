/** Scheduled agent routines (time-based schedules, UTC). */

export const ROUTINE_FREQUENCIES = ["daily", "weekdays", "weekly", "monthly"] as const;
export type RoutineFrequency = (typeof ROUTINE_FREQUENCIES)[number];

export interface RoutineSchedule {
  frequency: RoutineFrequency;
  time: string;
  weekday?: number;
  dayOfMonth?: number;
}

export interface RoutineScheduleValidation {
  ok: boolean;
  errors: string[];
  schedule?: RoutineSchedule;
}

const WEEKDAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export function validateRoutineSchedule(input: unknown): RoutineScheduleValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["Schedule is required"] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const frequency = String(raw.frequency ?? "");
  if (!ROUTINE_FREQUENCIES.includes(frequency as RoutineFrequency)) {
    errors.push("frequency must be daily, weekdays, weekly or monthly");
  }
  const time = typeof raw.time === "string" ? raw.time.trim() : "";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) errors.push("time must use HH:MM");
  let weekday: number | undefined;
  if (frequency === "weekly") {
    weekday = Number(raw.weekday);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      errors.push("weekday must be between 0 (Sunday) and 6 (Saturday)");
    }
  }
  let dayOfMonth: number | undefined;
  if (frequency === "monthly") {
    dayOfMonth = Number(raw.dayOfMonth);
    if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 28) {
      errors.push("dayOfMonth must be between 1 and 28");
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    errors: [],
    schedule: {
      frequency: frequency as RoutineFrequency,
      time,
      ...(weekday !== undefined ? { weekday } : {}),
      ...(dayOfMonth !== undefined ? { dayOfMonth } : {}),
    },
  };
}

export function routineScheduleLabel(schedule: RoutineSchedule): string {
  const time = `${schedule.time} UTC`;
  switch (schedule.frequency) {
    case "daily":
      return `Every day at ${time}`;
    case "weekdays":
      return `Every weekday at ${time}`;
    case "weekly":
      return `Every ${WEEKDAY_LABELS[schedule.weekday ?? 1] ?? "Monday"} at ${time}`;
    case "monthly":
      return `Every month on day ${schedule.dayOfMonth ?? 1} at ${time}`;
    default:
      return `At ${time}`;
  }
}

/** Returns the next UTC occurrence strictly after `after`. */
export function nextRoutineRun(schedule: RoutineSchedule, after: Date = new Date()): Date {
  const [hours, minutes] = schedule.time.split(":").map((part) => Number(part));
  const candidate = new Date(
    Date.UTC(
      after.getUTCFullYear(),
      after.getUTCMonth(),
      after.getUTCDate(),
      Number.isFinite(hours) ? hours : 9,
      Number.isFinite(minutes) ? minutes : 0,
      0,
      0,
    ),
  );
  if (candidate.getTime() <= after.getTime()) candidate.setUTCDate(candidate.getUTCDate() + 1);
  for (let index = 0; index < 400; index += 1) {
    const weekday = candidate.getUTCDay();
    const dayOfMonth = candidate.getUTCDate();
    const matches =
      schedule.frequency === "daily" ||
      (schedule.frequency === "weekdays" && weekday >= 1 && weekday <= 5) ||
      (schedule.frequency === "weekly" && weekday === (schedule.weekday ?? 1)) ||
      (schedule.frequency === "monthly" && dayOfMonth === (schedule.dayOfMonth ?? 1));
    if (matches) return new Date(candidate);
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  return candidate;
}
