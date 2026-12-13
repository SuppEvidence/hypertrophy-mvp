import { weeklyDoseBand } from "./weekly-adaptation";
import type { WeeklyCoachPlan, WeeklyExercise } from "./weekly-coach-policy";

type Goal = { id: string; name: string; priority: string; target: number; lower?: number; upper?: number };
type Options = {
  plan: WeeklyCoachPlan; goals: Goal[]; exercises: WeeklyExercise[];
  regularSetTypeIds: string[]; blockedExerciseIds: Set<string>;
  totals: (plan: WeeklyCoachPlan) => Record<string, number>;
  valid: (plan: WeeklyCoachPlan) => boolean;
};

/** Bounded additions to existing slots only. Targets guide the draft, never its validity. */
export function reconcileWeeklyDose(input: Options) {
  let plan = input.plan;
  const changes: string[] = [];
  const touched = new Set<string>();
  const adjustedMuscles = new Set<string>();
  const protectedGoals = new Set(plan.doseReviews?.filter(r => r.reason.trim()).map(r => r.muscleId));
  const exercises = new Map(input.exercises.map(e => [e.id, e]));
  const goals = input.goals.filter(g => ["SPECIALIZE", "GROW", "MAINTAIN"].includes(g.priority) && g.target > 0).map(g => ({ ...g, ...weeklyDoseBand(g.target, g.lower, g.upper) }));
  for (let step = 0; step < 2; step++) {
    const before = input.totals(plan);
    let best: { plan: WeeklyCoachPlan; date: string; note: string; score: number; muscleIds: string[] } | undefined;
    for (const [di, day] of plan.workouts.entries()) {
      if (touched.has(day.id) || day.estimatedMinutes == null) continue;
      const count = day.items.reduce((sum, item) => sum + item.sets, 0);
      const minutes = day.estimatedMinutes + Math.max(4, Math.ceil(day.estimatedMinutes / count));
      if (minutes > day.durationMinutes || count >= 36) continue;
      for (const [ii, item] of day.items.entries()) {
        const exercise = exercises.get(item.exerciseId);
        const regular = item.setTypeIds.find(id => input.regularSetTypeIds.includes(id));
        if (!exercise || exercise.avoided || input.blockedExerciseIds.has(exercise.id) || !regular || item.sets >= 8) continue;
        if ([...exercise.primaryMuscleIds, ...exercise.secondaryMuscles.filter(m => m.fraction > 0).map(m => m.muscleId)].some(id => protectedGoals.has(id))) continue;
        const proposed = structuredClone(plan);
        const workout = proposed.workouts[di];
        workout.estimatedMinutes = minutes;
        const slot = workout.items[ii];
        slot.sets++;
        slot.setTypeIds.push(regular);
        const after = input.totals(proposed);
        const improvements = goals.filter(g => exercise.primaryMuscleIds.includes(g.id) &&
          g.lower - (before[g.id] ?? 0) > 0.1 &&
          Math.abs(g.target - (before[g.id] ?? 0)) - Math.abs(g.target - (after[g.id] ?? 0)) > 0.1);
        if (!improvements.length) continue;
        if (input.goals.some(g => {
          const a = after[g.id] ?? 0, b = before[g.id] ?? 0;
          if (a <= b) return false;
          if (g.priority === "INDIRECT_ONLY") return exercise.primaryMuscleIds.includes(g.id);
          const { upper } = weeklyDoseBand(g.target, g.lower, g.upper);
          const ceiling = g.upper == null ? g.target + 0.5 : upper;
          return g.target > 0 && a > Math.max(b, ceiling) + 1e-8;
        })) continue;
        const score = improvements.reduce((sum,g) => sum + (g.priority === "SPECIALIZE" ? 4 : g.priority === "GROW" ? 2 : 1) *
          (Math.abs(g.target - (before[g.id] ?? 0)) - Math.abs(g.target - (after[g.id] ?? 0))), 0);
        if ((best && score <= best.score) || !input.valid(proposed)) continue;
        const note = `Added one regular set to ${exercise.name ?? "an existing exercise"} on ${day.date}: ${improvements.map(g => `${g.name} ${(before[g.id] ?? 0).toFixed(1)} → ${(after[g.id] ?? 0).toFixed(1)} (target ${g.target.toFixed(1)})`).join(", ")}. Estimated session: ${minutes} min.`;
        best = { plan: proposed, date: day.id, note, score, muscleIds: improvements.map(g => g.id) };
      }
    }
    if (!best) break;
    plan = best.plan;
    touched.add(best.date);
    changes.push(best.note);
    best.muscleIds.forEach(id => adjustedMuscles.add(id));
  }
  return { plan, changes, adjustedMuscles };
}
