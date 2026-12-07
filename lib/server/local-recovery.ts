import { exerciseAccessWhere } from "./exercise-catalog-policy";
import { getUserExercisePrisma } from "./effective-exercise-data";
import { isOneOffAlternative } from "@/lib/workouts/one-off-alternative";
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import {
  localSignal,
  readReport,
  observationSchema,
  type LocalReport,
} from "@/lib/recovery/model";
import { stepSummary, shiftDay, validDay } from "@/lib/recovery/dates";

export async function persistLocalReport(
  tx: Prisma.TransactionClient,
  userId: string,
  report: LocalReport,
  source: string,
  sourceId: string,
  observedAt: Date,
) {
  if (report.status === "UNKNOWN") return;
  for (const entry of report.entries) {
    const existing = await tx.localRecoveryIssue.findUnique({
      where: { id: entry.issueId },
    });
    if (existing && existing.userId !== userId)
      throw new Error("Issue not found.");
    if (
      entry.exerciseId &&
      !(await tx.exercise.findFirst({
        where: { id: entry.exerciseId, ...exerciseAccessWhere(userId) },
        select: { id: true },
      }))
    )
      throw new Error("Exercise not found.");
    if (!existing || existing.observedAt <= observedAt) {
      const data = {
        latest: entry,
        observedAt,
        resolvedAt: entry.trend === "RESOLVED" ? observedAt : null,
      };
      if (existing)
        await tx.localRecoveryIssue.updateMany({
          where: { id: existing.id, userId, observedAt: { lte: observedAt } },
          data,
        });
      else
        await tx.localRecoveryIssue.create({
          data: { id: entry.issueId, userId, ...data },
        });
    }
  }
  await tx.localRecoveryCheckin.upsert({
    where: { userId_source_sourceId: { userId, source, sourceId } },
    create: { userId, source, sourceId, observedAt, report },
    update: { observedAt, report, recordedAt: new Date() },
  });
}

export async function getActiveLocalIssues(userId: string, at = new Date()) {
  const rows = await prisma.localRecoveryIssue.findMany({
    where: { userId, resolvedAt: null, observedAt: { lte: at } },
    orderBy: { observedAt: "desc" },
    take: 40,
  });
  return rows.flatMap((row) => {
    const p = observationSchema.safeParse(row.latest);
    return p.success
      ? [{ ...p.data, observedAt: row.observedAt.toISOString() }]
      : [];
  });
}

/** Dated, bounded observations only. No AI, no inferred tissue diagnosis or automatic training change. */
export async function getLocalRecoveryContext(
  userId: string,
  at = new Date(),
  historical = false,
) {
  const [checkins, active] = await Promise.all([
    prisma.localRecoveryCheckin.findMany({
      where: { userId, observedAt: { lte: at }, recordedAt: { lte: at } },
      orderBy: { observedAt: "desc" },
      take: 32,
    }),
    // Current issue snapshots are only suitable for current decisions, not historical backfills.
    !historical ? getActiveLocalIssues(userId, at) : Promise.resolve([]),
  ]);
  const recentTraining =
    active.length ||
    checkins.some((c) => readReport(c.report).status === "REPORTED")
      ? await getUserExercisePrisma(userId).workoutSessionExercise.findMany({
          where: {
            session: {
              userId,
              status: "COMPLETED",
              performedAt: {
                lte: at,
                gte: new Date(at.getTime() - 7 * 86400000),
              },
            },
          },
          orderBy: { session: { performedAt: "desc" } },
          take: 60,
          select: {
            exerciseId: true,
            exerciseChoiceIntent: true,
            session: { select: { performedAt: true } },
            exercise: {
              select: {
                name: true,
                primaryMuscles: {
                  select: { muscle: { select: { name: true } } },
                },
              },
            },
          },
        })
      : [];
  const recentDistinct = [...new Map(
    [...recentTraining].reverse().map((row) => [row.exerciseId, row]),
  ).values()].sort((a, b) => +b.session.performedAt - +a.session.performedAt).slice(0, 12);
  const cutoff = new Date(at.getTime() - 7 * 86400000);
  // Only existence matters for novelty; stop at the first qualifying exposure per exercise.
  const seenEarlier = new Set(recentDistinct.length ? (await prisma.$queryRaw<{ exerciseId: string }[]>`
    SELECT candidate.id AS "exerciseId"
    FROM unnest(ARRAY[${Prisma.join(recentDistinct.map((row) => row.exerciseId))}]::uuid[]) AS candidate(id)
    WHERE EXISTS (
      SELECT 1
      FROM workout_session_exercises exposure
      JOIN workout_sessions session ON session.id = exposure.session_id
      WHERE exposure.exercise_id = candidate.id AND session.user_id = ${userId}::uuid
        AND session.status = 'COMPLETED' AND session.performed_at < ${cutoff}
    )
  `).map((row) => row.exerciseId) : []);
  const recentExerciseContext = recentDistinct
    .map((row) => ({
      exerciseId: row.exerciseId,
      name: row.exercise.name,
      lastRecordedAt: row.session.performedAt.toISOString(),
      primaryMuscleNames: row.exercise.primaryMuscles.map((m) => m.muscle.name),
      hasRecordedExposureBeforeLastSevenDays: seenEarlier.has(row.exerciseId),
      interpretation: isOneOffAlternative(row.exerciseChoiceIntent)
        ? "Temporary alternative; performance/novelty comparisons uncertain"
        : seenEarlier.has(row.exerciseId)
          ? "Earlier recorded exposure exists"
          : "No earlier recorded exposure may suggest novelty, not prove it",
    }));
  const compact = (entry: import("@/lib/recovery/model").LocalObservation) => ({
    ...entry,
    note: entry.note.slice(0, 180),
  });
  const recent = checkins.map((row) => ({
    source: row.source,
    sourceId: row.sourceId,
    observedAt: row.observedAt.toISOString(),
    recordedAt: row.recordedAt.toISOString(),
    ...readReport(row.report),
    entries: readReport(row.report).entries.slice(0, 8).map(compact),
  }));
  return {
    asOf: at.toISOString(),
    recentExerciseContext,
    active: active.map((entry) => ({
      ...compact(entry),
      observedAt: entry.observedAt,
      daysSinceReport: Math.max(
        0,
        Math.floor((at.getTime() - Date.parse(entry.observedAt)) / 86400000),
      ),
      signal: localSignal(entry),
    })),
    latestCheckin: recent[0] ?? null,
    recent: recent.slice(0, 8),
    limitations:
      "Self-reports; missing reports are unknown. Nothing-to-report does not resolve an issue. Symptoms refer to recorded locations, not diagnoses. Older open issues require confirmation. Up to 40 open issues and 32 check-ins read; newest 8 check-ins included, up to 8 entries each, notes shortened to 180 characters. Existing workout pain flags may overlap these reports: count each exposure once. Compare existing exposure and intervention history; no automatic volume reduction.",
  };
}

export async function getActivityContext(userId: string, today: string) {
  if (!validDay(today)) throw new Error("Invalid activity date.");
  const start = new Date(`${shiftDay(today, 1)}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 56);
  const [activity, legacy] = await Promise.all([
    prisma.dailyActivity.findMany({
      where: {
        userId,
        date: { gte: start, lt: new Date(`${shiftDay(today, 1)}T00:00:00Z`) },
      },
      orderBy: { date: "desc" },
    }),
    prisma.metricLog.findMany({
      where: {
        userId,
        isDraft: false,
        steps: { not: null },
        loggedAt: {
          gte: start,
          lt: new Date(`${shiftDay(today, 1)}T00:00:00Z`),
        },
      },
      orderBy: [{ loggedAt: "desc" }, { updatedAt: "desc" }],
      take: 500,
      select: { loggedAt: true, steps: true },
    }),
  ]);
  const days = new Map<string, number>();
  for (const row of legacy) {
    const key = row.loggedAt.toISOString().slice(0, 10);
    if (!days.has(key)) days.set(key, row.steps!);
  }
  for (const row of activity)
    days.set(row.date.toISOString().slice(0, 10), row.steps);
  const rows = [...days]
    .map(([date, steps]) => ({ date, steps }))
    .sort((a, b) => b.date.localeCompare(a.date));
  return {
    rollingSevenDays: stepSummary(rows, today),
    completedDays: rows.filter((row) => row.date < today),
    editableDays: rows,
    interpretation:
      "Daily activity overrides legacy metric steps on the same date. Current day excluded. Missing days are unknown, never zero; averages include recorded days only.",
  };
}
