import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COACHING_WORKLOADS, getCoachingModelConfig } from "../lib/ai/coaching-models";

const expected = {
  NUTRITION_REVIEW: ["gpt-6.2-sol", "high"],
  NUTRITION_DISCUSSION: ["gpt-6.1-terra", "medium"],
  MESOCYCLE_DESIGN: ["gpt-6.2-sol", "high"],
  PHYSIQUE_CHECKIN: ["gpt-6.2-sol", "high"],
  EXERCISE_PROFILE: ["gpt-6.1-terra", "medium"],
  T1: ["gpt-6-luna", "low"], T2: ["gpt-6.1-terra", "medium"],
  WORKOUT_ANALYSIS: ["gpt-6.1-terra", "medium"], T3_VOLUME: ["gpt-6.2-sol", "high"],
  T3_MESOCYCLE: ["gpt-6.2-sol", "xhigh"],
  WEEKLY_PLAN: ["gpt-6.2-sol", "high"],
};
for (const workload of COACHING_WORKLOADS) {
  const { request, options } = getCoachingModelConfig(workload, { OPENAI_MODEL: "legacy-global-model" });
  assert.deepEqual([request.model, request.reasoning.effort], expected[workload], "Global legacy configuration must not collapse the tier routing");
  assert.equal(request.store, false);
  assert.equal(options.maxRetries, 0);
}
assert.equal(getCoachingModelConfig("T3_VOLUME", { OPENAI_T3_REASONING_EFFORT: "xhigh" }).request.reasoning.effort, "xhigh");
assert.equal(getCoachingModelConfig("T3_MESOCYCLE", { OPENAI_T3_MESO_REASONING_EFFORT: "high" }).request.reasoning.effort, "high");
assert.equal(getCoachingModelConfig("T1", { OPENAI_T2_MODEL: "gpt-6.2-sol" }).request.model, "gpt-6-luna", "Tier overrides must remain isolated");
assert.throws(() => getCoachingModelConfig("T1", { OPENAI_T1_MODEL: " " }), /must not be empty/);
assert.throws(() => getCoachingModelConfig("T2", { OPENAI_T2_MODEL: "unverified-model" }), /supported coaching model/);
assert.throws(() => getCoachingModelConfig("T3_VOLUME", { OPENAI_T3_REASONING_EFFORT: "HIGH\/XHIGH" }), /must be/);

// Regression: every model call must actually forward its tier request and budget.
const files = {
  NUTRITION_REVIEW: "lib/server/nutrition-coach.ts",
  NUTRITION_DISCUSSION: "lib/server/nutrition-coach.ts",
  MESOCYCLE_DESIGN: "lib/server/mesocycle-design.ts",
  PHYSIQUE_CHECKIN: "lib/server/physique-checkins.ts",
  EXERCISE_PROFILE: "lib/server/exercise-mechanics-coach.ts",
  T1: "lib/server/workout-coach-engine.ts", T2: "lib/server/pre-workout-coach.ts",
  WORKOUT_ANALYSIS: "lib/server/ai-workout-analysis.ts", T3_VOLUME: "lib/server/ai-programming-decisions.ts",
  T3_MESOCYCLE: "lib/server/ai-mesocycle-recommendations.ts",
  WEEKLY_PLAN: "lib/server/weekly-coach.ts",
} as const;
for (const workload of COACHING_WORKLOADS) {
  const source = readFileSync(files[workload], "utf8");
  assert.ok(workload === "WEEKLY_PLAN"
    ? source.includes("getWeeklyPlanningModelConfig(Boolean(carried))")
    : source.includes(`getCoachingModelConfig("${workload}")`));
  assert.match(source, /responses\.parse\(\s*\{\s*\.\.\.aiConfig\.request,/);
  assert.match(source, /},\s*aiConfig\.options,?\s*\)/);
  assert.ok(!source.includes("getOpenAIModel"));
}
assert.ok(getCoachingModelConfig("MESOCYCLE_DESIGN", {}).options.timeout + 60_000 <= 300_000);
assert.ok(getCoachingModelConfig("PHYSIQUE_CHECKIN", {}).options.timeout + 60_000 <= 300_000);
const duration = (path: string) => Number(readFileSync(path, "utf8").match(/export const maxDuration = (\d+)/)?.[1]) * 1000;
// Post-workout automation runs workout analysis then T3 volume; meso is manual.
const pipeline = ["WORKOUT_ANALYSIS", "T3_VOLUME"] as const;
assert.ok(pipeline.reduce((sum, workload) => sum + getCoachingModelConfig(workload, {}).options.timeout, 0) + 30_000 <= duration("app/(protected)/log/page.tsx"));
assert.ok(getCoachingModelConfig("T2", {}).options.timeout + 20_000 <= duration("app/api/pre-workout-coach/route.ts"));
assert.ok(getCoachingModelConfig("T3_VOLUME", {}).options.timeout + 30_000 <= duration("app/(protected)/ai-analysis/volume/page.tsx"));
assert.ok(getCoachingModelConfig("WEEKLY_PLAN", {}).options.timeout + 30_000 <= duration("app/(protected)/plan/week/page.tsx"));
for (const page of ["app/(protected)/ai-analysis/mesocycle/page.tsx", "app/(protected)/plan/blocks/page.tsx"]) {
  assert.ok(getCoachingModelConfig("T3_MESOCYCLE", {}).options.timeout + 45_000 <= duration(page));
}
assert.ok(getCoachingModelConfig("T3_VOLUME", {}).options.timeout + 30_000 <= duration("app/(protected)/programs/[programId]/page.tsx"));
assert.ok(!readFileSync("lib/server/automatic-coaching.ts", "utf8").includes("generateMesocycleRecommendationForUser"), "Meso is not part of the sequential automatic pipeline");
console.log("Tier routing, isolated overrides, invalid configuration and route-budget checks passed.");

assert.equal(getCoachingModelConfig("WEEKLY_PLAN", { OPENAI_T3_MODEL: "gpt-5.6-sol", OPENAI_WEEKLY_MODEL: "gpt-6.2-sol" }).request.model, "gpt-6.2-sol");
assert.equal(getCoachingModelConfig("T3_VOLUME", { OPENAI_T3_MODEL: "gpt-5.6-sol", OPENAI_WEEKLY_MODEL: "gpt-6.2-sol" }).request.model, "gpt-5.6-sol");
