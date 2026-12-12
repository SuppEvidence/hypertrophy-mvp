import assert from "node:assert/strict";
import { comparableLoad } from "../lib/workouts/comparable-load";

const target = { typeId: "straight", isIntensifier: false, minReps: 8, maxReps: 10, rir: 2, increment: 2.5 };
const match = { weight: 55, reps: 9, rir: 2, typeId: "straight", typeName: "Straight", isIntensifier: false };
const cluster = { ...match, weight: 90, typeId: "cluster", typeName: "Cluster", isIntensifier: true };
const failure = { ...match, weight: 70, rir: 0 };
const oldBest = { ...match, weight: 65 };
const result = comparableLoad([cluster, failure, match, oldBest], target);
assert.equal(result.source, match);
assert.equal(result.suggestedWeight, 55);
assert.equal(result.estimated, false);

const near = comparableLoad([{ ...match, weight: 60, reps: 6 }], target);
assert.equal(near.estimated, true);
assert.equal(near.suggestedWeight, 55);

assert.equal(comparableLoad([cluster], target).suggestedWeight, null);
assert.equal(comparableLoad([{ ...cluster, reps: 15 }], { ...target, typeId: "cluster", isIntensifier: true }).suggestedWeight, null);
assert.equal(comparableLoad([{ ...match, rir: null }], target).suggestedWeight, null);
console.log("Comparable-load checks passed.");
