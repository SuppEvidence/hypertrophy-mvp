import assert from "node:assert/strict";
import { summarizeTrialMetrics, trialAdherence } from "../lib/nutrition/trial-review";
const entry = { startedOn: "2026-12-01", status: "MOSTLY", followed: 4, opportunities: 4, unit: "workouts", barrier: "Travel", note: "" };
assert(trialAdherence.safeParse(entry).success);
assert(!trialAdherence.safeParse({ ...entry, followed: 5 }).success);
assert(!trialAdherence.safeParse({ ...entry, opportunities: null }).success);
assert(!trialAdherence.safeParse({ ...entry, status: "NOT_YET" }).success);
const rows = [
  { loggedAt: new Date("2026-12-03T08:00:00Z"), bodyweight: 73, waist: null },
  { loggedAt: new Date("2026-12-02T22:30:00Z"), bodyweight: 72, waist: null },
  { loggedAt: new Date("2026-12-01T22:30:00Z"), bodyweight: 75, waist: 740 },
];
assert.deepEqual(summarizeTrialMetrics(rows,"2026-12-02","2026-12-03"), {
  bodyweight: { days: 2, mean: 74 }, waist: { days: 1, mean: null },
});
console.log("Trial adherence and Helsinki measurement windows passed.");
