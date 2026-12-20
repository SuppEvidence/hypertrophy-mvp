
import { bodybuildingTargetWhere } from "@/lib/muscles/bodybuilding-targets";
import { getUserExercisePrisma } from "@/lib/server/effective-exercise-data";

import { phaseLabels, programTypeLabels, volumeWindowLabels } from "@/lib/programs/options";
import {
  buildBodyMetricContext,
  buildFatigueTrend,
  buildIntensifierSummary,
  buildMovementCoverage,
  buildMuscleVolumeRows,
  buildPerformanceTrend,
  selectedWindowDays,
  selectedWindowStart,
} from "@/lib/calculations/dashboard";

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function dateOnly(value: Date) {
  return value.toISOString().slice(0, 10);
}

function daysBetween(start: Date, end: Date) {
  return Math.ceil((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
}

async function getDashboardMesocycle(programId: string, userId: string) {
  const prisma = getUserExercisePrisma(userId);
  const now = new Date();
  const mesocycles = await prisma.programMesocycle.findMany({
    where: { programId, userId, isArchived: false },
    orderBy: { startDate: "desc" },
    take: 12,
    select: { id: true, name: true, phase: true, startDate: true, lengthWeeks: true,
      actualEndDate: true, notes: true, t3EvaluationStatus: true, t3ActivatedAt: true },

  });

  if (mesocycles.length === 0) return null;

  const withDates = mesocycles.map((mesocycle) => {
    const plannedEndExclusive = addDays(
      mesocycle.startDate,
      mesocycle.lengthWeeks * 7,
    );
    const effectiveEndExclusive = mesocycle.actualEndDate
      ? addDays(mesocycle.actualEndDate, 1)
      : plannedEndExclusive;

    return {
      ...mesocycle,
      plannedEndExclusive,
      effectiveEndExclusive,
      plannedEndDate: addDays(plannedEndExclusive, -1),
      effectiveEndDate: addDays(effectiveEndExclusive, -1),
    };
  });

  const current = withDates.find(
    (mesocycle) =>
      !mesocycle.actualEndDate &&
      mesocycle.startDate <= now &&
      mesocycle.plannedEndExclusive > now,
  );
  const upcoming = [...withDates]
    .reverse()
    .find(
      (mesocycle) =>
        !mesocycle.actualEndDate && mesocycle.startDate > now,
    );
  const selected = current ?? upcoming ?? withDates[0];
  if (!selected) return null;

  const isCompleted =
    Boolean(selected.actualEndDate) || selected.plannedEndExclusive <= now;
  const totalDays = Math.max(
    daysBetween(selected.startDate, selected.effectiveEndExclusive),
    1,
  );
  const elapsedDays = isCompleted
    ? totalDays
    : Math.min(
        Math.max(daysBetween(selected.startDate, now), 0),
        totalDays,
      );
  const currentWeek =
    selected.startDate <= now
      ? Math.min(
          Math.floor(Math.max(elapsedDays - 1, 0) / 7) + 1,
          selected.lengthWeeks,
        )
      : 0;
  const daysRemaining =
    !isCompleted && selected.effectiveEndExclusive > now
      ? Math.max(daysBetween(now, selected.effectiveEndExclusive), 0)
      : 0;
  const status = current
    ? "Current"
    : selected.startDate > now
      ? "Upcoming"
      : "Completed";

  return {
    id: selected.id,
    name: selected.name,
    phaseLabel: phaseLabels[selected.phase],
    status,
    startDate: dateOnly(selected.startDate),
    endDate: dateOnly(selected.effectiveEndDate),
    plannedEndDate: dateOnly(selected.plannedEndDate),
    endedEarly: Boolean(
      selected.actualEndDate && selected.actualEndDate < selected.plannedEndDate,
    ),
    lengthWeeks: selected.lengthWeeks,
    currentWeek,
    daysRemaining,
    progressPct: isCompleted
      ? 100
      : Math.round((elapsedDays / totalDays) * 100),
    notes: selected.notes ?? "",
    t3EvaluationStatus: selected.t3EvaluationStatus,
    t3Activated: Boolean(selected.t3ActivatedAt),
  };
}

export async function getVolumeReviewBlock(userId: string) {
  const prisma = getUserExercisePrisma(userId);
  const program = await prisma.program.findFirst({
    where: { userId, isActive: true, isArchived: false },
    select: { id: true },
  });
  const selected = program ? await getDashboardMesocycle(program.id, userId) : null;
  if (selected?.status !== "Current") return { program, mesocycle: null };
  const mesocycle = await prisma.programMesocycle.findFirst({
    where: { id: selected.id, userId },
    include: { musclePriorities: { where: { muscle: bodybuildingTargetWhere }, include: { muscle: true }, orderBy: { muscle: { sortOrder: "asc" } } } },
  });
  return { program, mesocycle };
}

export async function getDashboardData(userId: string, purpose: "progress" | "volume" = "progress") {
  const prisma = getUserExercisePrisma(userId);
  const activeProgram = await prisma.program.findFirst({
    where: { userId, isActive: true, isArchived: false },
    include: {
      priorityMuscles: {
        include: { muscle: true },
        orderBy: { muscle: { sortOrder: "asc" } },
      },
      volumeTargets: {
        include: { muscle: true },
        orderBy: { muscle: { sortOrder: "asc" } },
      },
    },
  });

  const windowDays = activeProgram ? selectedWindowDays(activeProgram) : null;
  const windowStart = windowDays === null ? null : selectedWindowStart(new Date(), windowDays);
  const [strictSessions, metrics, mesocycle] = await Promise.all([
    activeProgram && windowStart ?
    prisma.workoutSession.findMany({
      where: {
        userId,
        programId: activeProgram.id,
        status: "COMPLETED",
        performedAt: { gte: windowStart },
      },
      orderBy: { performedAt: "asc" },
      select: {
        id: true,
        performedAt: true,
        templateId: true,
        exercises: {
          orderBy: { sortOrder: "asc" },
          select: {
            exerciseId: true,
            completedSets: true,
            stimulusSetType: {
              select: { multiplier: true, isIntensifier: true },
            },
            exercise: {
              select: {
                name: true,
                movementGroup: {
                  select: { id: true, name: true, sortOrder: true },
                },
                primaryMuscles: {
                  orderBy: { muscle: { sortOrder: "asc" } },
                  select: {
                    muscleId: true,
                    muscle: { select: { name: true, sortOrder: true } },
                  },
                },
                secondaryMuscles: {
                  orderBy: { muscle: { sortOrder: "asc" } },
                  select: {
                    muscleId: true,
                    contributionEstimate: true,
                    muscle: { select: { name: true, sortOrder: true } },
                  },
                },
              },
            },
            sets: {
              orderBy: { setNumber: "asc" },
              select: {
                setNumber: true,
                weight: true,
                reps: true,
                isCompleted: true,
                setType: {
                  select: { multiplier: true, isIntensifier: true },
                },
              },
            },
          },
        },
      },
    }) : Promise.resolve([]),
    prisma.metricLog.findMany({
      where: { userId, isDraft: false },
      orderBy: { loggedAt: "desc" },
      take: 30,
      select: {
        loggedAt: true,
        bodyweight: true,
        waist: true,
        sleepDuration: true,
        sleepQuality: true,
        stress: true,
        readiness: true,
        manualFatigue: true,
        sorenessJointIrritation: true,
      },
    }),
    activeProgram && purpose === "volume" ? getDashboardMesocycle(activeProgram.id, userId) : Promise.resolve(null),
  ]);
  const volumeRows = activeProgram ? buildMuscleVolumeRows(activeProgram, strictSessions) : [];
  const fatigueTrend = buildFatigueTrend(metrics);
  const performanceTrend = buildPerformanceTrend(purpose === "progress" ? strictSessions : []);
  const intensifiers = buildIntensifierSummary(strictSessions);
  const movementCoverage = buildMovementCoverage(strictSessions);
  const bodyMetrics = buildBodyMetricContext(metrics);

  return {
    activeProgram: activeProgram ? {
      id: activeProgram.id,
      name: activeProgram.name,
      typeLabel: programTypeLabels[activeProgram.programType],
      phaseLabel: phaseLabels[activeProgram.activePhase],
      volumeWindowLabel: volumeWindowLabels[activeProgram.volumeWindowType],
      templateCount: activeProgram.templateCount,
      priorityMuscles: activeProgram.priorityMuscles.map(
        (link) => link.muscle.name,
      ),
    } : null,
    windowDays,
    windowStart: windowStart?.toISOString() ?? null,
    volumeRows,
    fatigueTrend,
    performanceTrend,
    intensifiers,
    movementCoverage,
    bodyMetrics,
    completedSessionsCount: strictSessions.length,
    mesocycle,
  };
}
