import { z } from "zod";
import type { WeeklyCoachPlan } from "./weekly-coach-policy";

const finishChoice = z.object({
  exerciseId: z.string().uuid(),
  setTypeIds: z.array(z.string().uuid()).min(1).max(2),
});
const source = { sourceDayId: z.string().uuid(), sourceSlotId: z.string().max(160) };
const moveChoice = finishChoice.extend({ kind: z.literal("MOVE"), ...source });
const trialChoice = finishChoice.extend({ kind: z.literal("TRIAL"),
  // Older trial records carried a later slot. New library trials have no source.
  sourceDayId: source.sourceDayId.optional(), sourceSlotId: source.sourceSlotId.optional(),
});
export const finishChoiceSchema = z.discriminatedUnion("kind", [moveChoice, trialChoice]);
export type FinishChoice = z.infer<typeof finishChoiceSchema>;
const record = {
  itemId: z.string().uuid(),
  planId: z.string().uuid(),
  done: z.number().int().min(0).max(2).optional(),
  credited: z.number().int().min(0).max(2).optional(),
  releasedDay: z.string().optional(),
  reason: z.string().max(400),
};
export const finishRecordSchema = z.discriminatedUnion("kind", [moveChoice.extend(record), trialChoice.extend(record)]);
export type FinishRecord = z.infer<typeof finishRecordSchema>;

export function summaryObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export function readAdaptiveFinish(summary: unknown) {
  const marker = finishRecordSchema.safeParse(summaryObject(summary).adaptiveFinish);
  return marker.success ? marker.data : null;
}

type SetIdentity = { isCompleted: boolean; setNumber: number; setTypeId: string };
export function completedAdaptiveSets(marker: FinishRecord, sets: SetIdentity[]) {
  return sets.filter(set => set.isCompleted && marker.setTypeIds[set.setNumber - 1] === set.setTypeId).length;
}

/** Adjust only the exact, still-open source. Unlogged work stays there. */
export function applyMovedWork(plan: WeeklyCoachPlan, marker: FinishRecord, done: number, lockedIds: ReadonlySet<string>, today: string) {
  if (marker.kind !== "MOVE" || !done || done > marker.setTypeIds.length || lockedIds.has(marker.sourceDayId)) return null;
  const source = plan.workouts.find(day => day.id === marker.sourceDayId && day.date > today);
  const slot = source?.items.find(item => item.sourceSlotId === marker.sourceSlotId && item.exerciseId === marker.exerciseId);
  if (!source || !slot || slot.sets < marker.setTypeIds.length ||
      marker.setTypeIds.some((id, i) => slot.setTypeIds[slot.setTypeIds.length - marker.setTypeIds.length + i] !== id)) return null;
  const items = source.items.flatMap(item => item !== slot ? [item] : item.sets === done ? [] : [{
    ...item, sets: item.sets - done, setTypeIds: item.setTypeIds.slice(0, -done),
    reason: `${done} ${done === 1 ? "set moved" : "sets moved"} to ${today}; remaining work stays here.`,
  }]);
  return {
    plan: { ...plan, userEdited: true, doseReviews: undefined, workouts: plan.workouts.flatMap(day => day !== source ? [day] :
      items.length ? [{ ...day, items, estimatedMinutes: null }] : []) },
    releasedDay: items.length ? undefined : source.date,
  };
}

export function spacingAllowsMove(priorGap: number, nextGap: number, originalNextGap: number) {
  // Date-only evidence cannot show the exact hours, so don't automatically crowd exposures.
  return priorGap >= 2 && nextGap >= Math.min(2, originalNextGap);
}


type TrialGoal = { muscleId: string; priority: string; preferred: number; upper: number };
export function adaptiveTrialDose(input: {
  goals: TrialGoal[];
  primary: string[];
  secondary: { muscleId: string; fraction: number }[];
  trainedToday: ReadonlySet<string>;
  projected: (id: string) => number;
  today: Record<string, number>;
  maxSets: 1 | 2;
  previouslyTolerated: boolean;
}) {
  const { goals, primary, secondary, trainedToday, projected, today, maxSets, previouslyTolerated } = input;
  const target = goals.filter(row => primary.includes(row.muscleId) && trainedToday.has(row.muscleId) &&
      (row.priority === "GROW" || row.priority === "SPECIALIZE"))
    .sort((a, b) => Number(b.priority === "SPECIALIZE") - Number(a.priority === "SPECIALIZE") ||
      (b.preferred - projected(b.muscleId)) - (a.preferred - projected(a.muscleId)))[0];
  if (!target) return null;
  const fits = (sets: number) => primary.every(id => (today[id] ?? 0) + sets <= 6) &&
    goals.every(goal => {
      const isPrimary = primary.includes(goal.muscleId);
      const credit = isPrimary ? 1 : secondary.find(link => link.muscleId === goal.muscleId)?.fraction ?? 0;
      if (!credit) return true;
      if (goal.priority === "INDIRECT_ONLY") return !isPrimary;
      return projected(goal.muscleId) + sets * credit <= goal.upper + 0.0001;
    });
  if (!fits(1)) return null;
  // Above the preferred dose, only offer the smallest trial within the useful range.
  const sets = previouslyTolerated && maxSets === 2 && projected(target.muscleId) + 2 <= target.preferred + 0.0001 && fits(2) ? 2 : 1;
  return { target, sets };
}


type TrialExercise = Extract<FinishChoice, { kind: "TRIAL" }> & { name: string; minutes: number; reason: string };
export type TrialPattern = {
  id: string; name: string; muscleName: string; minSets: number; maxSets: number; exercises: TrialExercise[];
};

/** Candidates arrive in coaching order; the first group is the recommended pattern. */
export function groupAdaptiveTrials(trials: (TrialExercise & {
  patternId: string; patternName: string; muscleId: string; muscleName: string;
})[]): TrialPattern[] {
  const groups = new Map<string, TrialPattern>();
  for (const trial of trials) {
    const { patternId, patternName, muscleId, muscleName, kind, exerciseId, setTypeIds, name, minutes, reason } = trial;
    const id = `${muscleId}:${patternId}`;
    const count = setTypeIds.length;
    const exercise = { kind, exerciseId, setTypeIds, name, minutes, reason };
    const group = groups.get(id);
    if (group) {
      group.exercises.push(exercise);
      group.minSets = Math.min(group.minSets, count);
      group.maxSets = Math.max(group.maxSets, count);
    } else {
      groups.set(id, { id, name: patternName, muscleName, minSets: count, maxSets: count, exercises: [exercise] });
    }
  }
  return [...groups.values()];
}
