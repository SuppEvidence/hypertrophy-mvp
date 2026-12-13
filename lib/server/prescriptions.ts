"use server";
import { coachedWeek } from "@/lib/coaching/weekly-coach-calendar";

import { WeeklyWorkoutUnavailableError } from "@/lib/coaching/weekly-workout-error";
import { designExcludedExerciseIds } from "@/lib/mesocycle-design/handoff";

import { getUserExercisePrisma } from "@/lib/server/effective-exercise-data";


import { activeExerciseWhere } from "@/lib/server/exercise-catalog-policy";


import { volumeWindowDays } from "@/lib/programs/options";
import { generateMesocyclePrescriptionWithQuickOverrides as generateMesocyclePrescription } from "@/lib/planning/mesocycleQuickOverrides";
import { applyWeeklyMissedWorkoutPlan, parseStoredWeeklyPlan } from "@/lib/templates/weeklyPlan";
import { applyWeeklyCoachOccurrence } from "@/lib/server/weekly-coach-prescription";
import { readApprovedOccurrence } from "@/lib/server/weekly-coach-read";

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}
async function getActiveMesocycle(programId: string, userId: string, now = new Date()) {
  const prisma = getUserExercisePrisma(userId);
  const mesocycles = await prisma.programMesocycle.findMany({
    where: { programId, userId, isArchived: false, actualEndDate: null, startDate: { lte: now } },
    orderBy: { startDate: "desc" },
    take: 12,
    include: {
      volumeTargets: { include: { muscle: true } },
      musclePriorities: { include: { muscle: true } },
      repPolicies: true,
      movementRepPolicies: true,
      movementVolumeTargets: { include: { movementGroup: true } },
    },
  });
  return mesocycles.find((mesocycle) => addDays(mesocycle.startDate, mesocycle.lengthWeeks * 7) > now) ?? null;
}
async function getMesocycleForPrescription(programId: string, userId: string, mesocycleId?: string | null, asOf?: Date) {
  const prisma = getUserExercisePrisma(userId);
  if (!mesocycleId) return getActiveMesocycle(programId, userId, asOf);
  return prisma.programMesocycle.findFirst({
    where: { id: mesocycleId, programId, userId, isArchived: false },
    include: {
      volumeTargets: { include: { muscle: true } },
      musclePriorities: { include: { muscle: true } },
      repPolicies: true,
      movementRepPolicies: true,
      movementVolumeTargets: { include: { movementGroup: true } },
    },
  });
}
export async function buildProgramPrescription(
  programId: string,
  userId: string,
  options?: { mesocycleId?: string | null; includeWeeklyPlan?: boolean; weeklyOccurrenceId?: string | null; asOf?: Date },
) {
  const prisma = getUserExercisePrisma(userId);
  const includeWeeklyPlan = options?.includeWeeklyPlan !== false;
  const approvedOccurrence = options?.weeklyOccurrenceId
    ? await readApprovedOccurrence(userId, programId, options.weeklyOccurrenceId) : null;
  const approvedExerciseIds = new Set(approvedOccurrence?.occurrence.items.map((item) => item.exerciseId) ?? []);
  const { weekStart, start: weekStartDate, end: weekEndDate } = coachedWeek(options?.asOf);
  const [program, activeMesocycle, completedSessions, setTypes, rawMovementDefaults] = await Promise.all([
    prisma.program.findFirst({
      where: { id: programId, userId, isArchived: false },
      include: {
        volumeTargets: { include: { muscle: true }, orderBy: { muscle: { sortOrder: "asc" } } },
        templates: {
          where: { userId, isActive: true, isArchived: false },
          orderBy: { sequenceIndex: "asc" },
          include: {
            exercises: {
              where: { exercise: activeExerciseWhere(userId) },
              orderBy: { sortOrder: "asc" },
              include: {
                defaultSetType: true,
                movementGroup: true,
                setPlans: { orderBy: { setNumber: "asc" }, include: { setType: true } },
                exercise: {
                  include: {
                    movementGroup: true,
                    primaryMuscles: { include: { muscle: true }, orderBy: { muscle: { sortOrder: "asc" } } },
                    secondaryMuscles: { include: { muscle: true }, orderBy: { muscle: { sortOrder: "asc" } } },
                  },
                },
              },
            },
          },
        },
      },
    }),
    getMesocycleForPrescription(programId, userId, options?.mesocycleId, options?.asOf),
    includeWeeklyPlan
      ? prisma.workoutSession.findMany({
          where: {
            userId,
            programId,
            status: "COMPLETED",
            performedAt: { gte: weekStartDate, lt: weekEndDate },
          },
          select: {
            templateId: true,
            exercises: {
              select: {
                templateExercise: { select: { movementGroupId: true } },
                exercise: { select: { movementGroupId: true } },
                sets: {
                  where: { isCompleted: true },
                  select: { setType: { select: { multiplier: true } } },
                },
              },
            },
          },
        })
      : Promise.resolve([]),
    prisma.setType.findMany({
      where: { isActive: true, OR: [{ userId: null }, { userId }] },
      orderBy: [{ userId: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, slug: true, multiplier: true, isIntensifier: true, sortOrder: true },
    }),
    prisma.exercise.findMany({
      where: { ...activeExerciseWhere(userId) },
      orderBy: [{ isSeed: "desc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        movementGroupId: true,
        defaultMinReps: true,
        defaultMaxReps: true,
        movementGroup: { select: { id: true, name: true, sortOrder: true } },
        primaryMuscles: { select: { muscleId: true, muscle: { select: { name: true, sortOrder: true } } } },
        secondaryMuscles: { select: { muscleId: true, contributionEstimate: true, muscle: { select: { name: true, sortOrder: true } } } },
        coachingProfiles: { where: { userId }, select: { preference: true }, take: 1 },
      },
    }),
  ]);
  if (!program) return null;
  const excludedExercises = new Set(designExcludedExerciseIds(activeMesocycle?.approvedDesign));
  const movementDefaults = rawMovementDefaults.filter(e => !excludedExercises.has(e.id));
  const mesocycleVolumeTargets = activeMesocycle
    ? activeMesocycle.musclePriorities.length > 0
      ? activeMesocycle.musclePriorities.map((priority) => ({
          muscleId: priority.muscleId,
          muscleName: priority.muscle.name,
          sortOrder: priority.muscle.sortOrder,
          targetSets: priority.coachTargetWeeklySets,
          explicitTarget: true,
          minimumSets: priority.rangeMinimumSets,
          maximumSets: priority.rangeMaximumSets,
          priorityLevel:
            priority.priority === "SPECIALIZE"
              ? 2
              : priority.priority === "GROW"
                ? 1
                : 0,
          priority: priority.priority,
        }))
      : activeMesocycle.volumeTargets.map((target) => ({
          muscleId: target.muscleId,
          muscleName: target.muscle.name,
          sortOrder: target.muscle.sortOrder,
          targetSets: target.targetSets,
          explicitTarget: false,
          minimumSets: target.minimumSets,
          maximumSets: target.maximumSets,
          priorityLevel: target.priorityLevel,
        }))
    : [];
  const templateExercises = program.templates.flatMap((template) =>
    template.exercises.map((item) => ({
      id: item.id,
      templateId: template.id,
      templateName: template.name,
      templateSequenceIndex: template.sequenceIndex,
      expectedOccurrences: template.expectedOccurrences,
      exerciseId: item.exerciseId,
      exerciseName: item.exercise.name,
      movementGroupId: item.movementGroupId ?? item.exercise.movementGroupId,
      movementGroupName: item.movementGroup?.name ?? item.exercise.movementGroup.name,
      movementGroupSortOrder: item.movementGroup?.sortOrder ?? item.exercise.movementGroup.sortOrder,
      defaultMinReps: item.exercise.defaultMinReps,
      defaultMaxReps: item.exercise.defaultMaxReps,
      sortOrder: item.sortOrder,
      plannedSets: item.plannedSets,
      minSets: item.minSets,
      maxSets: item.maxSets,
      minReps: item.minReps,
      maxReps: item.maxReps,
      rirTarget: item.rirTarget,
      defaultSetTypeId: item.defaultSetTypeId,
      defaultSetTypeMultiplier: item.defaultSetType.multiplier,
      defaultSetTypeIsIntensifier: item.defaultSetType.isIntensifier,
      setPlans: item.setPlans.map((plan) => ({
        setNumber: plan.setNumber,
        setTypeId: plan.setTypeId,
        multiplier: plan.setType.multiplier,
        isIntensifier: plan.setType.isIntensifier,
      })),
      slotPriority: item.slotPriority,
      slotRole: item.slotRole,
      repBucket: item.repBucket,
      autoAdjustable: item.autoAdjustable,
      primaryMuscles: item.exercise.primaryMuscles.map((link) => ({
        muscleId: link.muscleId,
        muscleName: link.muscle.name,
        sortOrder: link.muscle.sortOrder,
      })),
      secondaryMuscles: item.exercise.secondaryMuscles.map((link) => ({
        muscleId: link.muscleId,
        muscleName: link.muscle.name,
        sortOrder: link.muscle.sortOrder,
        contributionEstimate: link.contributionEstimate,
      })),
    })),
  );
  const generationInput: Parameters<typeof generateMesocyclePrescription>[0] = {
    program: {
      volumeWindowDays: volumeWindowDays(program.volumeWindowType, program.customWindowDays ?? null),
      volumeTargets: program.volumeTargets.map((target) => ({
        muscleId: target.muscleId,
        muscleName: target.muscle.name,
        sortOrder: target.muscle.sortOrder,
        weeklyTargetSets: target.weeklyTargetSets,
      })),
    },
    mesocycle: activeMesocycle
      ? {
          id: activeMesocycle.id,
          volumeTargets: mesocycleVolumeTargets,
          repPolicies: activeMesocycle.repPolicies.map((policy) => ({
            repBucket: policy.repBucket,
            minReps: policy.minReps,
            maxReps: policy.maxReps,
          })),
          movementRepPolicies: activeMesocycle.movementRepPolicies.map((policy) => ({
            movementGroupId: policy.movementGroupId,
            minReps: policy.minReps,
            maxReps: policy.maxReps,
          })),
          movementVolumeTargets: activeMesocycle.movementVolumeTargets.map((target) => ({
            movementGroupId: target.movementGroupId,
            movementGroupName: target.movementGroup.name,
            sortOrder: target.movementGroup.sortOrder,
            targetSets: target.targetSets,
          })),
          structureOverrides: activeMesocycle.structureOverrides,
        }
      : null,
    templateExercises,
    templates: program.templates.map((template) => ({
      id: template.id,
      name: template.name,
      sequenceIndex: template.sequenceIndex,
      expectedOccurrences: template.expectedOccurrences,
    })),
    setTypes: setTypes.map((setType) => ({
      id: setType.id,
      name: setType.name,
      slug: setType.slug,
      multiplier: setType.multiplier,
      isIntensifier: setType.isIntensifier,
      sortOrder: setType.sortOrder,
    })),
    movementDefaults: movementDefaults.filter((exercise) => exercise.coachingProfiles[0]?.preference !== "AVOID" || approvedExerciseIds.has(exercise.id))
      .sort((a, b) => Number(b.coachingProfiles[0]?.preference === "PREFERRED") - Number(a.coachingProfiles[0]?.preference === "PREFERRED"))
      .map((exercise) => ({
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      movementGroupId: exercise.movementGroupId,
      movementGroupName: exercise.movementGroup.name,
      movementGroupSortOrder: exercise.movementGroup.sortOrder,
      defaultMinReps: exercise.defaultMinReps,
      defaultMaxReps: exercise.defaultMaxReps,
      primaryMuscles: exercise.primaryMuscles.map((link) => ({
        muscleId: link.muscleId,
        muscleName: link.muscle.name,
        sortOrder: link.muscle.sortOrder,
      })),
      secondaryMuscles: exercise.secondaryMuscles.map((link) => ({
        muscleId: link.muscleId,
        muscleName: link.muscle.name,
        sortOrder: link.muscle.sortOrder,
        contributionEstimate: link.contributionEstimate,
      })),
    })),
  };
  const generated = generateMesocyclePrescription(generationInput);
  const occurrenceOverlay = options?.weeklyOccurrenceId ? await applyWeeklyCoachOccurrence({
    userId, programId, occurrenceId: options.weeklyOccurrenceId,
    approvedOccurrence,
    mesocycleId: activeMesocycle?.id ?? null, items: generated.items,
    movementDefaults: generationInput.movementDefaults ?? [],
    setTypes: generationInput.setTypes ?? [],
  }) : null;
  if (options?.weeklyOccurrenceId && !occurrenceOverlay) throw new WeeklyWorkoutUnavailableError();
  const plannedItems = occurrenceOverlay?.items ?? generated.items;
  const storedWeeklyPlan = parseStoredWeeklyPlan(program.weeklyPlan, weekStart);
  const completedTemplateIds: string[] = Array.from(
    new Set(
      completedSessions
        .map((session) => session.templateId)
        .filter((templateId): templateId is string => Boolean(templateId)),
    ),
  );
  const completedMovementVolume = new Map<string, { physicalSets: number; effectiveSets: number }>();
  for (const session of completedSessions) {
    for (const sessionExercise of session.exercises) {
      const movementGroupId = sessionExercise.templateExercise?.movementGroupId ?? sessionExercise.exercise.movementGroupId;
      const current = completedMovementVolume.get(movementGroupId) ?? { physicalSets: 0, effectiveSets: 0 };
      for (const set of sessionExercise.sets) {
        current.physicalSets += 1;
        current.effectiveSets += Math.max(0, Number(set.setType.multiplier));
      }
      completedMovementVolume.set(movementGroupId, current);
    }
  }
  const completedMovementRows = Array.from(completedMovementVolume.entries()).map(([movementGroupId, volume]) => ({
    movementGroupId,
    physicalSets: volume.physicalSets,
    effectiveSets: Math.round(volume.effectiveSets * 100) / 100,
  }));

  const weeklySetTypes = setTypes.map((setType) => ({
    id: setType.id,
    multiplier: setType.multiplier,
    isIntensifier: setType.isIntensifier,
  }));
  const weekly = includeWeeklyPlan && !occurrenceOverlay
    ? applyWeeklyMissedWorkoutPlan({
        items: plannedItems,
        templates: program.templates.map((template) => ({ id: template.id, name: template.name, sequenceIndex: template.sequenceIndex })),
        setTypes: weeklySetTypes,
        completedMovementVolume: completedMovementRows,
        weekStart,
        missedTemplateIds: storedWeeklyPlan.missedTemplateIds,
        completedTemplateIds,
        recipientExcludedTemplateIds: storedWeeklyPlan.recipientExcludedTemplateIds,
      })
    : applyWeeklyMissedWorkoutPlan({
        items: plannedItems,
        templates: program.templates.map((template) => ({ id: template.id, name: template.name, sequenceIndex: template.sequenceIndex })),
        setTypes: weeklySetTypes,
        completedMovementVolume: [],
        weekStart,
        missedTemplateIds: [],
        completedTemplateIds: [],
        recipientExcludedTemplateIds: [],
      });
  return {
    program,
    activeMesocycle,
    weeklyVersion: approvedOccurrence?.updatedAt.toISOString() ?? null,
    setTypes,
    generationInput,
    generated: {
      ...generated,
      items: weekly.items,
      weeklyPlan: weekly.summary,
    },
  };
}
export async function getTemplatePrescription(programId: string, templateId: string, userId: string, weeklyOccurrenceId?: string | null) {
  const prescription = await buildProgramPrescription(programId, userId, { weeklyOccurrenceId });
  if (!prescription) return null;
  return {
    ...prescription,
    templateItems: prescription.generated.items
      .filter(
        (item) =>
          item.templateId === templateId &&
          !item.isMesocycleSuppressed &&
          (item.adjustedPlannedSets > 0 || item.weeklyAdjustedPlannedSets > 0),
      )
      .sort((a, b) => a.sortOrder - b.sortOrder),
  };
}
