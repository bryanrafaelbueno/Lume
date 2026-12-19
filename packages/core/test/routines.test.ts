import { describe, expect, it } from "vitest";
import { nextRoutineRun, routineScheduleLabel, validateRoutineSchedule } from "../src/routines";

describe("routine schedules", () => {
  it("validates schedules and rejects invalid frequency, time, weekday and day", () => {
    expect(validateRoutineSchedule(null)).toMatchObject({ ok: false });
    const invalid = validateRoutineSchedule({ frequency: "hourly", time: "25:00" });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.join(" ")).toContain("frequency");
    expect(invalid.errors.join(" ")).toContain("time");
    expect(validateRoutineSchedule({ frequency: "weekly", time: "09:00", weekday: 8 }).ok).toBe(false);
    expect(validateRoutineSchedule({ frequency: "monthly", time: "09:00", dayOfMonth: 31 }).ok).toBe(false);
    expect(validateRoutineSchedule({ frequency: "weekly", time: "09:30", weekday: 1 })).toMatchObject({
      ok: true,
      schedule: { frequency: "weekly", time: "09:30", weekday: 1 },
    });
    expect(validateRoutineSchedule({ frequency: "daily", time: "08:15" })).toMatchObject({
      ok: true,
      schedule: { frequency: "daily", time: "08:15" },
    });
  });

  it("computes the next UTC run for daily, weekdays, weekly and monthly schedules", () => {
    const mondayMorning = new Date("2026-12-14T08:00:00.000Z");
    expect(nextRoutineRun({ frequency: "daily", time: "09:00" }, mondayMorning).toISOString()).toBe(
      "2026-12-14T09:00:00.000Z",
    );
    expect(
      nextRoutineRun({ frequency: "daily", time: "09:00" }, new Date("2026-12-14T09:00:00.000Z")).toISOString(),
    ).toBe("2026-12-15T09:00:00.000Z");
    const fridayEvening = new Date("2026-12-18T18:00:00.000Z");
    expect(nextRoutineRun({ frequency: "weekdays", time: "09:00" }, fridayEvening).toISOString()).toBe(
      "2026-12-21T09:00:00.000Z",
    );
    expect(nextRoutineRun({ frequency: "weekly", time: "10:30", weekday: 3 }, mondayMorning).toISOString()).toBe(
      "2026-12-16T10:30:00.000Z",
    );
    expect(nextRoutineRun({ frequency: "monthly", time: "07:45", dayOfMonth: 5 }, mondayMorning).toISOString()).toBe(
      "2027-01-05T07:45:00.000Z",
    );
  });

  it("formats friendly schedule labels", () => {
    expect(routineScheduleLabel({ frequency: "daily", time: "09:00" })).toBe("Every day at 09:00 UTC");
    expect(routineScheduleLabel({ frequency: "weekdays", time: "08:30" })).toBe("Every weekday at 08:30 UTC");
    expect(routineScheduleLabel({ frequency: "weekly", time: "10:00", weekday: 1 })).toBe("Every Monday at 10:00 UTC");
    expect(routineScheduleLabel({ frequency: "monthly", time: "09:00", dayOfMonth: 15 })).toBe(
      "Every month on day 15 at 09:00 UTC",
    );
  });
});
