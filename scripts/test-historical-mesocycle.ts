import assert from "node:assert/strict";
import { summarizeHistoricalMesocycle } from "../lib/coaching/historical-mesocycle";

const block = { id: "block", name: "Delt focus", phase: "PUSH", startDate: new Date("2026-07-01"), actualEndDate: new Date("2026-07-14"), lengthWeeks: 2,
  musclePriorities: ["delt", "back"].map(id => ({ muscleId: id, muscle: { name: id }, priority: "GROW", coachTargetWeeklySets: 5 })), volumeTargets: [] };
const exposure = { painFlag: true, exercise: { primaryMuscles: [{ muscleId: "delt" }],
  secondaryMuscles: [{ muscleId: "back", contributionEstimate: 0.5 }] },
  sets: [{ setNumber: 1, isCompleted: true, setType: { multiplier: 1, isIntensifier: false } },
    { setNumber: 2, isCompleted: false, setType: { multiplier: 1, isIntensifier: false } }] };
const result = summarizeHistoricalMesocycle({ mesocycle: block, priorEndDate: null, metrics: [],
  sessions: ["2026-07-03", "2026-07-11"].map(date => ({ mesocycleId: block.id, performedAt: new Date(date), exercises: [exposure] })) });
assert.equal(result.loggedSessions, 2);
assert.equal(result.painfulExposures, 2);
assert.equal(result.muscleDoses[0].actualAverageWeeklyEffectiveSets, 1);
assert.equal(result.muscleDoses[1].actualAverageWeeklyEffectiveSets, 0.5);
assert.equal("weeksWithLoggedDirectWork" in result.muscleDoses[0] && result.muscleDoses[0].weeksWithLoggedDirectWork, 2);
assert.equal("actualAverageWeeklyDirectSets" in result.muscleDoses[1] && result.muscleDoses[1].actualAverageWeeklyDirectSets, 0);
assert.equal(summarizeHistoricalMesocycle({ mesocycle: block, priorEndDate: null, metrics: [], sessions: [] }).muscleDoses[0].actualAverageWeeklyEffectiveSets, null);
console.log("Historical blocks: direct work, indirect credit, symptoms and missing logs passed.");
