import assert from "node:assert/strict";
import { canRestoreVolumeTrial, compareTrialAnchors, trialReviewSnapshotSchema, volumeTrialRestoreSchema, type TrialAnchor } from "../lib/coaching/trial-outcomes";

const anchor: TrialAnchor = { exerciseId: "extension", exercise: "Leg extension", position: 2,
  templateId: "lower", context: "setup A", weight: 75, reps: 10, rir: 2, setTypeId: "regular",
  precedingSets: 5, precedingPattern: "squat", restSeconds: 115, phase: "GAIN:2026-10-01" };
const matched = compareTrialAnchors([anchor], [{ ...anchor, reps: 12 }, { ...anchor, reps: 13 }]);
assert.deepEqual(matched, [{ exercise: "Leg extension", before: "75 × 10 @ 2 RIR", after: "75 × 12 @ 2 RIR", matched: 1, limited: 0, higher: 1, lower: 0, mixed: 0, sharedRestRecorded: true }]);
for (const change of [{ position: 3 }, { context: "setup B" }, { phase: "CUT:2026-10-10" }, { rir: 0 }, { restSeconds: 180 }, { precedingSets: 8 },
  { setTypeId: "cluster" }, { exerciseId: "squat" }]) assert.equal(compareTrialAnchors([anchor], [{ ...anchor, ...change }]).length, 0);
assert.equal(compareTrialAnchors([anchor], [{ ...anchor, reps: 12, rir: 1 }])[0].mixed, 1);
assert.equal(compareTrialAnchors([anchor], [{ ...anchor, restSeconds: null }])[0].sharedRestRecorded, false);
const movement = "00000000-0000-4000-8000-000000000001";
const baseline = volumeTrialRestoreSchema.parse({ beforeTarget: 8, afterTarget: 10, priority: "GROW", beforeStructure: null,
  afterStructure: { version: 1, actions: [] }, movements: [{ id: movement, before: null, after: 10 }] });
const current = { newer: 0, structure: { actions: [], version: 1 }, movementTargets: new Map([[movement, 10]]) };
assert.equal(canRestoreVolumeTrial(baseline, current), true);
assert.equal(canRestoreVolumeTrial(baseline, { ...current, newer: 1 }), false);
assert.equal(canRestoreVolumeTrial(baseline, { ...current, structure: null }), false);
assert.equal(canRestoreVolumeTrial(baseline, { ...current, movementTargets: new Map([[movement, 11]]) }), false);
assert.equal(trialReviewSnapshotSchema.safeParse({ reviewedAt: "2026-12-23T12:00:00Z", observation: "TOO_EARLY",
  volume: null, implementation: "NO_CHANGE" }).success, true);
console.log("Trial outcomes: matched exposures, uncertainty, and stale restoration guards passed.");
