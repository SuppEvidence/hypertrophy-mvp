import { z } from "zod";
import type { WeeklyCoachPlan } from "./weekly-coach-policy";

export const finishChoiceSchema = z.object({
  kind: z.enum(["MOVE", "TRIAL"]),
  exerciseId: z.string().uuid(),
  sourceDayId: z.string().uuid(),
  sourceSlotId: z.string().max(160),
  setTypeIds: z.array(z.string().uuid()).min(1).max(2),
});
export type FinishChoice = z.infer<typeof finishChoiceSchema>;
export const finishRecordSchema = finishChoiceSchema.extend({
  itemId: z.string().uuid(),
  planId: z.string().uuid(),
  done: z.number().int().min(0).max(2).optional(),
  credited: z.number().int().min(0).max(2).optional(),
  releasedDay: z.string().optional(),
  reason: z.string().max(400),
});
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
