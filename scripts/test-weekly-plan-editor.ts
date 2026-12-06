import assert from "node:assert/strict";
import type { WeeklyCoachPlan } from "../lib/coaching/weekly-coach-policy";
import { editableWeeklyOccurrence, rescheduleWeeklyOccurrence, roughWeeklyWorkoutMinutes } from "../lib/coaching/weekly-plan-editor";

const item = { sourceSlotId: "slot", exerciseId: "exercise", sets: 4, setTypeIds: ["regular", "regular", "regular", "regular"], reason: "" };
const workout = (id: string, date: string, durationMinutes: number) => ({
  id, date, templateId: id, estimatedMinutes: 45, durationMinutes, rationale: "", items: [item],
});
const plan: WeeklyCoachPlan = { version: "W1", weekStart: "2026-11-30", summary: "",
  doseReviews: [{ muscleId: "muscle", reason: "Original review" }],
  workouts: [workout("started", "2026-11-30", 50), workout("upper", "2026-12-02", 60), workout("lower", "2026-12-04", 35)],
};
const context = { today: "2026-12-01", lockedIds: new Set(["started"]), occupiedDates: new Set(["2026-12-03"]) };
const reschedule = (occurrenceId: string, date: string, minutes = 70) =>
  rescheduleWeeklyOccurrence(plan, { ...context, occurrenceId, date, minutes });

const swap = reschedule("upper", "2026-12-04")!;
assert.deepEqual(swap.workouts.map(({ id, date, durationMinutes }) => [id, date, durationMinutes]), [
  ["started", "2026-11-30", 50], ["lower", "2026-12-02", 60], ["upper", "2026-12-04", 35],
]);
assert.equal(swap.workouts[2].items, plan.workouts[1].items);
assert.equal(swap.workouts[2].estimatedMinutes, 45);
assert.equal(swap.workouts[0], plan.workouts[0]);
assert.equal(swap.doseReviews, undefined);
assert.equal(plan.workouts[1].date, "2026-12-02");
assert.equal(reschedule("upper", "2026-12-06")!.workouts[2].durationMinutes, 70);
assert.equal(reschedule("upper", "2026-12-06", 19), null);
assert.equal(reschedule("upper", "2026-12-03"), null);
assert.equal(reschedule("upper", "2026-12-07"), null);
assert.equal(reschedule("started", "2026-12-06"), null);
assert.equal(rescheduleWeeklyOccurrence(plan, { ...context, lockedIds: new Set(["lower"]), occurrenceId: "upper", date: "2026-12-04", minutes: 45 }), null);
assert.equal(editableWeeklyOccurrence(plan.workouts[1], context.today, new Set(["upper"])), false);
assert.equal(editableWeeklyOccurrence(plan.workouts[0], context.today, new Set()), false);
assert.equal(roughWeeklyWorkoutMinutes(plan.workouts[1]), 7);
console.log("Weekly plan editor checks passed.");
