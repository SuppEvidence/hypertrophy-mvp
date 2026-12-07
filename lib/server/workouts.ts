"use server";
import { isOneOffAlternative } from "@/lib/workouts/one-off-alternative";
import { autosaveWorkoutSetCore } from "@/lib/server/workout-set-autosave";

import { getWorkoutExerciseGuidance } from "@/lib/server/workout-exercise-guidance";

import { WeeklyWorkoutUnavailableError } from "@/lib/coaching/weekly-workout-error";
import { getUserExercisePrisma } from "@/lib/server/effective-exercise-data";


import { activeExerciseWhere } from "@/lib/server/exercise-catalog-policy";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireUserId } from "@/lib/auth/user";

import { ensureProgramTemplates } from "@/lib/server/templates";
import { getTemplatePrescription } from "@/lib/server/prescriptions";
import { resolvePreWorkoutCoachProposalForUser } from "@/lib/server/pre-workout-coach";
import { rememberedTemplateExerciseChoices, type RememberedExerciseChoice } from "@/lib/server/exercise-choice-memory";
import { readApprovedWeek } from "@/lib/server/weekly-coach-read";
import { helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";
import { runAutomaticPostWorkoutCoaching } from "@/lib/server/automatic-coaching";
import { getNextTemplateFromRotation } from "@/lib/templates/rotationSequence";
import { parseStoredWeeklyPlan } from "@/lib/templates/weeklyPlan";
import { finishWorkoutSchema, startWorkoutSchema, stimulusSessionExerciseSchema, workoutSetSchema } from "@/lib/validations/workout";

function numberOrNull(value: FormDataEntryValue | null) {
  if (value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function editableSessionStatusWhere() {
  const statuses: ("DRAFT" | "COMPLETED")[] = ["DRAFT", "COMPLETED"];
  return { in: statuses };
}

function revalidateCompletedWorkoutViews() {
  revalidatePath("/log/history");
  revalidatePath("/dashboard");
  revalidatePath("/performance");
}



function estimateE1rm(weight: number, reps: number) {
  return weight * (1 + reps / 30);
}

function roundToAvailableIncrement(value: number, increment: unknown, anchor: number) {
  const parsed = Number(increment);
  const step = Number.isFinite(parsed) && parsed > 0 ? parsed : 0.5;
  return Number((anchor + Math.round((value - anchor) / step) * step).toFixed(2));
}

type WeightSuggestion = {
  suggestedWeight: number | null;
  targetReps: number | null;
  sourceE1rm: number | null;
  sourceSet: string | null;
};

async function buildWeightSuggestionsForSession(
  activeSession: Awaited<ReturnType<typeof getSessionForUser>>,
  userId: string,
): Promise<Record<string, WeightSuggestion>> {
  const prisma = getUserExercisePrisma(userId);
  if (!activeSession) return {};

  const exerciseIds = Array.from(new Set(activeSession.exercises.filter(item => !isOneOffAlternative(item.exerciseChoiceIntent)).map((item) => item.exerciseId)));
  if (exerciseIds.length === 0) return {};

  const recentExposureLimit = Math.min(Math.max(exerciseIds.length * 16, 60), 240);
  const recentExposures = await prisma.workoutSessionExercise.findMany({
    where: {
      exerciseId: { in: exerciseIds },
      session: { userId, status: "COMPLETED", id: { not: activeSession.id } },
      sets: { some: { isCompleted: true, weight: { not: null }, reps: { not: null } } },
    },
    orderBy: { session: { performedAt: "desc" } },
    take: recentExposureLimit,
    select: {
      exerciseId: true,
      sets: {
        where: { isCompleted: true, weight: { not: null }, reps: { not: null } },
        select: { weight: true, reps: true },
      },
    },
  });

  const bestByExercise = new Map<string, { e1rm: number; weight: number; reps: number }>();

  for (const exposure of recentExposures) {
    for (const set of exposure.sets) {
      const weight = Number(set.weight);
      const reps = set.reps;
      if (!Number.isFinite(weight) || !reps || reps <= 0) continue;

      const e1rm = estimateE1rm(weight, reps);
      const current = bestByExercise.get(exposure.exerciseId);
      if (!current || e1rm > current.e1rm) {
        bestByExercise.set(exposure.exerciseId, { e1rm, weight, reps });
      }
    }
  }

  const suggestions: Record<string, WeightSuggestion> = {};

  for (const item of activeSession.exercises) {
    if (isOneOffAlternative(item.exerciseChoiceIntent)) continue;
    const minReps = item.prescribedMinReps ?? item.templateExercise?.minReps ?? null;
    const maxReps = item.prescribedMaxReps ?? item.templateExercise?.maxReps ?? null;
    const targetReps = minReps && maxReps ? Math.round((minReps + maxReps) / 2) : maxReps ?? minReps ?? null;
    const best = bestByExercise.get(item.exerciseId);

    if (!best || !targetReps) {
      suggestions[item.id] = {
        suggestedWeight: null,
        targetReps,
        sourceE1rm: best?.e1rm ?? null,
        sourceSet: best ? `${best.weight} × ${best.reps}` : null,
      };
      continue;
    }

    const estimatedWeight = best.e1rm / (1 + targetReps / 30);
    suggestions[item.id] = {
      suggestedWeight: roundToAvailableIncrement(estimatedWeight, item.exercise.minimumWeightIncrement, best.weight),
      targetReps,
      sourceE1rm: Number(best.e1rm.toFixed(1)),
      sourceSet: `${best.weight} × ${best.reps}`,
    };
  }

  return suggestions;
}

export async function getWorkoutLoggerData(params?: { programId?: string; templateId?: string; sessionId?: string; occurrenceId?: string; planSource?: string }) {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);

  const programs = await prisma.program.findMany({
    where: { userId, isArchived: false },
    orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      userId: true,
      name: true,
      programType: true,
      rotationStyle: true,
      secondaryContribution: true,
      isActive: true,
      isArchived: true,
      templateCount: true,
      rotationSequence: true,
      weeklyPlan: true,
    },
  });

  const selectedProgram =
    programs.find((program) => program.id === params?.programId) ?? programs.find((program) => program.isActive) ?? programs[0] ?? null;

  const [templates, exercises, setTypes, draftSessions, requestedSession] = await Promise.all([
    selectedProgram ? ensureProgramTemplates(selectedProgram.id, userId, selectedProgram) : Promise.resolve([]),
    prisma.exercise.findMany({
      where: { ...activeExerciseWhere(userId) },
      orderBy: [{ isSeed: "desc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        setupNotes: true,
        movementGroupId: true,
        movementGroup: { select: { id: true, name: true } },
      },
    }),
    prisma.setType.findMany({
      where: { isActive: true, OR: [{ userId: null }, { userId }] },
      orderBy: [{ userId: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, multiplier: true, isIntensifier: true },
    }),
    prisma.workoutSession.findMany({
      where: { userId, status: "DRAFT" },
      orderBy: { updatedAt: "desc" },
      take: 5,
      select: {
        id: true,
        name: true,
        program: { select: { name: true } },
        template: { select: { name: true } },
      },
    }),
    params?.sessionId ? getSessionForUser(params.sessionId, userId) : Promise.resolve(null),
  ]);

  const coachedWeek = selectedProgram ? await readApprovedWeek(userId, selectedProgram.id) : null;
  const useProgramPrescription = params?.planSource === "program";
  const pendingWorkouts = coachedWeek?.distribution.workouts.filter((day) => !coachedWeek.missedIds.includes(day.id) && !coachedWeek.startedIds.includes(day.id)) ?? [];
  const today = helsinkiDate();
  const nextOccurrence = pendingWorkouts.find((day) => day.date <= today) ?? pendingWorkouts[0];
  const requestedOccurrence = pendingWorkouts.find((day) => day.id === params?.occurrenceId);
  const suggestedTemplate = templates.find((template) => template.id === (requestedOccurrence ?? nextOccurrence)?.templateId) ??
    (selectedProgram ? await getSuggestedTemplate(selectedProgram, userId, templates) : null);
  const selectedTemplate =
    templates.find((template) => template.id === params?.templateId) ?? suggestedTemplate ?? templates[0] ?? null;
  const selectedOccurrence = !useProgramPrescription && selectedTemplate && (requestedOccurrence?.templateId === selectedTemplate.id ? requestedOccurrence :
    pendingWorkouts.find((day) => day.templateId === selectedTemplate.id)) || null;

  const activeSession = requestedSession?.status === "DRAFT" || requestedSession?.status === "COMPLETED" ? requestedSession : null;
  const hasUnfinishedSession = draftSessions.length > 0;
  const requestedWeeklyWorkoutMissing = !useProgramPrescription && Boolean(params?.occurrenceId) && !requestedOccurrence;
  const [weightSuggestions, preview, previousTemplateChoices, exerciseGuidance] = await Promise.all([
    buildWeightSuggestionsForSession(activeSession, userId),
    selectedProgram && selectedTemplate && !activeSession && !requestedWeeklyWorkoutMissing
      ? getTemplatePrescription(selectedProgram.id, selectedTemplate.id, userId, selectedOccurrence?.id)
          .then((prescription) => ({ prescription, unavailable: false }))
          .catch((error: unknown) => {
            if (!(error instanceof WeeklyWorkoutUnavailableError)) throw error;
            return { prescription: null, unavailable: true };
          })
      : Promise.resolve({ prescription: null, unavailable: requestedWeeklyWorkoutMissing }),
    selectedProgram && selectedTemplate && !activeSession
      ? rememberedTemplateExerciseChoices(userId, selectedProgram.id, selectedTemplate.id)
      : Promise.resolve(new Map<string, RememberedExerciseChoice>()),
    getWorkoutExerciseGuidance(userId, activeSession?.exercises.filter(item => !isOneOffAlternative(item.exerciseChoiceIntent)).map(item => item.exerciseId) ?? []),
  ]);

  const selectedTemplatePrescription = preview.prescription;
  return {
    weeklyWorkoutUnavailable: !activeSession && preview.unavailable,
    useProgramPrescription,
    programs,
    selectedProgram,
    templates,
    suggestedTemplate,
    selectedTemplate,
    selectedOccurrence: selectedOccurrence ? { id: selectedOccurrence.id, date: selectedOccurrence.date, durationMinutes: selectedOccurrence.durationMinutes } : null,
    weeklySchedule: coachedWeek?.distribution.workouts.map((day) => ({ id: day.id, date: day.date, templateId: day.templateId,
      missed: coachedWeek.missedIds.includes(day.id), started: coachedWeek.startedIds.includes(day.id) })) ?? [],
    exercises,
    setTypes,
    draftSessions,
    activeSession,
    hasUnfinishedSession,
    weightSuggestions,
    exerciseGuidance,
    selectedTemplatePrescription: selectedTemplatePrescription
      ? {
          mesocycleName: selectedTemplatePrescription.activeMesocycle?.name ?? null,
          weekStart: selectedTemplatePrescription.generated.weeklyPlan.weekStart,
          items: selectedTemplatePrescription.templateItems.map((item) => {
            const previousChoice = selectedOccurrence || item.isWeeklyVirtualSlot || item.isMesocycleVirtualSlot ? null : previousTemplateChoices.get(item.id) ?? null;
            const preferredChoice = previousChoice?.movementGroupId === item.movementGroupId ? previousChoice : null;
            return {
              id: item.id,
              exerciseName: preferredChoice?.exerciseName ?? item.exerciseName,
              exerciseSelectionSource: preferredChoice ? "PREVIOUS_TEMPLATE" : "DEFAULT",
              movementGroupName: item.movementGroupName,
              basePlannedSets: item.basePlannedSets,
              adjustedPlannedSets: item.adjustedPlannedSets,
              weeklyAdjustedPlannedSets: item.weeklyAdjustedPlannedSets,
              weeklyEffectiveBase: item.weeklyEffectiveBase,
              weeklyEffectivePlanned: item.weeklyEffectivePlanned,
              isMissedThisWeek: item.isMissedThisWeek,
              isWeeklyVirtualSlot: item.isWeeklyVirtualSlot,
              isMesocycleVirtualSlot: item.isMesocycleVirtualSlot,
              prescribedMinReps: item.prescribedMinReps,
              prescribedMaxReps: item.prescribedMaxReps,
              adjustmentReason: item.adjustmentReason,
              weeklyAdjustmentReason: item.weeklyAdjustmentReason,
            };
          }),
        }
      : null,
  };
}

async function getSuggestedTemplate(
  program: { id: string; rotationStyle: string; rotationSequence: unknown; weeklyPlan: unknown },
  userId: string,
  templates: Array<{ id: string; name: string; sequenceIndex: number; weekday: number | null }>,
) {
  const prisma = getUserExercisePrisma(userId);
  if (templates.length === 0) return null;

  const weeklyPlan = parseStoredWeeklyPlan(program.weeklyPlan);
  const availableTemplates = templates.filter((template) => !weeklyPlan.missedTemplateIds.includes(template.id));
  const planningTemplates = availableTemplates.length > 0 ? availableTemplates : templates;

  if (program.rotationStyle === "WEEKDAY_BASED") {
    const day = new Date().getDay();
    return planningTemplates.find((template) => template.weekday === day) ?? planningTemplates[0] ?? null;
  }

  const orderedTemplates = [...planningTemplates].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  const recentCompleted = await prisma.workoutSession.findMany({
    where: { userId, programId: program.id, status: "COMPLETED", templateId: { not: null } },
    orderBy: { performedAt: "desc" },
    take: 20,
    select: { templateId: true },
  });

  return getNextTemplateFromRotation({
    templates: orderedTemplates,
    rotationSequence: program.rotationSequence,
    completedTemplateHistory: recentCompleted
      .map((session) => session.templateId)
      .filter((templateId): templateId is string => Boolean(templateId))
      .reverse(),
  });
}

async function getTemplateWithExercises(templateId: string, userId: string) {
  const prisma = getUserExercisePrisma(userId);
  return prisma.workoutTemplate.findFirst({
    where: { id: templateId, userId, isArchived: false, program: { userId, isArchived: false } },
    include: {
      program: true,
      exercises: {
        orderBy: { sortOrder: "asc" },
        include: {
          exercise: { include: { movementGroup: true } },
          movementGroup: true,
          defaultSetType: true,
          setPlans: { orderBy: { setNumber: "asc" }, include: { setType: true } },
        },
      },
    },
  });
}

async function getSessionForUser(sessionId: string, userId: string) {
  const prisma = getUserExercisePrisma(userId);
  return prisma.workoutSession.findFirst({
    where: { id: sessionId, userId },
    include: {
      program: true,
      template: true,
      exercises: {
        orderBy: { sortOrder: "asc" },
        include: {
          templateExercise: { include: { movementGroup: true, exercise: { include: { movementGroup: true } } } },
          stimulusSetType: true,
          exercise: {
            include: {
              movementGroup: true,
              primaryMuscles: { include: { muscle: true }, orderBy: { muscle: { sortOrder: "asc" } } },
              secondaryMuscles: { include: { muscle: true }, orderBy: { muscle: { sortOrder: "asc" } } },
            },
          },
          substitutedFromExercise: true,
          sets: { orderBy: { setNumber: "asc" }, include: { setType: true } },
        },
      },
    },
  });
}


export async function getWorkoutHistory(take = 30) {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);
  return prisma.workoutSession.findMany({
    where: { userId },
    orderBy: [{ performedAt: "desc" }, { createdAt: "desc" }],
    take,
    select: {
      id: true,
      name: true,
      status: true,
      performedAt: true,
      completedAt: true,
      createdAt: true,
      program: { select: { name: true } },
      template: { select: { name: true } },
      exercises: {
        select: {
          id: true,
          completedSets: true,
          painFlag: true,
          isSubstitution: true,
          sets: { select: { isCompleted: true, painFlag: true } },
        },
      },
    },
  });
}

export async function deleteWorkoutSession(sessionId: string, _formData?: FormData) {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);
  const session = await prisma.workoutSession.findFirst({ where: { id: sessionId, userId } });
  if (!session) redirect("/log/history");

  await prisma.workoutSession.delete({ where: { id: session.id } });
  revalidateCompletedWorkoutViews();
  redirect("/log/history");
}

export async function startWorkout(formData: FormData) {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);
  const input = startWorkoutSchema.parse({ programId: formData.get("programId"), templateId: formData.get("templateId"), occurrenceId: formData.get("occurrenceId") || undefined });
  const prescription = await getTemplatePrescription(input.programId, input.templateId, userId, input.occurrenceId).catch((error: unknown) => {
    if (!(error instanceof WeeklyWorkoutUnavailableError)) throw error;
    const query = new URLSearchParams({ programId: input.programId, templateId: input.templateId });
    if (input.occurrenceId) query.set("occurrenceId", input.occurrenceId);
    redirect(`/log?${query}`);
  });
  const template = prescription?.program.templates.find((item: any) => item.id === input.templateId) ?? null;
  if (!prescription || !template || prescription.program.id !== input.programId) redirect("/log");

  const plannedIds = [...new Set(prescription.generated.items.filter((item) => item.templateId === input.templateId && !item.isMesocycleSuppressed).map((item) => item.exerciseId))];
  const available = await prisma.exercise.findMany({ where: { id: { in: plannedIds }, ...activeExerciseWhere(userId) }, select: { id: true } });
  if (available.length !== plannedIds.length) throw new Error("This saved workout includes an archived or unavailable exercise. Replace it or review the weekly plan before starting.");

  const previousTemplateChoices = await rememberedTemplateExerciseChoices(userId, input.programId, input.templateId);

  const session = await prisma.$transaction(async (tx) => {
    const created = await tx.workoutSession.create({
      data: {
        userId,
        programId: prescription.program.id,
        templateId: template.id,
        name: template.name,
        status: "DRAFT",
        mesocycleId: prescription.activeMesocycle?.id ?? null,
        prescriptionSummary: {
          mesocycleId: prescription.activeMesocycle?.id ?? null,
          weeklyOccurrenceId: input.occurrenceId ?? null,
          mesocycleName: prescription.activeMesocycle?.name ?? null,
          generatedAt: new Date().toISOString(),
          weekStart: prescription.generated.weeklyPlan.weekStart,
          missedTemplateIds: prescription.generated.weeklyPlan.missedTemplateIds,
          weeklyReallocatedSets: prescription.generated.weeklyPlan.reallocatedEffectiveSets,
          weeklyUnallocatedSets: prescription.generated.weeklyPlan.unallocatedEffectiveSets,
          weeklyReallocatedPhysicalSets: prescription.generated.weeklyPlan.reallocatedPhysicalSets,
          weeklyUnallocatedPhysicalSets: prescription.generated.weeklyPlan.unallocatedPhysicalSets,
          weeklyVirtualSlotsCreated: prescription.generated.weeklyPlan.virtualSlotsCreated,
        },
      },
    });

    for (const [index, item] of prescription.templateItems.entries()) {
      const prescribedSets = item.isMissedThisWeek ? item.adjustedPlannedSets : item.weeklyAdjustedPlannedSets;
      const previousChoice = item.isWeeklyVirtualSlot || item.isMesocycleVirtualSlot ? null : previousTemplateChoices.get(item.id) ?? null;
      const preferredExerciseId = input.occurrenceId ? item.exerciseId :
        previousChoice?.movementGroupId === item.movementGroupId ? previousChoice.exerciseId : item.exerciseId;
      const prescriptionNotes = [
        item.adjustmentReason,
        item.isMissedThisWeek
          ? "Template was marked missed this week; base prescription used because it was started manually"
          : item.weeklyAdjustmentReason,
        item.isMesocycleVirtualSlot ? "Temporary mesocycle movement slot approved for this block" : null,
        item.isWeeklyVirtualSlot ? "Temporary weekly movement slot created for missed-workout redistribution" : null,
      ].filter(Boolean);

      const plannedSetRows = Array.from({ length: prescribedSets }, (_, setIndex) => {
        const setNumber = setIndex + 1;
        const weeklyAdded = item.isMissedThisWeek ? null : item.weeklyAddedSetPlans.find((plan) => plan.setNumber === setNumber);
        const mesocycleAdded = item.mesocycleAddedSetPlans.find((plan) => plan.setNumber === setNumber);
        const planned = item.setPlans.find((plan) => plan.setNumber === setNumber);
        return { setNumber, setTypeId: weeklyAdded?.setTypeId ?? mesocycleAdded?.setTypeId ?? planned?.setTypeId ?? item.defaultSetTypeId };
      });

      const sessionExercise = await tx.workoutSessionExercise.create({
        data: {
          sessionId: created.id,
          exerciseId: preferredExerciseId,
          exerciseChoiceIntent: "PERSISTENT",
          templateExerciseId: item.isWeeklyVirtualSlot || item.isMesocycleVirtualSlot ? null : item.id,
          sortOrder: index,
          isSubstitution: false,
          basePlannedSets: item.isWeeklyVirtualSlot || item.isMesocycleVirtualSlot ? 0 : item.basePlannedSets,
          prescribedPlannedSets: prescribedSets,
          prescribedMinReps: item.prescribedMinReps,
          prescribedMaxReps: item.prescribedMaxReps,
          prescribedRepBucket: item.repBucket,
          prescriptionNote: prescriptionNotes.length > 0 ? prescriptionNotes.join("; ") : null,
          completedSets: 0,
          stimulusSetTypeId: plannedSetRows[0]?.setTypeId ?? item.defaultSetTypeId,
          repRangeStatus: "IN_RANGE",
          effortStatus: "PRODUCTIVE",
        },
      });

      for (const plan of plannedSetRows) {
        await tx.workoutSet.create({
          data: {
            sessionExerciseId: sessionExercise.id,
            setNumber: plan.setNumber,
            setTypeId: plan.setTypeId,
            rir: item.rirTarget === null || item.rirTarget === undefined ? null : Number(item.rirTarget),
            prescription: {
              original: {
                source: "TEMPLATE",
                minReps: item.prescribedMinReps,
                maxReps: item.prescribedMaxReps,
                targetRir: item.rirTarget === null || item.rirTarget === undefined ? null : Number(item.rirTarget),
                setTypeId: plan.setTypeId,
              },
              current: {
                source: "TEMPLATE",
                minReps: item.prescribedMinReps,
                maxReps: item.prescribedMaxReps,
                targetRir: item.rirTarget === null || item.rirTarget === undefined ? null : Number(item.rirTarget),
                setTypeId: plan.setTypeId,
              },
            },
            isCompleted: false,
            repRangeStatus: "IN_RANGE",
            effortStatus: "PRODUCTIVE",
            painFlag: false,
          },
        });
      }
    }

    return created;
  });

  redirect(`/log?sessionId=${session.id}`);
}

export async function startCoachedWorkout(formData: FormData) {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);
  const rawProposal = String(formData.get("proposal") ?? "");
  let proposal: unknown;
  try {
    proposal = JSON.parse(rawProposal);
  } catch {
    throw new Error("Invalid coached workout proposal.");
  }
  const resolved = await resolvePreWorkoutCoachProposalForUser(userId, proposal);
  const { prescription, template, items } = resolved;

  const session = await prisma.$transaction(async (tx) => {
    const claimed = await tx.coachingIntervention.updateMany({
      where: { id: resolved.proposal.interventionId, userId, programId: prescription.program.id, stage: "T2_PRE_WORKOUT", status: "PROPOSED" },
      data: { status: "ACCEPTED", decidedAt: new Date() },
    });
    if (claimed.count !== 1) throw new Error("This workout proposal was already handled. Review again.");
    const created = await tx.workoutSession.create({
      data: {
        userId,
        programId: prescription.program.id,
        templateId: template.id,
        name: template.name,
        status: "DRAFT",
        mesocycleId: prescription.activeMesocycle?.id ?? null,
        prescriptionSummary: {
          mesocycleId: prescription.activeMesocycle?.id ?? null,
          mesocycleName: prescription.activeMesocycle?.name ?? null,
          generatedAt: new Date().toISOString(),
          weekStart: prescription.generated.weeklyPlan.weekStart,
          missedTemplateIds: prescription.generated.weeklyPlan.missedTemplateIds,
          weeklyReallocatedSets: prescription.generated.weeklyPlan.reallocatedEffectiveSets,
          weeklyUnallocatedSets: prescription.generated.weeklyPlan.unallocatedEffectiveSets,
          weeklyReallocatedPhysicalSets: prescription.generated.weeklyPlan.reallocatedPhysicalSets,
          weeklyUnallocatedPhysicalSets: prescription.generated.weeklyPlan.unallocatedPhysicalSets,
          weeklyVirtualSlotsCreated: prescription.generated.weeklyPlan.virtualSlotsCreated,
          preWorkoutCoach: {
            ...resolved.proposal,
            acceptedAt: new Date().toISOString(),
          },
          weeklyOccurrenceId: resolved.proposal.weeklyOccurrenceId ?? null,
        },
      },
    });

    for (const [index, plan] of items.entries()) {
      const item = plan.sourceItem;
      const sourceBelongsToBase = item.templateId === template.id && !item.isWeeklyVirtualSlot && !item.isMesocycleVirtualSlot;
      const prescriptionNotes = [
        `T2 pre-workout coach: ${plan.reason}`,
        item.adjustmentReason,
        item.weeklyAdjustmentReason,
        item.isMesocycleVirtualSlot ? "Temporary mesocycle movement slot approved for this block" : null,
        item.isWeeklyVirtualSlot ? "Temporary weekly movement slot created for missed-workout redistribution" : null,
        item.templateId !== template.id ? "Slot imported from another program template for this session" : null,
      ].filter(Boolean);
      const plannedSetRows = Array.from({ length: plan.sets }, (_, setIndex) => {
        const setNumber = setIndex + 1;
        const weeklyAdded = item.weeklyAddedSetPlans.find((row) => row.setNumber === setNumber);
        const mesocycleAdded = item.mesocycleAddedSetPlans.find((row) => row.setNumber === setNumber);
        const planned = item.setPlans.find((row) => row.setNumber === setNumber);
        return { setNumber, setTypeId: plan.setTypeIds[setIndex] ?? weeklyAdded?.setTypeId ?? mesocycleAdded?.setTypeId ?? planned?.setTypeId ?? item.defaultSetTypeId };
      });
      const changedExercise = plan.exerciseId !== plan.defaultExerciseId;
      const rememberChoice = sourceBelongsToBase && changedExercise && formData.get(`rememberExercise:${item.id}`) === "on";
      const sessionExercise = await tx.workoutSessionExercise.create({
        data: {
          sessionId: created.id,
          exerciseId: plan.exerciseId,
          exerciseChoiceIntent: sourceBelongsToBase ? changedExercise && !rememberChoice ? "TEMPORARY" : "PERSISTENT" : "TEMPORARY",
          templateExerciseId: sourceBelongsToBase ? item.id : null,
          sortOrder: index,
          isSubstitution: changedExercise || item.templateId !== template.id,
          substitutedFromExerciseId: changedExercise ? plan.defaultExerciseId : null,
          basePlannedSets: sourceBelongsToBase ? item.basePlannedSets : 0,
          prescribedPlannedSets: plan.sets,
          prescribedMinReps: plan.minReps,
          prescribedMaxReps: plan.maxReps,
          prescribedRepBucket: item.repBucket,
          prescriptionNote: prescriptionNotes.join("; "),
          completedSets: 0,
          stimulusSetTypeId: plannedSetRows[0]?.setTypeId ?? item.defaultSetTypeId,
          repRangeStatus: "IN_RANGE",
          effortStatus: "PRODUCTIVE",
        },
      });

      for (const row of plannedSetRows) {
        await tx.workoutSet.create({
          data: {
            sessionExerciseId: sessionExercise.id,
            setNumber: row.setNumber,
            setTypeId: row.setTypeId,
            rir: plan.targetRir,
            prescription: {
              original: {
                source: "TEMPLATE",
                minReps: item.prescribedMinReps,
                maxReps: item.prescribedMaxReps,
                targetRir: item.rirTarget === null || item.rirTarget === undefined ? null : Number(item.rirTarget),
                setTypeId: row.setTypeId,
              },
              current: {
                source: "AI_PREWORKOUT",
                minReps: plan.minReps,
                maxReps: plan.maxReps,
                targetRir: plan.targetRir,
                setTypeId: row.setTypeId,
              },
            },
            isCompleted: false,
            repRangeStatus: "IN_RANGE",
            effortStatus: "PRODUCTIVE",
            painFlag: false,
          },
        });
      }
    }
    await tx.coachingIntervention.update({ where: { id: resolved.proposal.interventionId }, data: { sessionId: created.id } });
    return created;
  });

  redirect(`/log?sessionId=${session.id}`);
}

export async function autosaveWorkoutSet(
  setId: string,
  payload: { weight?: string; reps?: string; rir?: string; setTypeId?: string; isCompleted?: boolean; repRangeStatus?: string; effortStatus?: string; painFlag?: boolean; painNote?: string },
) {
  return autosaveWorkoutSetCore(setId, payload);
}

export async function updateWorkoutSet(setId: string, formData: FormData) {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);
  const existing = await prisma.workoutSet.findFirst({
    where: { id: setId, sessionExercise: { session: { userId, status: editableSessionStatusWhere() } } },
    include: { sessionExercise: { include: { session: true } } },
  });
  if (!existing) redirect("/log");

  const input = workoutSetSchema.parse({
    weight: numberOrNull(formData.get("weight")),
    reps: numberOrNull(formData.get("reps")),
    rir: numberOrNull(formData.get("rir")),
    setTypeId: formData.get("setTypeId"),
    isCompleted: formData.get("isCompleted") === "on",
    repRangeStatus: formData.get("repRangeStatus") || "IN_RANGE",
    effortStatus: formData.get("effortStatus") || "PRODUCTIVE",
    painFlag: formData.get("painFlag") === "on",
    painNote: formData.get("painNote") ?? "",
  });

  const saved = await autosaveWorkoutSetCore(setId, {
    weight: input.weight == null ? "" : String(input.weight),
    reps: input.reps == null ? "" : String(input.reps),
    rir: input.rir == null ? "" : String(input.rir),
    setTypeId: input.setTypeId, isCompleted: input.isCompleted,
    painFlag: input.painFlag, painNote: input.painNote,
  });
  if (!saved.ok) redirect(`/log?sessionId=${existing.sessionExercise.sessionId}`);

  if (existing.sessionExercise.session.status === "COMPLETED") revalidateCompletedWorkoutViews();
  redirect(`/log?sessionId=${existing.sessionExercise.sessionId}`);
}

export async function addWorkoutSet(formData: FormData) {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);
  const sessionExerciseId = String(formData.get("sessionExerciseId") ?? "");
  const existing = await prisma.workoutSessionExercise.findFirst({
    where: { id: sessionExerciseId, session: { userId, status: editableSessionStatusWhere() } },
    include: {
      session: true,
      sets: { orderBy: { setNumber: "desc" }, take: 1 },
      templateExercise: { include: { setPlans: { orderBy: { setNumber: "asc" } } } },
    },
  });
  if (!existing) redirect("/log");

  const fallbackSetType = await prisma.setType.findFirst({
    where: { isActive: true, OR: [{ userId: null }, { userId }] },
    orderBy: [{ userId: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
  });
  const nextSetNumber = (existing.sets[0]?.setNumber ?? 0) + 1;
  const plannedSetTypeId = existing.templateExercise?.setPlans.find((plan) => plan.setNumber === nextSetNumber)?.setTypeId;
  const setTypeId = isOneOffAlternative(existing.exerciseChoiceIntent)
    ? existing.sets[0]?.setTypeId ?? fallbackSetType?.id
    : plannedSetTypeId ?? existing.templateExercise?.defaultSetTypeId ?? fallbackSetType?.id;
  if (!setTypeId) redirect(`/log?sessionId=${existing.sessionId}`);

  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM workout_session_exercises WHERE id = ${existing.id}::uuid FOR UPDATE`;
    const current = await tx.workoutSessionExercise.findFirst({
      where: { id: existing.id, session: { userId, status: editableSessionStatusWhere() } },
      include: { sets: { orderBy: { setNumber: "desc" }, take: 1 } },
    });
    if (!current) return;
    const oneOff = isOneOffAlternative(current.exerciseChoiceIntent);
    await tx.workoutSet.create({ data: {
      sessionExerciseId: current.id,
      setNumber: (current.sets[0]?.setNumber ?? 0) + 1,
      setTypeId: oneOff ? current.sets[0]?.setTypeId ?? setTypeId : setTypeId,
      weight: oneOff ? null : current.sets[0]?.weight ?? null,
      reps: oneOff ? null : current.sets[0]?.reps ?? null,
      rir: oneOff ? null : current.sets[0]?.rir ?? existing.templateExercise?.rirTarget ?? null,
      isCompleted: false, repRangeStatus: oneOff ? "NOT_LOGGED" : "IN_RANGE",
      effortStatus: oneOff ? "NOT_SURE" : "PRODUCTIVE", painFlag: false,
    } });
  });

  if (existing.session.status === "COMPLETED") revalidateCompletedWorkoutViews();
  redirect(`/log?sessionId=${existing.sessionId}`);
}

export async function removeWorkoutSet(formData: FormData) {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);
  const setId = String(formData.get("setId") ?? "");
  const existing = await prisma.workoutSet.findFirst({
    where: { id: setId, sessionExercise: { session: { userId, status: editableSessionStatusWhere() } } },
    include: { sessionExercise: { include: { session: true } } },
  });
  if (!existing) redirect("/log");

  await prisma.workoutSet.delete({ where: { id: existing.id } });
  if (existing.sessionExercise.session.status === "COMPLETED") revalidateCompletedWorkoutViews();
  redirect(`/log?sessionId=${existing.sessionExercise.sessionId}`);
}

export async function updateSessionExercise(sessionExerciseId: string, formData: FormData) {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);
  const existing = await prisma.workoutSessionExercise.findFirst({
    where: { id: sessionExerciseId, session: { userId, status: editableSessionStatusWhere() } },
    include: { session: true, exercise: true, templateExercise: { include: { movementGroup: true, exercise: { include: { movementGroup: true } } } } },
  });
  if (!existing) redirect("/log");

  if (isOneOffAlternative(existing.exerciseChoiceIntent)) {
    await prisma.workoutSessionExercise.update({ where: { id: existing.id }, data: { notes: String(formData.get("notes") ?? "").trim().slice(0, 2000) || null } });
    redirect(`/log?sessionId=${existing.sessionId}`);
  }

  const input = stimulusSessionExerciseSchema.parse({
    exerciseId: formData.get("exerciseId"),
    notes: formData.get("notes") ?? "",
  });

  const exercise = await prisma.exercise.findFirst({
    where: { id: input.exerciseId, ...activeExerciseWhere(userId) },
  });
  if (!exercise) redirect(`/log?sessionId=${existing.sessionId}`);

  const slotMovementGroupId = existing.templateExercise?.movementGroupId ?? existing.templateExercise?.exercise.movementGroupId ?? existing.exercise.movementGroupId;
  if (slotMovementGroupId && exercise.movementGroupId !== slotMovementGroupId) {
    redirect(`/log?sessionId=${existing.sessionId}`);
  }

  await prisma.workoutSessionExercise.update({
    where: { id: existing.id, exerciseChoiceIntent: existing.exerciseChoiceIntent },
    data: {
      exerciseId: input.exerciseId,
      exerciseChoiceIntent: formData.get("exerciseChoiceIntent") === "TEMPORARY" ? "TEMPORARY" : "PERSISTENT",
      isSubstitution: input.exerciseId !== existing.exerciseId || existing.isSubstitution,
      substitutedFromExerciseId: input.exerciseId !== existing.exerciseId ? existing.exerciseId : existing.substitutedFromExerciseId,
      notes: input.notes || null,
    },
  });

  if (existing.session.status === "COMPLETED") revalidateCompletedWorkoutViews();
  redirect(`/log?sessionId=${existing.sessionId}`);
}

export async function addSessionExercise(formData: FormData) {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);
  const sessionId = String(formData.get("sessionId") ?? "");
  const exerciseId = String(formData.get("exerciseId") ?? "");
  const session = await prisma.workoutSession.findFirst({
    where: { id: sessionId, userId, status: editableSessionStatusWhere() },
    include: { exercises: { orderBy: { sortOrder: "desc" }, take: 1 } },
  });
  if (!session) redirect("/log");

  const exercise = await prisma.exercise.findFirst({
    where: { id: exerciseId, ...activeExerciseWhere(userId) },
  });
  if (!exercise) redirect(`/log?sessionId=${session.id}`);

  const normalSetType =
    (await prisma.setType.findFirst({ where: { slug: "normal", userId: null, isActive: true } })) ??
    (await prisma.setType.findFirst({
      where: { isActive: true, OR: [{ userId: null }, { userId }] },
      orderBy: [{ userId: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
    }));
  if (!normalSetType) redirect(`/log?sessionId=${session.id}`);

  await prisma.$transaction(async (tx) => {
    const created = await tx.workoutSessionExercise.create({
      data: {
        sessionId: session.id,
        exerciseId,
        sortOrder: (session.exercises[0]?.sortOrder ?? -1) + 1,
        isSubstitution: false,
        completedSets: 0,
        stimulusSetTypeId: normalSetType.id,
        repRangeStatus: "IN_RANGE",
        effortStatus: "PRODUCTIVE",
      },
    });
    await tx.workoutSet.create({
      data: {
        sessionExerciseId: created.id,
        setNumber: 1,
        setTypeId: normalSetType.id,
        isCompleted: false,
        repRangeStatus: "IN_RANGE",
        effortStatus: "PRODUCTIVE",
        painFlag: false,
      },
    });
  });

  if (session.status === "COMPLETED") revalidateCompletedWorkoutViews();
  redirect(`/log?sessionId=${session.id}`);
}

export async function finishWorkout(sessionId: string, formData: FormData) {
  const userId = await requireUserId();
  const prisma = getUserExercisePrisma(userId);
  const session = await prisma.workoutSession.findFirst({ where: { id: sessionId, userId, status: "DRAFT" } });
  if (!session) redirect("/log");
  const input = finishWorkoutSchema.parse({ notes: formData.get("notes") ?? "" });

  const changed = await prisma.workoutSession.updateMany({
    where: { id: session.id, userId, status: "DRAFT" },
    data: {
      status: "COMPLETED",
      completedAt: new Date(),
      notes: input.notes || null,
      aiAnalysisStatus:
        process.env.AUTO_WORKOUT_ANALYSIS_ENABLED === "false"
          ? "NOT_REQUESTED"
          : "PENDING",
      aiAnalysisError: null,
    },
  });

  if (!changed.count) redirect(`/log?sessionId=${session.id}`);
  after(async () => {
    await runAutomaticPostWorkoutCoaching(session.id, userId);
  });

  revalidateCompletedWorkoutViews();
  redirect(`/log?sessionId=${session.id}`);
}
