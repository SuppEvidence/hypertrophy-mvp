import "server-only";
import { cache } from "react";
import { prisma } from "@/lib/db/prisma";
import { parseWeeklyCoachPlan, parseMissedOccurrenceIds, weeklyOccurrenceFromSummary } from "@/lib/coaching/weekly-coach-runtime";
import { coachedWeek } from "@/lib/coaching/weekly-coach-calendar";

async function loadApprovedWeek(userId: string, programId: string) {
  const week = coachedWeek();
  const record = await prisma.weeklyCoachPlan.findUnique({ where: { programId_weekStart: { programId, weekStart: week.dbWeekStart } } });
  const plan = record?.status === "APPROVED" && record.userId === userId ? parseWeeklyCoachPlan(record.proposal) : null;
  if (!plan) return null;
  const sessions = await prisma.workoutSession.findMany({ where: { userId, programId, performedAt: { gte: week.start, lt: week.end } },
      select: { prescriptionSummary: true, status: true } });
  const startedIds = sessions.map((session) => weeklyOccurrenceFromSummary(session.prescriptionSummary)).filter((id): id is string => Boolean(id));
  const completedIds = sessions.filter((session) => session.status === "COMPLETED").flatMap((session) => {
    const id = weeklyOccurrenceFromSummary(session.prescriptionSummary); return id ? [id] : [];
  });
  const missedIds = parseMissedOccurrenceIds(record?.missedIds);
  const allocation = parseWeeklyCoachPlan(record?.allocation) ?? plan;
  const distribution = { workouts: allocation.workouts, unallocatedSets: record?.unallocated ?? 0 };
  return { record, plan: allocation, missedIds, startedIds, completedIds, distribution };
}

// Reuse the week snapshot within a server render; server actions still load fresh state.
export const readApprovedWeek = cache(loadApprovedWeek);

export async function readApprovedOccurrence(userId: string, programId: string, occurrenceId: string) {
  const week = await readApprovedWeek(userId, programId);
  if (!week || week.missedIds.includes(occurrenceId) || week.startedIds.includes(occurrenceId)) return null;
  const occurrence = week.distribution.workouts.find((item) => item.id === occurrenceId);
  return occurrence ? { occurrence, plan: week.plan, mesocycleId: week.record!.mesocycleId, weekStart: week.plan.weekStart, updatedAt: week.record!.updatedAt } : null;
}
