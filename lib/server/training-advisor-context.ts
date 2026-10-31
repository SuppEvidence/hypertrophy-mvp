import { getLocalRecoveryContext } from "./local-recovery";
import { mechanicsBasis, summarizeExerciseMechanics } from "@/lib/coaching/exercise-mechanics";
import { isOneOffAlternative } from "@/lib/workouts/one-off-alternative";

import { getUserExercisePrisma } from "@/lib/server/effective-exercise-data";
import { secondaryContributionFor } from "@/lib/coaching/secondary-contribution";
import { requireUserId } from "@/lib/auth/user";

import { isEdtSetType } from "@/lib/coaching/set-type-classification";
import {
  summarizeExerciseExposure,
  summarizeExerciseHistory,
  type ExerciseExposureInput,
} from "@/lib/calculations/training-analytics";

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function round(value: number, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function daysAgo(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date;
}

export async function buildTrainingAdvisorContext() {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);
  const program = await prisma.program.findFirst({
    where: { userId, isActive: true, isArchived: false },
    include: {
      priorityMuscles: { include: { muscle: true } },
      volumeTargets: { include: { muscle: true } },
      mesocycles: {
        where: { isArchived: false },
        orderBy: { startDate: "desc" },
        take: 1,
        include: {
          volumeTargets: { include: { muscle: true } },
          movementVolumeTargets: { include: { movementGroup: true } },
        },
      },
    },
  });

  if (!program) return null;

  const mesocycle = program.mesocycles[0] ?? null;
  const historyStart = mesocycle?.startDate ?? daysAgo(84);
  const [sessions, metrics] = await Promise.all([
    prisma.workoutSession.findMany({
      where: {
        userId,
        programId: program.id,
        status: "COMPLETED",
        performedAt: { gte: historyStart },
      },
      orderBy: { performedAt: "asc" },
      select: {
        id: true,
        performedAt: true,
        template: { select: { id: true, name: true } },
        exercises: {
          orderBy: { sortOrder: "asc" },
          select: {
            id: true,
            exerciseId: true,
            exerciseChoiceIntent: true,
            exercise: {
              select: {
                name: true, setupNotes: true, movementGroupId: true,
                coachingProfiles: { where: { userId }, select: { mechanicsProfile: true, executionSetup: true }, take: 1 },
                movementGroup: { select: { id: true, name: true } },
                primaryMuscles: { include: { muscle: true } },
                secondaryMuscles: { include: { muscle: true } },
              },
            },
            sets: {
              where: { isCompleted: true },
              orderBy: { setNumber: "asc" },
              select: {
                setNumber: true,
                weight: true,
                reps: true,
                rir: true,
                isCompleted: true,
                painFlag: true,
                setType: { select: { name: true, slug: true, multiplier: true, isIntensifier: true } },
              },
            },
          },
        },
      },
    }),
    prisma.metricLog.findMany({
      where: { userId, isDraft: false, loggedAt: { gte: historyStart } },
      orderBy: { loggedAt: "asc" },
      select: {
        loggedAt: true,
        sleepDuration: true,
        sleepQuality: true,
        stress: true,
        readiness: true,
        manualFatigue: true,
        sorenessJointIrritation: true,
        bodyweight: true,
        waist: true,
      },
    }),
  ]);

  const exerciseMap = new Map<string, {
    exerciseId: string;
    exerciseName: string;
    exerciseMechanics: ReturnType<typeof summarizeExerciseMechanics>;
    movementGroup: { id: string; name: string };
    primaryMuscles: Array<{ id: string; name: string }>;
    secondaryMuscles: Array<{ id: string; name: string }>;
    exposures: ExerciseExposureInput[];
  }>();

  const muscleEffectiveSets = new Map<string, number>();
  const movementEffectiveSets = new Map<string, number>();
  const sevenDayStart = daysAgo(7);

  for (const session of sessions) {
    for (const item of session.exercises) {
      const exposure: ExerciseExposureInput = {
        performedAt: session.performedAt,
        loggingMode: isOneOffAlternative(item.exerciseChoiceIntent) ? "ONE_OFF_VOLUME_AND_RIR" : "STANDARD",
        sets: item.sets.map((set) => ({
          setNumber: set.setNumber,
          weight: isEdtSetType(set.setType) ? null : set.weight,
          reps: isEdtSetType(set.setType) ? null : set.reps,
          rir: isEdtSetType(set.setType) && !isOneOffAlternative(item.exerciseChoiceIntent) ? null : set.rir,
          isCompleted: set.isCompleted,
          painFlag: set.painFlag,
          setTypeMultiplier: set.setType.multiplier,
          isIntensifier: set.setType.isIntensifier,
          setTypeName: set.setType.name,
        })),
      };

      const exerciseMechanics = summarizeExerciseMechanics(item.exercise.coachingProfiles[0]?.mechanicsProfile,
        mechanicsBasis(item.exercise, item.exercise.coachingProfiles[0]?.executionSetup ?? null));
      const existing = exerciseMap.get(item.exerciseId);
      if (existing) {
        existing.exposures.push(exposure);
        // Ascending sessions: keep the latest actual setup, never upgrade old evidence retrospectively.
        existing.exerciseMechanics = exerciseMechanics;
      } else {
        exerciseMap.set(item.exerciseId, {
          exerciseId: item.exerciseId,
          exerciseName: item.exercise.name,
          exerciseMechanics,
          movementGroup: item.exercise.movementGroup,
          primaryMuscles: item.exercise.primaryMuscles.map((link) => ({ id: link.muscle.id, name: link.muscle.name })),
          secondaryMuscles: item.exercise.secondaryMuscles.map((link) => ({ id: link.muscle.id, name: link.muscle.name })),
          exposures: [exposure],
        });
      }

      const exposureSummary = summarizeExerciseExposure(exposure);
      const effectiveSets = exposureSummary.effectiveSets;
      if (session.performedAt >= sevenDayStart) {
        movementEffectiveSets.set(
          item.exercise.movementGroup.id,
          (movementEffectiveSets.get(item.exercise.movementGroup.id) ?? 0) + effectiveSets,
        );
        for (const link of item.exercise.primaryMuscles) {
          muscleEffectiveSets.set(link.muscle.id, (muscleEffectiveSets.get(link.muscle.id) ?? 0) + effectiveSets);
        }
        for (const link of item.exercise.secondaryMuscles) {
          muscleEffectiveSets.set(
            link.muscle.id,
            (muscleEffectiveSets.get(link.muscle.id) ?? 0) + effectiveSets * secondaryContributionFor(link),
          );
        }
      }
    }
  }

  const mesocycleTargets = mesocycle?.volumeTargets ?? [];
  const fallbackTargets = program.volumeTargets;
  const targetRows = (mesocycleTargets.length > 0 ? mesocycleTargets : fallbackTargets).map((target) => {
    const isMesocycleTarget = "targetSets" in target;
    const targetSets = isMesocycleTarget ? numberOrNull(target.targetSets) : numberOrNull(target.weeklyTargetSets);
    return {
      muscleId: target.muscleId,
      muscleName: target.muscle.name,
      targetSets,
      minimumSets: numberOrNull(target.minimumSets),
      maximumSets: numberOrNull(target.maximumSets),
      priorityLevel: isMesocycleTarget ? target.priorityLevel : program.priorityMuscles.some((link) => link.muscleId === target.muscleId) ? 1 : 0,
      effectiveSetsLast7Days: round(muscleEffectiveSets.get(target.muscleId) ?? 0, 2),
    };
  });

  const exercises = Array.from(exerciseMap.values()).map((exercise) => ({
    exerciseId: exercise.exerciseId,
    exerciseName: exercise.exerciseName,
    latestExposureMechanics: exercise.exerciseMechanics?.status === "ACCEPTED" ? {
      status: exercise.exerciseMechanics.status,
      movement: exercise.exerciseMechanics.movement,
      resistanceProfile: exercise.exerciseMechanics.resistanceProfile,
      muscleLengthExposure: exercise.exerciseMechanics.muscleLengthExposure,
      stabilityAndFatigue: exercise.exerciseMechanics.stabilityAndFatigue,
      setTypeSuitability: exercise.exerciseMechanics.setTypeSuitability,
    } : exercise.exerciseMechanics,
    movementGroup: exercise.movementGroup,
    primaryMuscles: exercise.primaryMuscles,
    secondaryMuscles: exercise.secondaryMuscles,
    history: summarizeExerciseHistory(exercise.exposures),
    oneOffExposureCount: exercise.exposures.filter(row => row.loggingMode === "ONE_OFF_VOLUME_AND_RIR").length,
    recentExposures: exercise.exposures.slice(-8).map((exposure) => ({
      performedAt: new Date(exposure.performedAt).toISOString(),
      loggingMode: exposure.loggingMode ?? "STANDARD",
      summary: summarizeExerciseExposure(exposure),
      sets: exposure.sets.map((set) => ({
        setNumber: set.setNumber ?? null,
        weight: numberOrNull(set.weight),
        reps: set.reps ?? null,
        observedRir: numberOrNull(set.rir),
        setTypeMultiplier: numberOrNull(set.setTypeMultiplier) ?? 1,
        isIntensifier: Boolean(set.isIntensifier),
        setTypeName: set.setTypeName ?? null,
        painFlag: Boolean(set.painFlag),
      })),
    })),
  }));

  return {
    localRecovery: await getLocalRecoveryContext(userId),
    generatedAt: new Date().toISOString(),
    program: {
      id: program.id,
      name: program.name,
      phase: program.activePhase,
      secondaryContributionPolicy: "PER_EXERCISE_MUSCLE",
    },
    mesocycle: mesocycle
      ? {
          id: mesocycle.id,
          name: mesocycle.name,
          phase: mesocycle.phase,
          startDate: mesocycle.startDate.toISOString(),
          lengthWeeks: mesocycle.lengthWeeks,
        }
      : null,
    volumeTargets: targetRows,
    movementTargets: (mesocycle?.movementVolumeTargets ?? []).map((target) => ({
      movementGroupId: target.movementGroupId,
      movementGroupName: target.movementGroup.name,
      targetSets: numberOrNull(target.targetSets),
      effectiveSetsLast7Days: round(movementEffectiveSets.get(target.movementGroupId) ?? 0, 2),
    })),
    recoveryHistory: metrics.map((metric) => ({
      loggedAt: metric.loggedAt.toISOString(),
      sleepDuration: numberOrNull(metric.sleepDuration),
      sleepQuality: metric.sleepQuality,
      stress: metric.stress,
      readiness: metric.readiness,
      manualFatigue: metric.manualFatigue,
      sorenessJointIrritation: metric.sorenessJointIrritation,
      bodyweight: numberOrNull(metric.bodyweight),
      waist: numberOrNull(metric.waist),
    })),
    exercises,
  };
}
