import assert from "node:assert/strict";
import { reconcileWeeklyDose } from "../lib/coaching/weekly-dose-reconcile";
import type { WeeklyCoachPlan } from "../lib/coaching/weekly-coach-policy";
const plan: WeeklyCoachPlan = {
  version: "W1", weekStart: "2026-11-09", summary: "", workouts: [{
    id: "day", templateId: "template", date: "2026-11-09", durationMinutes: 60, estimatedMinutes: 42, rationale: "",
    items: [{ sourceSlotId: "row", exerciseId: "row", sets: 3, setTypeIds: ["normal", "normal", "normal"], reason: "" }],
  }],
};
const args = {
  plan, goals: [{ id: "back", name: "Upper back", priority: "GROW", target: 6.5 }],
  exercises: [{ id: "row", name: "Supported row", movementGroupId: "row", primaryMuscleIds: ["back"], secondaryMuscles: [], avoided: false }],
  regularSetTypeIds: ["normal"], blockedExerciseIds: new Set<string>(),
  totals: (draft: WeeklyCoachPlan) => ({ back: 2.8 + draft.workouts[0].items[0].sets }),
  valid: () => true,
};
const result = reconcileWeeklyDose(args);
assert.equal(result.plan.workouts[0].items[0].sets, 4);
assert.equal(result.plan.workouts[0].items[0].setTypeIds.length, 4);
assert.match(result.changes[0], /5\.8 → 6\.8/);
assert.equal(plan.workouts[0].items[0].sets, 3);
assert.equal(reconcileWeeklyDose({ ...args, blockedExerciseIds: new Set(["row"]) }).changes.length, 0);
assert.equal(reconcileWeeklyDose({ ...args, valid: () => false }).changes.length, 0);
assert.equal(reconcileWeeklyDose({ ...args, plan: { ...plan, workouts: [{ ...plan.workouts[0], estimatedMinutes: 60 }] } }).changes.length, 0);
assert.equal(reconcileWeeklyDose({ ...args, plan: { ...plan, doseReviews: [{ muscleId: "back", reason: "Deliberate reduction" }] } }).changes.length, 0);
console.log("Weekly reconciliation: dose improvement, time, pain, deliberate reduction and validation checks passed.");
assert.equal(reconcileWeeklyDose({
  ...args, goals: [{ ...args.goals[0], lower: 5, upper: 8 }],
}).changes.length, 0, "In-range work is not automatically topped up to the preferred target");
assert.equal(reconcileWeeklyDose({
  ...args, goals: [{ ...args.goals[0], lower: 6, upper: 6.7 }],
}).changes.length, 0, "An added regular set must fit the accepted upper bound");
