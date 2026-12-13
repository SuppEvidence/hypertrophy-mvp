import assert from "node:assert/strict";
import { applyMovedWork, completedAdaptiveSets, readAdaptiveFinish, spacingAllowsMove, type FinishRecord } from "../lib/coaching/adaptive-finish";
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
