import assert from "node:assert/strict";
import { summarizeExposureTolerance, type ToleranceExposure } from "../lib/coaching/exposure-tolerance";
import { compareExposureConditions, recordedExposureContext } from "../lib/coaching/comparable-exposure";
import { inferLocalReadiness } from "../lib/coaching/pre-workout-coach-policy";

function exposure(date: string, reps: number, intensified = false): ToleranceExposure {
  const normal = { weight: 20, reps, rir: 1, painFlag: false, intensifierDetails: {},
    setType: { name: "Normal", slug: "normal", isIntensifier: false, multiplier: 1 } };
  return { id: "slot", muscleSnapshot: { basis: JSON.stringify({ setup: "A" }) }, exerciseId: "cable", painFlag: false, exercise: { name: "Cable lateral", movementGroupId: "lateral",
    primaryMuscles: [{ muscleId: "delts" }], secondaryMuscles: [{ muscleId: "traps", contributionEstimate: .25 }] },
    session: { performedAt: new Date(date), exercises: [{ id: "slot", exerciseId: "cable", sortOrder: 0, sets: [normal] }] }, sets: intensified ? [normal, { ...normal, setType: { name: "EDT", slug: "edt", isIntensifier: false, multiplier: 1.3 } }] : [normal] };
}
const activePhase = [{ phase: "GAINING", startDate: "2026-10-01", endDateExclusive: null }];
const first = exposure("2026-10-05T07:00:00Z", 12, true);
const second = exposure("2026-10-07T07:00:00Z", 12);
const third = exposure("2026-10-09T07:00:00Z", 8);
const summary = summarizeExposureTolerance([third, first, second], activePhase);
assert.equal(summary.exerciseResponses[0].afterIntensified.stableOrImproved, 1, "Stable next exposure supplies tolerance evidence after EDT");
assert.equal(summary.exerciseResponses[0].afterRegular.lowerPerformance, 1, "Subsequent decline after regular exposure must not be attributed to older EDT");
assert.equal(summary.exerciseResponses[0].recentTransitions[0].hoursBetween, 48);
assert.equal(summary.weeklyCompletedMuscleDose[0].muscles.delts, 4.3);
assert.equal(summary.weeklyCompletedMuscleDose[0].muscles.traps, 4.3 * .25);
const phaseSeparated = summarizeExposureTolerance([first, second, third], [
  { phase: "CUTTING", startDate: "2026-09-01", endDateExclusive: "2026-10-06" },
  { phase: "GAINING", startDate: "2026-10-06", endDateExclusive: null },
]);
assert.equal(phaseSeparated.exerciseResponses[0].summaryPhase, "GAINING");
assert.equal(phaseSeparated.exerciseResponses[0].afterIntensified.comparable, 0, "Transition from cutting to gaining cannot prove current-period intensifier tolerance");
assert.equal(phaseSeparated.exerciseResponses[0].afterRegular.comparable, 1);
const noRir = exposure("2026-10-07T07:00:00Z", 12); noRir.sets[0].rir = null;
assert.equal(summarizeExposureTolerance([first, noRir], activePhase).exerciseResponses[0].afterIntensified.comparable, 0);
const other = exposure("2026-10-07T07:00:00Z", 5); other.exerciseId = "db";
assert.equal(summarizeExposureTolerance([first, other], activePhase).exerciseResponses.length, 0, "Never compare absolute exercise variations");
const far = exposure("2026-11-07T07:00:00Z", 5);
assert.equal(summarizeExposureTolerance([first, far], activePhase).exerciseResponses.length, 0);
const onlyEdtA = exposure("2026-10-05T07:00:00Z", 12, true); onlyEdtA.sets.shift(); onlyEdtA.sets[0].intensifierDetails = { clusterCount: 4, clusterRestSeconds: 30 };
const onlyEdtB = exposure("2026-10-07T07:00:00Z", 13, true); onlyEdtB.sets.shift(); onlyEdtB.sets[0].intensifierDetails = { clusterCount: 4, clusterRestSeconds: 30 };
const protocol = summarizeExposureTolerance([onlyEdtA, onlyEdtB], activePhase);
assert.equal(protocol.exerciseResponses[0].recentTransitions[0].comparisonBasis, "MATCHED_INTENSIFIER_PROTOCOL_REPS");
assert.equal(protocol.exerciseResponses[0].afterIntensified.stableOrImproved, 1);
onlyEdtB.sets[0].intensifierDetails = { clusterCount: 6 };
assert.equal(summarizeExposureTolerance([onlyEdtA, onlyEdtB], activePhase).exerciseResponses[0].afterIntensified.comparable, 0, "Different cluster protocol is unknown");
const base = { movementGroupId: "lateral", movementGroupName: "Lateral raise", hoursSinceLastExposure: 18,
  effectiveSetsLast48h: 10, effectiveSetsLast72h: 12, performanceExposureCount: 10, downwardExerciseSignals: 0,
  recentPainSets: 0, recentCompromisedSets: 0, globalRecoveryStatus: "NORMAL" as const };
assert.equal(inferLocalReadiness(base).status, "READY", "Even dense recent workload does not diagnose impaired recovery");
assert.equal(inferLocalReadiness({ ...base, recentPainSets: 1 }).status, "CAUTION");
console.log("Exposure tolerance, matched intensifier protocols, and evidence-based readiness tests passed.");


const conditions = { exerciseId: "cable", phase: "gain", context: "setup A", position: 1, templateId: "upper",
  setTypeId: "normal", rir: 2, precedingSets: 3, precedingPattern: "press", restSeconds: 120 };
assert.equal(compareExposureConditions(conditions, conditions).quality, "MATCHED");
assert.deepEqual(compareExposureConditions(conditions, { ...conditions, restSeconds: null }).missing, ["REST"]);
assert.deepEqual(compareExposureConditions(conditions, { ...conditions, precedingPattern: "fly", restSeconds: 180 }).changed, ["PRECEDING_EXERCISES", "REST"]);
const timing = (minute: number) => new Date(Date.UTC(2026, 9, 10, 8, minute));
const anchor = { startedAt: timing(6), endedAt: timing(7) };
const previous = { startedAt: timing(2), endedAt: timing(4) };
const reordered = recordedExposureContext([{ id: "a", exerciseId: "cable", sortOrder: 0, sets: [anchor] },
  { id: "b", exerciseId: "press", sortOrder: 1, sets: [previous] }], "a", anchor);
assert.deepEqual(reordered, { position: 1, precedingSets: 1, precedingPattern: "press", restSeconds: 120 });
const unknown = summarizeExposureTolerance([first, second]);
assert.equal(unknown.exerciseResponses[0].afterIntensified.comparable, 0);
assert.equal(unknown.exerciseResponses[0].recentTransitions[0].quality, "LIMITED");
const changed = summarizeExposureTolerance([first, { ...second, muscleSnapshot: { basis: '{"setup":"B"}' } }], activePhase);
assert.deepEqual(changed.exerciseResponses[0].recentTransitions[0].changedConditions, ["SETUP"]);
assert.equal(changed.exerciseResponses[0].recentTransitions[0].nextPerformanceChangePct, null);
