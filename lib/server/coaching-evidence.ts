import { exposureSessionItems } from "@/lib/coaching/comparable-exposure";
import { summarizeExposureTolerance, type ExposurePhase } from "@/lib/coaching/exposure-tolerance";
import { isOneOffAlternative } from "@/lib/workouts/one-off-alternative";

import { getUserExercisePrisma } from "@/lib/server/effective-exercise-data";

import type { ExerciseExposureInput } from "@/lib/calculations/training-analytics";
import { inferLocalReadiness, summarizeGlobalRecovery } from "@/lib/coaching/pre-workout-coach-policy";
import { isEdtSetType } from "@/lib/coaching/set-type-classification";

function numberOrNull(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value); return Number.isFinite(n) ? n : null;
}
type HistoryRow = Awaited<ReturnType<typeof loadCoachingHistory>>[number];

function executionCompromised(value: unknown) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && (value as Record<string, unknown>).executionCompromised === true);
}

export async function loadCoachingHistory(userId: string, programId: string | null, since: Date) {
  const prisma = getUserExercisePrisma(userId);
  return prisma.workoutSessionExercise.findMany({
    where: { session: { userId, ...(programId ? { programId } : {}), status: "COMPLETED", performedAt: { gte: since, lte: new Date() } } },
    orderBy: { session: { performedAt: "desc" } },
    take: 500,
    select: {
      id: true, muscleSnapshot: true,
      exerciseId: true,
      exerciseChoiceIntent: true,
      templateExerciseId: true,
      painFlag: true,
      painImpact: true,
      exercise: { select: { name: true, movementGroupId: true,
        primaryMuscles: { select: { muscleId: true } }, secondaryMuscles: { select: { muscleId: true, contributionEstimate: true } },
      } },
      session: { select: { templateId: true, programId: true, mesocycleId: true, performedAt: true, exercises: exposureSessionItems } },
      sets: {
        where: { isCompleted: true }, orderBy: { setNumber: "asc" },
        select: {
          setNumber: true, setTypeId: true, startedAt: true, endedAt: true, weight: true, reps: true, rir: true, painFlag: true, intensifierDetails: true,
          setType: { select: { multiplier: true, isIntensifier: true, slug: true, name: true } },
        },
      },
    },
  });
}

export function coachingExposure(row: HistoryRow): ExerciseExposureInput {
  return {
    performedAt: row.session.performedAt,
    loggingMode: isOneOffAlternative(row.exerciseChoiceIntent) ? "ONE_OFF_VOLUME_AND_RIR" : "STANDARD",
    sets: row.sets.map((set) => {
      const comparable = !isOneOffAlternative(row.exerciseChoiceIntent) && !set.setType.isIntensifier && !isEdtSetType(set.setType) && !executionCompromised(set.intensifierDetails);
      return {
        setNumber: set.setNumber,
        weight: comparable ? set.weight : null,
        reps: comparable ? set.reps : null,
        rir: comparable || isOneOffAlternative(row.exerciseChoiceIntent) ? set.rir : null,
        isCompleted: true,
        painFlag: set.painFlag || row.painFlag,
        setTypeMultiplier: set.setType.multiplier,
        isIntensifier: set.setType.isIntensifier,
      };
    }),
  };
}

export function summarizeMovementReadiness(args: {
  movementGroups: Array<{ id: string; name: string }>;
  history: HistoryRow[];
  globalRecoveryStatus: ReturnType<typeof summarizeGlobalRecovery>["status"];
  now: Date;
  timeline?: ExposurePhase[];
}) {
  const comparisons = summarizeExposureTolerance(args.history, args.timeline);
  return args.movementGroups.map((movement) => {
    const rows = args.history.filter((row) => row.exercise.movementGroupId === movement.id);
    const latest = rows[0]?.session.performedAt ?? null;
    const cutoff48 = args.now.getTime() - 48 * 3_600_000;
    const cutoff72 = args.now.getTime() - 72 * 3_600_000;
    const cutoff14d = args.now.getTime() - 14 * 86_400_000;
    const effectiveSetsSince = (cutoff: number) => rows
      .filter((row) => row.session.performedAt.getTime() >= cutoff)
      .reduce((sum, row) => sum + row.sets.reduce((setSum, set) => setSum + Math.max(0, Number(set.setType.multiplier)), 0), 0);
    const recent = rows.filter((row) => row.session.performedAt.getTime() >= cutoff14d);
    const matched = comparisons.exerciseResponses.filter(row => row.movementPatternId === movement.id);
    const downwardExerciseSignals = matched.filter(row => {
      const pairs = row.recentTransitions.filter(pair => pair.quality === "MATCHED" &&
        pair.nextPhaseStart === row.summaryPhaseStart && pair.nextPerformanceChangePct !== null &&
        Date.parse(pair.nextDate) >= cutoff14d - 86_400_000);
      return pairs.length >= 2 && pairs.slice(-2).every(pair => pair.nextPerformanceChangePct! < -2);
    }).length;
    return inferLocalReadiness({
      movementGroupId: movement.id,
      movementGroupName: movement.name,
      hoursSinceLastExposure: latest ? Math.max(0, (args.now.getTime() - latest.getTime()) / 3_600_000) : null,
      effectiveSetsLast48h: effectiveSetsSince(cutoff48),
      effectiveSetsLast72h: effectiveSetsSince(cutoff72),
      performanceExposureCount: matched.reduce((sum, row) => sum + row.afterRegular.comparable + row.afterIntensified.comparable, 0),
      downwardExerciseSignals,
      recentPainSets: 0,
      recentPainExposures: recent.filter((row) => row.painFlag || row.sets.some((set) => set.painFlag)).length,
      recentCompromisedSets: recent.reduce((sum, row) => sum + row.sets.filter((set) => executionCompromised(set.intensifierDetails)).length, 0),
      globalRecoveryStatus: args.globalRecoveryStatus,
    });
  });
}
