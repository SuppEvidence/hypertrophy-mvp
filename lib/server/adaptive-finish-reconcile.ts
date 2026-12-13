import "server-only";

import { Prisma } from "@prisma/client";
import { applyMovedWork, completedAdaptiveSets, readAdaptiveFinish, summaryObject } from "@/lib/coaching/adaptive-finish";
import { coachedWeek, helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";
import { parseMissedOccurrenceIds, parseWeeklyCoachPlan, weeklyOccurrenceFromSummary } from "@/lib/coaching/weekly-coach-runtime";

/** Same plan-before-session lock order for starts, acceptance, and finalization. */
export async function lockWeeklyStart(tx: Prisma.TransactionClient, userId: string, programId: string, occurrenceId: string, expectedVersion?: string) {
  const week = coachedWeek();
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM weekly_coach_plans
    WHERE user_id = ${userId}::uuid AND program_id = ${programId}::uuid AND week_start = ${week.dbWeekStart}::date AND status='APPROVED' FOR UPDATE`;
  if (!locked.length) return false;
  const record = await tx.weeklyCoachPlan.findUnique({ where: { id: locked[0].id } });
  if (!record || (expectedVersion && record.updatedAt.toISOString() !== expectedVersion) ||
      parseMissedOccurrenceIds(record.missedIds).includes(occurrenceId) ||
      !(parseWeeklyCoachPlan(record.allocation) ?? parseWeeklyCoachPlan(record.proposal))?.workouts.some(day => day.id === occurrenceId)) return false;
  const sessions = await tx.workoutSession.findMany({ where: { userId, programId, performedAt: { gte: week.start, lt: week.end } },
    select: { status: true, prescriptionSummary: true } });
  return !sessions.some(row => weeklyOccurrenceFromSummary(row.prescriptionSummary) === occurrenceId ||
    (row.status === "DRAFT" && readAdaptiveFinish(row.prescriptionSummary)?.kind === "MOVE" &&
      readAdaptiveFinish(row.prescriptionSummary)?.sourceDayId === occurrenceId));
}

export async function reconcileAdaptiveFinish(tx: Prisma.TransactionClient, session: {
  id: string; userId: string; programId: string; performedAt: Date; prescriptionSummary: Prisma.JsonValue | null;
}) {
  const marker = readAdaptiveFinish(session.prescriptionSummary);
  if (!marker) return {};
  const week = coachedWeek();
  const item = await tx.workoutSessionExercise.findFirst({ where: { id: marker.itemId, sessionId: session.id },
    select: { exerciseId: true, exerciseChoiceIntent: true, sets: { select: { isCompleted: true, setNumber: true, setTypeId: true } } } });
  const done = item?.exerciseId === marker.exerciseId && item.exerciseChoiceIntent === "TEMPORARY" ? completedAdaptiveSets(marker, item.sets) : 0;
  let credited = 0;
  let releasedDay: string | undefined;
  if (marker.kind === "MOVE" && done && coachedWeek(session.performedAt).weekStart === week.weekStart) {
    const record = await tx.weeklyCoachPlan.findFirst({ where: { id: marker.planId, userId: session.userId, programId: session.programId,
      weekStart: week.dbWeekStart, status: "APPROVED" } });
    const plan = record && (parseWeeklyCoachPlan(record.allocation) ?? parseWeeklyCoachPlan(record.proposal));
    if (record && plan) {
      const sessions = await tx.workoutSession.findMany({ where: { userId: session.userId, programId: session.programId,
        performedAt: { gte: week.start, lt: week.end } }, select: { prescriptionSummary: true } });
      const locked = new Set([...parseMissedOccurrenceIds(record.missedIds), ...sessions.flatMap(row => {
        const id = weeklyOccurrenceFromSummary(row.prescriptionSummary);
        return id ? [id] : [];
      })]);
      const updated = applyMovedWork(plan, marker, done, locked, helsinkiDate());
      if (updated) {
        releasedDay = updated.releasedDay;
        credited = done;
        const adaptiveChanges = [...(plan.adaptiveChanges ?? []), { sessionId: session.id, exerciseId: marker.exerciseId,
          sourceDayId: marker.sourceDayId, from: plan.workouts.find(day => day.id === marker.sourceDayId)!.date,
          to: helsinkiDate(), sets: done, released: Boolean(releasedDay) }];
        await tx.weeklyCoachPlan.update({ where: { id: record.id }, data: {
          allocation: { ...updated.plan, adaptiveChanges } as unknown as Prisma.InputJsonValue,
        } });
      }
    }
  }
  return { prescriptionSummary: {
    ...summaryObject(session.prescriptionSummary), adaptiveFinish: { ...marker, done, credited, ...(releasedDay ? { releasedDay } : {}) },
  } as Prisma.InputJsonValue };
}
