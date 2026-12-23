import assert from "node:assert/strict";
import { groupAdaptiveTrials, adaptiveTrialDose, applyMovedWork, finishChoiceSchema, completedAdaptiveSets, readAdaptiveFinish, spacingAllowsMove, type FinishRecord } from "../lib/coaching/adaptive-finish";
import { WeeklyCoachPlanSchema } from "../lib/coaching/weekly-coach-policy";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const marker: FinishRecord = { kind: "MOVE", itemId: id(1), planId: id(2), exerciseId: id(3), sourceDayId: id(4),
  sourceSlotId: "slot", setTypeIds: [id(6), id(6)], reason: "Move regular sets" };
const item = { sourceSlotId: "slot", exerciseId: marker.exerciseId, sets: 2, setTypeIds: marker.setTypeIds, reason: "" };
const source = { templateId: id(7), durationMinutes: 45, estimatedMinutes: 20, rationale: "", items: [item] };
const plan = WeeklyCoachPlanSchema.parse({ version: "W1", weekStart: "2026-12-14", summary: "", workouts: [
  { ...source, id: id(5), date: "2026-12-15" }, { ...source, id: marker.sourceDayId, date: "2026-12-18" },
] });
assert.deepEqual(readAdaptiveFinish({ adaptiveFinish: marker }), marker);
const done = completedAdaptiveSets(marker, [
  { setNumber: 1, setTypeId: id(6), isCompleted: false },
  { setNumber: 2, setTypeId: id(6), isCompleted: true },
  { setNumber: 3, setTypeId: id(6), isCompleted: true },
]);
assert.equal(done, 1);
const partial = applyMovedWork(plan, marker, done, new Set(), "2026-12-15");
assert.ok(partial);
assert.equal(partial.plan.workouts[1].items[0].sets, 1);
assert.deepEqual(partial.plan.workouts[1].items[0].setTypeIds, [id(6)]);
assert.equal(partial.plan.workouts[1].estimatedMinutes, null);
assert.equal(partial.releasedDay, undefined);
assert.equal(plan.workouts[1].items[0].sets, 2);
const full = applyMovedWork(plan, marker, 2, new Set(), "2026-12-15");
assert.ok(full && WeeklyCoachPlanSchema.safeParse(full.plan).success);
assert.equal(full.releasedDay, "2026-12-18");
assert.deepEqual(full.plan.workouts.map(day => day.id), [id(5)]);
assert.equal(applyMovedWork(plan, marker, 2, new Set([marker.sourceDayId]), "2026-12-15"), null);
assert.equal(applyMovedWork(plan, marker, 2, new Set(), "2026-12-18"), null);
assert.equal(applyMovedWork(plan, marker, 0, new Set(), "2026-12-15"), null);
assert.equal(applyMovedWork(plan, { ...marker, kind: "TRIAL" }, 1, new Set(), "2026-12-15"), null);
assert.equal(applyMovedWork(plan, { ...marker, setTypeIds: [id(8)] }, 1, new Set(), "2026-12-15"), null);
assert.equal(spacingAllowsMove(1, 3, 3), false);
assert.equal(spacingAllowsMove(2, 1, 3), false);
assert.equal(spacingAllowsMove(2, 1, 1), true);
console.log("Adaptive finish: partial and full transfer, source protection, trial isolation, and spacing passed.");


const libraryTrial: FinishRecord = { kind: "TRIAL", itemId: id(1), planId: id(2),
  exerciseId: id(9), setTypeIds: [id(6), id(6)], reason: "Add leg extensions" };
assert.deepEqual(readAdaptiveFinish({ adaptiveFinish: libraryTrial }), libraryTrial);
assert.deepEqual(readAdaptiveFinish({ adaptiveFinish: { ...marker, kind: "TRIAL" } }), { ...marker, kind: "TRIAL" });
assert.equal(finishChoiceSchema.safeParse({ ...libraryTrial, kind: "MOVE" }).success, false);
assert.equal(applyMovedWork(plan, libraryTrial, 2, new Set(), "2026-12-18"), null);

const quads = { muscleId: "quads", priority: "GROW", preferred: 10, upper: 12 };
const dose = (done: number, upcoming: number, maxSets: 1 | 2 = 2, previouslyTolerated = true) => adaptiveTrialDose({
  goals: [quads], primary: ["quads"], secondary: [], trainedToday: new Set(["quads"]),
  projected: () => done + 3 + upcoming, today: { quads: 3 }, maxSets, previouslyTolerated,
});
assert.equal(dose(5, 0)?.sets, 2, "Two sets can fit at the end of the week with no workout to move from");
assert.equal(dose(5, 0, 1)?.sets, 1, "The remaining time may fit only one set");
assert.equal(dose(5, 2)?.sets, 1, "A modest trial can fit above the preferred dose");
assert.equal(dose(5, 4), null, "Count both today’s sets and the rest of the approved week");
assert.equal(adaptiveTrialDose({ goals: [quads, { muscleId: "glutes", priority: "MAINTAIN", preferred: 7, upper: 8 }],
  primary: ["quads"], secondary: [{ muscleId: "glutes", fraction: 0.5 }], trainedToday: new Set(["quads"]),
  projected: id => id === "quads" ? 8 : 7.5, today: { quads: 3 }, maxSets: 2, previouslyTolerated: true })?.sets, 1,
  "An overlapping muscle's weekly ceiling can reduce a trial to one set");
console.log("Library add-ons: source-free and legacy records, final workout, time limit, projected dose and overlap passed.");


assert.equal(dose(5, 0, 2, false)?.sets, 1, "An exercise with no history can still qualify for one set");
const extension = { kind: "TRIAL" as const, exerciseId: id(9), name: "Leg extension", setTypeIds: [id(6), id(6)],
  minutes: 10, reason: "Fits quads", patternId: "knee-extension", patternName: "Knee extension", muscleId: "quads", muscleName: "Quads" };
const patterns = groupAdaptiveTrials([extension,
  { ...extension, exerciseId: id(10), name: "Unilateral leg extension", setTypeIds: [id(6)] },
  { ...extension, exerciseId: id(11), name: "Hack squat", patternId: "squat", patternName: "Squat" },
]);
assert.deepEqual(patterns.map(row => [row.name, row.minSets, row.maxSets]), [["Knee extension", 1, 2], ["Squat", 2, 2]]);
assert.deepEqual(patterns[0].exercises.map(row => [row.name, row.setTypeIds.length]), [["Leg extension", 2], ["Unilateral leg extension", 1]]);
