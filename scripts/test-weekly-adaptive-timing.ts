import assert from "node:assert/strict";
import { summarizeWorkoutTiming } from "../lib/coaching/weekly-adaptation";
import { weeklyDoseReviewProblems } from "../lib/coaching/weekly-dose-reviews";
const performedAt = new Date("2026-12-01T10:00:00Z");
function sample(minutes: number, done: boolean, sets = 10) {
  const completedAt = new Date(+performedAt + minutes * 60_000);
  return { templateId: "template", performedAt, completedAt,
    exercises: [{ sets: Array.from({ length: sets }, () => ({ completedAt: done ? completedAt : null })) }] };
}
assert.equal(summarizeWorkoutTiming([sample(37, true), sample(39, false)]).length, 0);
const [estimate] = summarizeWorkoutTiming([sample(60, false), sample(40, true), sample(37, true),
  sample(250, true), sample(45, true), sample(100, true, 28)]);
assert.deepEqual([estimate.samples, estimate.lastDoneSamples, estimate.typicalMinutes, estimate.upperTypicalMinutes], [3, 3, 40, 45]);
const goal = { id: "delts", name: "Delts", priority: "GROW", target: 10, lower: 8, upper: 12, directRemaining: 3 };
assert.deepEqual(weeklyDoseReviewProblems([{ ...goal, total: 8.5 }, { ...goal, total: 11 }]), []);
assert.match(weeklyDoseReviewProblems([{ ...goal, total: 7 }])[0], /8\.0–12\.0 range/);
console.log("Workout timing confidence and range-aware review checks passed.");
