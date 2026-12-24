"use server";

import { getCoachingGoals } from "./coaching-goals";
import { compactComparableExposures } from "@/lib/coaching/exposure-tolerance";
import { getReviewedTrialMemory } from "./trial-outcomes";
import { summarizeHistoricalMesocycle } from "@/lib/coaching/historical-mesocycle";
import { LONGITUDINAL_EVIDENCE_POLICY } from "@/lib/coaching/longitudinal-evidence";
import { getLocalRecoveryContext } from "./local-recovery";

import { getNutritionTrainingContext } from "./nutrition-context";

import { approvedDesignContext } from "@/lib/mesocycle-design/handoff";

import { getUserExercisePrisma } from "@/lib/server/effective-exercise-data";


import { getPhysiqueEvidence } from "@/lib/server/physique-evidence";


import { mechanicsBasis, summarizeExerciseMechanics } from "@/lib/coaching/exercise-mechanics";

import { activeExerciseWhere } from "@/lib/server/exercise-catalog-policy";

import { ModelPhaseRecommendationSchema } from "@/lib/ai/phase-recommendation-schema";
import { validatePhaseRecommendation } from "@/lib/coaching/phase-recommendation";
import { summarizeCoachAnalysis } from "@/lib/coaching/coach-evidence-summary";

import { secondaryContributionFor } from "@/lib/coaching/secondary-contribution";

import { revalidatePath } from "next/cache";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import type { Prisma } from "@prisma/client";

import {
  LongitudinalDecisionSchema,
  MesocycleMovementRecommendationSchema,
  MesocyclePriorityRecommendationSchema,
  MesocycleRecommendationSchema,
  type MesocycleRecommendation,
} from "@/lib/ai/mesocycle-recommendation-schema";
import { getOpenAIClient } from "@/lib/ai/openai";
import { getCoachingModelConfig, logCoachingModelUsage } from "@/lib/ai/coaching-models";
import { TRAINING_PROGRAMMING_POLICY, T3_PHASE_RECOMMENDATION_POLICY } from "@/lib/ai/training-policy";
import {
  WorkoutAnalysisSchema,
  type WorkoutAnalysis,
} from "@/lib/ai/workout-analysis-schema";

import { getStimulusContribution } from "@/lib/workouts/stimulus";
import { getEnergyPhaseContext, getEnergyPhaseTimeline } from "@/lib/server/energy-phases";
import { checkinQueryEndExclusive, selectMesocycleCheckins } from "@/lib/coaching/mesocycle-checkins";
import { mesocycleCompletedWorkoutWhere } from "@/lib/coaching/mesocycle-training-window";

const DAY_MS = 24 * 60 * 60 * 1000;

function mesocycleEnd(row: { startDate: Date; lengthWeeks: number; actualEndDate: Date | null }) {
  return row.actualEndDate ?? new Date(row.startDate.getTime() + row.lengthWeeks * 7 * DAY_MS - DAY_MS);
}

async function checkinsForMesocycle(userId: string, row: { programId: string; startDate: Date; lengthWeeks: number; actualEndDate: Date | null }, now: Date) {
  const prisma = getUserExercisePrisma(userId);
  const endDate = mesocycleEnd(row);
  const [prior, logs] = await Promise.all([
    prisma.programMesocycle.findFirst({
      where: { userId, isArchived: false, startDate: { lt: row.startDate } },
      orderBy: { startDate: "desc" },
      select: { startDate: true, lengthWeeks: true, actualEndDate: true },
    }),
    prisma.metricLog.findMany({
      where: { userId, isDraft: false, loggedAt: {
        gte: new Date(row.startDate.getTime() - 14 * DAY_MS),
        lt: new Date(Math.min(checkinQueryEndExclusive(now).getTime(), endDate.getTime() + 8 * DAY_MS)),
      }, logType: { in: ["MESOCYCLE_START", "MESOCYCLE_END", "MESOCYCLE_CHECKIN"] } },
      orderBy: { loggedAt: "asc" },
      select: { loggedAt: true, updatedAt: true, logType: true, checkinData: true, chest: true, shoulders: true, arms: true, thighs: true, glutes: true, calves: true,
        bodyweight: true, waist: true },
    }),
  ]);
  const priorEndDate = prior ? mesocycleEnd(prior) : null;
  return selectMesocycleCheckins({ logs, startDate: row.startDate, endDate, priorEndDate, now });
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function round(value: number, decimals = 1) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function dateOnly(value: Date | null | undefined) {
  return value ? value.toISOString().slice(0, 10) : null;
}

function humanize(value: string | null | undefined) {
  if (!value) return null;
  return value
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/\b\w/g, (match) => match.toUpperCase());
}

function parseStoredAnalysis(value: unknown): WorkoutAnalysis | null {
  const current = WorkoutAnalysisSchema.safeParse(value);
  if (current.success) return current.data;

  if (value && typeof value === "object" && !Array.isArray(value)) {
    const legacy = WorkoutAnalysisSchema.safeParse({
      ...(value as Record<string, unknown>),
      movementPatternAssessments: [],
    });
    if (legacy.success) return legacy.data;
  }

  return null;
}

function metricSnapshot(metric: {
  loggedAt: Date;
  bodyweight: unknown;
  waist: unknown;
  chest: unknown;
  shoulders: unknown;
  arms: unknown;
  thighs: unknown;
  glutes: unknown;
  calves: unknown;
} | null) {
  if (!metric) return null;
  return {
    loggedAt: metric.loggedAt.toISOString(),
    bodyweight: finiteNumber(metric.bodyweight),
    waist: finiteNumber(metric.waist),
    chest: finiteNumber(metric.chest),
    shoulders: finiteNumber(metric.shoulders),
    arms: finiteNumber(metric.arms),
    thighs: finiteNumber(metric.thighs),
    glutes: finiteNumber(metric.glutes),
    calves: finiteNumber(metric.calves),
  };
}

function symptomKey(location: string | null, side: string | null) {
  return `${location ?? "OTHER"}:${side ?? "NA"}`;
}

function parseExecutionCompromise(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { compromised: false, reasons: [] as string[] };
  }
  const raw = value as Record<string, unknown>;
  return {
    compromised: raw.executionCompromised === true,
    reasons: Array.isArray(raw.executionReasons)
      ? raw.executionReasons
          .filter((reason): reason is string => typeof reason === "string")
          .slice(0, 6)
      : [],
  };
}

type ExecutionAccumulator = {
  exerciseName: string;
  movementPatternName: string;
  completedSets: number;
  compromisedSets: number;
  affectedExposures: number;
  reasons: Set<string>;
};

function summarizeExecutionQuality(
  sessions: Array<{
    exercises: Array<{
      exercise: {
        name: string;
        movementGroup: { name: string };
      };
      sets: Array<{
        isCompleted: boolean;
        intensifierDetails?: unknown;
      }>;
    }>;
  }>,
) {
  const byExercise = new Map<string, ExecutionAccumulator>();
  let completedSets = 0;
  let compromisedSets = 0;
  let affectedExerciseExposures = 0;

  for (const session of sessions) {
    for (const exposure of session.exercises) {
      const completed = exposure.sets.filter((set) => set.isCompleted);
      if (completed.length === 0) continue;
      completedSets += completed.length;

      const compromised = completed.filter(
        (set) => parseExecutionCompromise(set.intensifierDetails).compromised,
      );
      if (compromised.length === 0) continue;

      compromisedSets += compromised.length;
      affectedExerciseExposures += 1;
      const key = `${exposure.exercise.name}:${exposure.exercise.movementGroup.name}`;
      const existing = byExercise.get(key) ?? {
        exerciseName: exposure.exercise.name,
        movementPatternName: exposure.exercise.movementGroup.name,
        completedSets: 0,
        compromisedSets: 0,
        affectedExposures: 0,
        reasons: new Set<string>(),
      };
      existing.completedSets += completed.length;
      existing.compromisedSets += compromised.length;
      existing.affectedExposures += 1;
      for (const set of compromised) {
        for (const reason of parseExecutionCompromise(set.intensifierDetails).reasons) {
          existing.reasons.add(reason);
        }
      }
      byExercise.set(key, existing);
    }
  }

  return {
    completedSets,
    compromisedSets,
    affectedExerciseExposures,
    compromisedSetPct:
      completedSets > 0 ? round((compromisedSets / completedSets) * 100, 1) : 0,
    byExercise: [...byExercise.values()]
      .sort((a, b) => b.compromisedSets - a.compromisedSets)
      .slice(0, 12)
      .map((item) => ({
        exerciseName: item.exerciseName,
        movementPatternName: item.movementPatternName,
        completedSets: item.completedSets,
        compromisedSets: item.compromisedSets,
        affectedExposures: item.affectedExposures,
        reasons: [...item.reasons],
      })),
  };
}

type SymptomAccumulator = {
  location: string;
  side: string | null;
  exposures: number;
  firstDate: Date;
  lastDate: Date;
  exercises: Set<string>;
  movementPatterns: Set<string>;
  impacts: Set<string>;
  notes: string[];
};

function summarizeSymptoms(
  sessions: Array<{
    performedAt: Date;
    exercises: Array<{
      painFlag: boolean;
      painLocation: string | null;
      painSide: string | null;
      painImpact: string | null;
      painNote: string | null;
      exercise: {
        name: string;
        movementGroup: { name: string };
      };
    }>;
  }>,
) {
  const byRegion = new Map<string, SymptomAccumulator>();

  for (const session of sessions) {
    for (const exposure of session.exercises) {
      if (!exposure.painFlag) continue;
      const key = symptomKey(exposure.painLocation, exposure.painSide);
      const existing = byRegion.get(key) ?? {
        location: humanize(exposure.painLocation) ?? "Other / unspecified",
        side:
          exposure.painSide && exposure.painSide !== "NA"
            ? humanize(exposure.painSide)
            : null,
        exposures: 0,
        firstDate: session.performedAt,
        lastDate: session.performedAt,
        exercises: new Set<string>(),
        movementPatterns: new Set<string>(),
        impacts: new Set<string>(),
        notes: [],
      };

      existing.exposures += 1;
      if (session.performedAt < existing.firstDate) existing.firstDate = session.performedAt;
      if (session.performedAt > existing.lastDate) existing.lastDate = session.performedAt;
      existing.exercises.add(exposure.exercise.name);
      existing.movementPatterns.add(exposure.exercise.movementGroup.name);
      if (exposure.painImpact) existing.impacts.add(humanize(exposure.painImpact) ?? exposure.painImpact);
      if (exposure.painNote && existing.notes.length < 4) existing.notes.push(exposure.painNote);
      byRegion.set(key, existing);
    }
  }

  return [...byRegion.values()]
    .sort((a, b) => b.exposures - a.exposures)
    .map((item) => {
      const spanDays = Math.max(
        0,
        Math.round((item.lastDate.getTime() - item.firstDate.getTime()) / DAY_MS),
      );
      const functionLimiting = item.impacts.has("Changed Or Stopped");
      const signalStrength =
        item.exposures >= 3 && (spanDays >= 7 || functionLimiting)
          ? "PERSISTENT"
          : item.exposures >= 2
            ? "REPEATED"
            : "ISOLATED";

      return {
        location: item.location,
        side: item.side,
        exposures: item.exposures,
        firstDate: dateOnly(item.firstDate),
        lastDate: dateOnly(item.lastDate),
        spanDays,
        signalStrength,
        affectedExercises: [...item.exercises],
        affectedMovementPatterns: [...item.movementPatterns],
        impacts: [...item.impacts],
        notes: item.notes,
      };
    });
}

async function buildMesocycleContext(userId: string, requestedMesocycleId?: string) {
  const prisma = getUserExercisePrisma(userId);
  const program = await prisma.program.findFirst({
    where: { userId, isActive: true, isArchived: false },
    select: {
      id: true,
      name: true,
      activePhase: true,
      secondaryContribution: true,
      priorityMuscles: {
        select: { muscleId: true, muscle: { select: { name: true } } },
      },
    },
  });

  if (!program) {
    throw new Error("No active program is available for mesocycle recommendations.");
  }

  const mesocycle = await prisma.programMesocycle.findFirst({
    where: {
      userId,
      programId: program.id,
      isArchived: false,
      ...(requestedMesocycleId
        ? { id: requestedMesocycleId }
        : { actualEndDate: null, startDate: { lte: new Date() } }),
    },
    orderBy: { startDate: "desc" },
    include: {
      musclePriorities: { include: { muscle: true }, orderBy: { muscle: { sortOrder: "asc" } } },
      volumeTargets: {
        include: { muscle: true },
        orderBy: { muscle: { sortOrder: "asc" } },
      },
      movementVolumeTargets: {
        include: { movementGroup: true },
        orderBy: { movementGroup: { sortOrder: "asc" } },
      },
    },
  });

  if (!mesocycle || (!requestedMesocycleId && mesocycle.startDate.getTime() + mesocycle.lengthWeeks * 7 * DAY_MS <= Date.now())) {
    throw new Error("A current mesocycle is required for mesocycle recommendations.");
  }
  if (!mesocycle.t3ActivatedAt || mesocycle.musclePriorities.length === 0) {
    throw new Error("Configure T3 muscle priorities before a next-block review.");
  }
  const boundaryCheckins = await checkinsForMesocycle(userId, {
    programId: program.id, startDate: mesocycle.startDate,
    lengthWeeks: mesocycle.lengthWeeks, actualEndDate: mesocycle.actualEndDate,
  }, new Date());

  const plannedEnd = new Date(
    mesocycle.startDate.getTime() + mesocycle.lengthWeeks * 7 * DAY_MS - DAY_MS,
  );
  const now = new Date();

  const [sessions, priorMesocycles, candidateExercises] = await Promise.all([
    prisma.workoutSession.findMany({
      where: mesocycleCompletedWorkoutWhere({ userId, programId: program.id,
        startDate: mesocycle.startDate, endDate: mesocycleEnd(mesocycle) }),
      orderBy: { performedAt: "asc" },
      select: {
        id: true,
        name: true,
        performedAt: true,
        templateId: true,
        aiAnalysis: true,
        exercises: {
          orderBy: { sortOrder: "asc" },
          select: {
            id: true, exerciseId: true, sortOrder: true, muscleSnapshot: true, exerciseChoiceIntent: true,
            painFlag: true,
            painLocation: true,
            painSide: true,
            painImpact: true,
            painNote: true,
            exercise: {
              select: {
                name: true,
                movementGroupId: true,
                movementGroup: { select: { name: true } },
                primaryMuscles: {
                  select: { muscleId: true, muscle: { select: { name: true } } },
                },
                secondaryMuscles: {
                  select: { muscleId: true, contributionEstimate: true, muscle: { select: { name: true } } },
                },
              },
            },
            sets: {
              where: { isCompleted: true },
              orderBy: { setNumber: "asc" },
              select: {
                setNumber: true, setTypeId: true, startedAt: true, endedAt: true,
                weight: true, reps: true, rir: true, painFlag: true,
                isCompleted: true,
                intensifierDetails: true,
                setType: {
                  select: { multiplier: true, isIntensifier: true, slug: true, name: true },
                },
              },
            },
          },
        },
      },
    }),
    prisma.programMesocycle.findMany({
      where: {
        userId, actualEndDate: { gte: new Date(+mesocycle.startDate - 183 * DAY_MS), lt: mesocycle.startDate },
        startDate: { lt: mesocycle.startDate },
      },
      orderBy: [{ actualEndDate: "desc" }, { id: "asc" }],
      take: 8,
      select: {
        id: true, programId: true, name: true, phase: true, startDate: true, lengthWeeks: true, actualEndDate: true,
        musclePriorities: { select: { muscleId: true, priority: true, coachTargetWeeklySets: true, muscle: { select: { name: true } } } },
        volumeTargets: { select: { muscleId: true, targetSets: true, minimumSets: true, maximumSets: true,
          priorityLevel: true, muscle: { select: { name: true } } } },
      },
    }),
    prisma.exercise.findMany({
      where: { ...activeExerciseWhere(userId) },
      select: { id: true, name: true, setupNotes: true, movementGroupId: true, movementGroup: { select: { name: true } },
        secondaryMuscles: { select: { muscleId: true } },
        primaryMuscles: { select: { muscleId: true, muscle: { select: { name: true } } } },
        coachingProfiles: { where: { userId }, select: { mechanicsProfile: true, executionSetup: true, preference: true }, take: 1 } },
    }),
  ]);

  const effectiveNow = mesocycle.actualEndDate && mesocycle.actualEndDate < now
    ? mesocycle.actualEndDate : now;
  const elapsedDays = Math.max(
    1,
    Math.min(
      mesocycle.lengthWeeks * 7,
      Math.floor((effectiveNow.getTime() - mesocycle.startDate.getTime()) / DAY_MS) + 1,
    ),
  );
  const elapsedWeeks = Math.max(1, elapsedDays / 7);
  const totals = new Map<string, number>();

  for (const session of sessions) {
    for (const exposure of session.exercises) {
      const contribution = getStimulusContribution({ sets: exposure.sets });
      if (contribution.completed <= 0) continue;

      for (const link of exposure.exercise.primaryMuscles) {
        totals.set(
          link.muscleId,
          (totals.get(link.muscleId) ?? 0) + contribution.productiveEquivalent,
        );
      }
      for (const link of exposure.exercise.secondaryMuscles) {
        totals.set(
          link.muscleId,
          (totals.get(link.muscleId) ?? 0) +
            contribution.productiveEquivalent * secondaryContributionFor(link),
        );
      }
    }
  }

  const startMetric = boundaryCheckins.start;
  const endMetric = boundaryCheckins.end;
  const symptomSummary = summarizeSymptoms(sessions);
  const executionSummary = summarizeExecutionQuality(sessions);
  const analyzedSessions = sessions
    .map((session) => ({
      session,
      analysis: parseStoredAnalysis(session.aiAnalysis),
    }))
    .filter(
      (row): row is { session: (typeof sessions)[number]; analysis: WorkoutAnalysis } =>
        Boolean(row.analysis),
    );

  const earliest = priorMesocycles.reduce((start, block) => Math.min(start, +block.startDate), +mesocycle.startDate);
  const windows = priorMesocycles.map(block => mesocycleCompletedWorkoutWhere({
    userId, programId: block.programId, startDate: block.startDate, endDate: block.actualEndDate!,
  }));
  const [historySessions, historicalMetrics] = await Promise.all([
    windows.length ? prisma.workoutSession.findMany({
      where: { userId, status: "COMPLETED", OR: windows },
      orderBy: { performedAt: "asc" },
      select: { mesocycleId: true, programId: true, performedAt: true, exercises: {
        orderBy: { sortOrder: "asc" },
        select: { exerciseId: true, sortOrder: true, exerciseChoiceIntent: true, painFlag: true,
          exercise: { select: { name: true, primaryMuscles: { select: { muscleId: true } },
            secondaryMuscles: { select: { muscleId: true, contributionEstimate: true } } } },
          sets: { where: { isCompleted: true }, orderBy: { setNumber: "asc" },
            select: { isCompleted: true, setNumber: true, weight: true, reps: true, rir: true, painFlag: true, intensifierDetails: true,
              setType: { select: { multiplier: true, isIntensifier: true, slug: true } } } },
        },
      } },
    }) : Promise.resolve([]),
    windows.length ? prisma.metricLog.findMany({
      where: { userId, isDraft: false, loggedAt: { gte: new Date(earliest - 14 * DAY_MS), lt: checkinQueryEndExclusive(now) },
        logType: { in: ["MESOCYCLE_START", "MESOCYCLE_END", "MESOCYCLE_CHECKIN"] } },
      orderBy: { loggedAt: "asc" },
      select: { loggedAt: true, logType: true, bodyweight: true, waist: true, checkinData: true, chest: true, shoulders: true, arms: true, thighs: true, glutes: true, calves: true },
    }) : Promise.resolve([]),
  ]);
  const focusIds = new Set(mesocycle.musclePriorities.filter(row => row.priority === "SPECIALIZE" || row.priority === "GROW").map(row => row.muscleId));
  const historicalBlocks = priorMesocycles.map((block, index) => {
    const window = windows[index];
    const logged = historySessions.filter(session => session.programId === block.programId &&
      session.performedAt >= window.performedAt.gte && session.performedAt < window.performedAt.lt &&
      (session.mesocycleId === block.id || (!session.mesocycleId &&
        windows.filter(other => other.programId === session.programId &&
          session.performedAt >= other.performedAt.gte && session.performedAt < other.performedAt.lt).length === 1)));
    const previous = priorMesocycles.slice(index + 1).find(row => row.programId === block.programId);
    const summary = summarizeHistoricalMesocycle({
      mesocycle: block, sessions: logged.map(session => ({ ...session, mesocycleId: block.id })),
      metrics: historicalMetrics, priorEndDate: previous?.actualEndDate ?? null,
    });
    const performance = new Map<string, { exercise: string; exerciseId: string; position: number; samples: Array<{ date: string; weight: number; reps: number; rir: number }> }>();
    for (const session of logged) for (const item of session.exercises) {
      if (item.exerciseChoiceIntent === "TEMPORARY" || item.exerciseChoiceIntent === "ONE_OFF_EQUIVALENT" || item.painFlag ||
          !item.exercise.primaryMuscles.some(link => focusIds.has(link.muscleId))) continue;
      const first = item.sets[0];
      if (!first || first.setType.isIntensifier || first.setType.slug !== "normal" || first.painFlag ||
          parseExecutionCompromise(first.intensifierDetails).compromised || first.weight == null || !first.reps || first.rir == null) continue;
      const key = `${item.exerciseId}:${item.sortOrder}`;
      const row = performance.get(key) ?? { exercise: item.exercise.name, exerciseId: item.exerciseId, position: item.sortOrder + 1, samples: [] };
      row.samples.push({ date: dateOnly(session.performedAt)!, weight: Number(first.weight), reps: first.reps, rir: Number(first.rir) });
      performance.set(key, row);
    }
    return { ...summary,
      muscleDoses: summary.muscleDoses.filter(row => focusIds.has(row.muscleId) ||
        ("priority" in row && (row.priority === "SPECIALIZE" || row.priority === "GROW"))).slice(0, 16),
      performance: [...performance.values()].sort((a,b) => b.samples.length - a.samples.length).slice(0, 5)
        .map(({ samples, ...row }) => ({ ...row, exposures: samples.length, first: samples[0], last: samples.at(-1) })),
    };
  });

  const historyMode =
    historicalBlocks.filter(block => block.loggedSessions > 0).length === 0
      ? "FIRST_MESOCYCLE"
      : historicalBlocks.filter(block => block.loggedSessions > 0).length === 1
        ? "LIMITED_HISTORY"
        : "ESTABLISHED_HISTORY";

  const declaredEnergyPhase = await getEnergyPhaseContext(userId, now);
  const energyPhaseTimeline = await getEnergyPhaseTimeline(userId, now);
  const recoveryObservations = await prisma.metricLog.findMany({
    where: { userId, isDraft: false, loggedAt: { gte: new Date(now.getTime() - 42 * DAY_MS), lt: checkinQueryEndExclusive(now) } },
    orderBy: { loggedAt: "desc" }, take: 84,
    select: { loggedAt: true, bodyweight: true, waist: true, sleepDuration: true, sleepQuality: true, stress: true, readiness: true, manualFatigue: true, sorenessJointIrritation: true },
  });
  const primaryPatternMap = new Map<string, { primaryMuscle: string; movementPatternName: string; availableExerciseCount: number; exampleExercises: string[]; preferredExamples: string[] }>();
  for (const exercise of candidateExercises.filter((entry) => entry.coachingProfiles[0]?.preference !== "AVOID")) {
    for (const link of exercise.primaryMuscles) {
      const key = `${link.muscle.name}:${exercise.movementGroup.name}`;
      const row = primaryPatternMap.get(key) ?? { primaryMuscle: link.muscle.name,
        movementPatternName: exercise.movementGroup.name, availableExerciseCount: 0, exampleExercises: [], preferredExamples: [] };
      row.availableExerciseCount += 1;
      if (row.exampleExercises.length < 3) row.exampleExercises.push(exercise.name);
      if (exercise.coachingProfiles[0]?.preference === "PREFERRED" && row.preferredExamples.length < 2) row.preferredExamples.push(exercise.name);
      primaryPatternMap.set(key, row);
    }
  }
  const context = {
    coachingGoals: await getCoachingGoals(userId),
    reviewedTrials: await getReviewedTrialMemory(userId, { nutrition: true, weekly: true }),
    localRecovery: await getLocalRecoveryContext(userId),
    approvedMesocycleDesign: approvedDesignContext(mesocycle.approvedDesign),
    physiqueEvidence: await getPhysiqueEvidence(userId, boundaryCheckins.end?.loggedAt ?? effectiveNow, true),
    policy: TRAINING_PROGRAMMING_POLICY,
    nutritionContext: await getNutritionTrainingContext(userId, now),
    declaredEnergyPhase,
    energyPhaseTimeline,
    recoveryObservations: recoveryObservations.map((row) => ({ ...row, loggedAt: row.loggedAt.toISOString(), bodyweight: finiteNumber(row.bodyweight), waist: finiteNumber(row.waist), sleepDuration: finiteNumber(row.sleepDuration) })),
    historyMode,
    historyInterpretation:
      historyMode === "FIRST_MESOCYCLE"
        ? "No completed prior mesocycle is available for individualized dose-response comparison. Prefer HOLD under uncertainty and make only well-supported changes."
        : historyMode === "LIMITED_HISTORY"
          ? "One completed prior mesocycle exists. Historical response is supporting evidence, not a stable individualized dose-response model."
          : "Multiple completed prior mesocycles exist. Historical response can carry more weight when measurement and training exposure are comparable.",
    program: {
      id: program.id,
      name: program.name,
      phase: program.activePhase,
      priorityMuscles: program.priorityMuscles.map((row) => ({
        muscleId: row.muscleId,
        muscleName: row.muscle.name,
      })),
    },
    currentMesocycle: {
      id: mesocycle.id,
      name: mesocycle.name,
      phase: mesocycle.phase,
      startDate: dateOnly(mesocycle.startDate),
      plannedEndDate: dateOnly(plannedEnd),
      lengthWeeks: mesocycle.lengthWeeks,
      actualEndDate: dateOnly(mesocycle.actualEndDate),
      elapsedDays,
      completedSessions: sessions.length,
      analyzedSessions: analyzedSessions.length,
      analysisCoveragePct:
        sessions.length > 0
          ? round((analyzedSessions.length / sessions.length) * 100, 0)
          : 0,
      priorityAssignments: mesocycle.musclePriorities.map((target) => ({
        muscleName: target.muscle.name,
        priority: target.priority,
        baselineWeeklySets: finiteNumber(target.baselineWeeklySets),
        coachTargetWeeklySets: finiteNumber(target.coachTargetWeeklySets),
        usefulDoseRange: [finiteNumber(target.rangeMinimumSets), finiteNumber(target.rangeMaximumSets)],
        coachingStatus: target.coachingStatus,
        actualAverageWeeklyEffectiveSets: round((totals.get(target.muscleId) ?? 0) / elapsedWeeks, 1),
      })),
      legacyMuscleVolumes: mesocycle.volumeTargets.map((target) => ({
        muscleId: target.muscleId,
        muscleName: target.muscle.name,
        prescribedWeeklyTarget: finiteNumber(target.targetSets),
        minimumWeekly: finiteNumber(target.minimumSets),
        maximumWeekly: finiteNumber(target.maximumSets),
        priorityLevel: target.priorityLevel,
        actualAverageWeeklyEffectiveSets: round(
          (totals.get(target.muscleId) ?? 0) / elapsedWeeks,
          1,
        ),
      })),
      movementTargets: mesocycle.movementVolumeTargets.map((target) => ({
        movementPatternId: target.movementGroupId,
        movementPatternName: target.movementGroup.name,
        targetWeeklySets: finiteNumber(target.targetSets),
      })),
    },
    workoutEvidence: analyzedSessions.slice(-10).map(({ session, analysis }) => ({
      date: dateOnly(session.performedAt),
      workoutName: session.name,
      ...summarizeCoachAnalysis(analysis),
    })),
    recentPerformanceObservations: sessions.slice(-16).map((session) => ({
      date: session.performedAt.toISOString(),
      exercises: session.exercises.map((row, index) => ({ name: row.exercise.name, movementPatternId: row.exercise.movementGroupId, position: index + 1, pain: row.painFlag,
        // Early sets anchor comparisons; the existing workout synthesis covers later decay.
        sets: row.sets.slice(0, 2).map((set) => ({ weight: finiteNumber(set.weight), reps: set.reps, rir: finiteNumber(set.rir), pain: set.painFlag, protocol: set.setType.slug, execution: parseExecutionCompromise(set.intensifierDetails),
          protocolDetails: set.intensifierDetails })) })),
    })),
    symptomEvidence: symptomSummary,
    executionEvidence: executionSummary,
    comparableExposures: compactComparableExposures(sessions.flatMap(session => session.exercises.map(row => ({
      ...row, session: { performedAt: session.performedAt, templateId: session.templateId, exercises: session.exercises },
    }))), energyPhaseTimeline),
    bodyMetrics: {
      start: metricSnapshot(startMetric),
      latest: metricSnapshot(endMetric),
      startSource: boundaryCheckins.startSource,
      comparableCircumferences: boundaryCheckins.sharedFields,
      evidenceMode: boundaryCheckins.ready ? "MATCHED_CIRCUMFERENCES_AVAILABLE" : "NO_MATCHED_CIRCUMFERENCES",
      caution:
        "When no matched circumferences are available, complete the training review and report size change as unverified. Comparable photos may support a qualitative observation. Circumference measures are noisy supporting evidence. Interpret with bodyweight, waist, training response, and measurement timing; do not infer precise muscle gain from a single change.",
    },
    historicalBlocks: historicalBlocks.map(block => ({ ...block,
      declaredEnergyPhases: energyPhaseTimeline.filter(phase => phase.startDate <= block.endDate &&
        (!phase.endDateExclusive || phase.endDateExclusive > block.startDate)).map(({ phase, startDate }) => ({ phase, startDate })),
    })),
    historicalWindow: { lookbackDays: 183, oldestIncludedBlockStart: historicalBlocks.at(-1)?.startDate ?? null,
      comparableEvidenceCaution: "Same exercise and ordinal position improve comparability but do not establish identical setup, execution, preceding work or rest. Logged work can be incomplete. Missing logs are unknown." },
    exerciseMechanicsCatalog: candidateExercises.map(exercise => ({ id: exercise.id, name: exercise.name,
      exerciseMechanics: summarizeExerciseMechanics(exercise.coachingProfiles[0]?.mechanicsProfile, mechanicsBasis(exercise, exercise.coachingProfiles[0]?.executionSetup ?? null)) })).filter(x => x.exerciseMechanics),
    availablePrimaryMovementPatterns: [...primaryPatternMap.values()],
  };

  return { context, mesocycleId: mesocycle.id };
}


function createRuntimeMesocycleSchema(context: Awaited<ReturnType<typeof buildMesocycleContext>>["context"]) {
  const muscleNames = [
    ...new Set(context.currentMesocycle.priorityAssignments.map((row) => row.muscleName)),
  ];
  const movementNames = [
    ...new Set([
      ...context.currentMesocycle.movementTargets.map((row) => row.movementPatternName),
      ...context.workoutEvidence.flatMap((workout) =>
        workout.movementPatterns.map((row) => row.movementPatternName),
      ),
      ...context.availablePrimaryMovementPatterns.map((row) => row.movementPatternName),
    ]),
  ];

  if (muscleNames.length === 0) {
    return MesocycleRecommendationSchema.extend({
      phaseRecommendation: ModelPhaseRecommendationSchema.nullable(),
      longitudinalDecisions: z.array(LongitudinalDecisionSchema).max(2),
    });
  }

  const muscleNameSchema = z.enum(muscleNames as [string, ...string[]]);
  return MesocycleRecommendationSchema.extend({
    phaseRecommendation: ModelPhaseRecommendationSchema.nullable(),
    historyMode: z.literal(context.historyMode),
    longitudinalDecisions: z.array(LongitudinalDecisionSchema).max(2),
    nextPriorities: z
      .array(
        MesocyclePriorityRecommendationSchema.extend({
          muscleName: muscleNameSchema,
        }),
      )
      .max(10),
    ...(movementNames.length ? { movementRecommendations: z
      .array(
        MesocycleMovementRecommendationSchema.extend({
          movementPatternName: z.enum(movementNames as [string, ...string[]]),
        }),
      )
      .max(10) } : {}),
  });
}

const MESOCYCLE_SYSTEM_INSTRUCTIONS = `
You are the end-of-mesocycle hypertrophy programming advisor inside a training tracker.
${T3_PHASE_RECOMMENDATION_POLICY}
${LONGITUDINAL_EVIDENCE_POLICY}

Use historicalBlocks for cross-block trends. Report the dates and the amount of comparable direct work actually available for the priority in question. Compare accepted physique assessments where genuinely comparable; no photos are reanalyzed. Note when planned work was not evidenced in the logs or a priority had too little exposure to judge. Keep a productive specialization through a short inconclusive block unless a goal change, stronger competing priority or tolerance signal justifies a change. If multiple comparable blocks underdeliver after consistent work, review exercise implementation and distribution before assuming more work is the answer.
Return one or two longitudinalDecisions that agree with the existing priority and movement proposals. Give the dated personal evidence, a distinct research principle or explicit coaching judgment if no direct research applies, and an observable reason to reconsider. A KEEP decision is useful. Do not frame a recommendation as already approved.

Use the supplied deterministic data and the Programming Policy as hard guidance. Your job is to recommend the NEXT mesocycle, not to diagnose injury and not to rewrite the entire program without cause.

Decision rules:
- HOLD is the default when evidence is mixed, sparse, or already productive.
- T3 owns in-block numeric dose assessment and adjustment proposals. This next-block review recommends outcome priorities and qualitative movement/template implications only. Do not prescribe exact weekly set targets or independently redo T3's volume decisions.
- Legacy numeric mesocycle targets and prior coach-owned dose estimates are historical context, not a ceiling or a required target for the next block. Prefer observed completed work and response, interpreted with body metrics, recovery, symptoms and execution quality.
- Upper, Mid and Lower chest are independently selectable emphases, but pressing work overlaps anatomically and in local recovery cost. Chest (unclassified) represents older general-chest records or exercises that require manual classification, not a fourth chest region. Historical total-chest targets cannot establish an individualized dose-response for one region; treat retrospectively classified exercise exposures as tentative evidence.
- Treat a dated cutting, maintaining or gaining phase as athlete intent. Phase starts do not imply immediate visible changes in waist, weight or gym performance; interpret trends with a transition lag and with actual measurements.
- Movement-pattern actions may keep, shift emphasis, or review an exercise implementation for the NEXT block; they do not authorize a numeric volume change or edit a template.
- For a promoted priority with insufficient direct coverage, consult the supplied exercise-to-primary-muscle movement map. You may identify a currently unused movement pattern and suitable exercise as a structural implication. An actual slot addition or zero-slot removal comes from the deterministic mesocycle planner and requires the athlete's approval.
- Each priority suggestion must name its current and suggested priority. KEEP means identical priorities; PROMOTE means more direct focus; DEMOTE means less direct focus. The athlete decides whether to adopt it for the next block.
- Priority status alone is not evidence that volume must increase.
- Current movement-pattern quality and historical response outrank generic volume theory.
- Do not infer individualized dose-response when historyMode is FIRST_MESOCYCLE. In that mode, make only conservative, well-supported changes and explicitly reflect lower confidence.
- Prefer changing an exercise implementation or reallocating a movement pattern before cutting an entire muscle's volume when symptoms are isolated to one exercise.
- Repeated symptoms across multiple exercises of the same movement pattern can justify a local movement-pattern volume reduction or substitution even when global recovery looks acceptable.
- A single mild symptom exposure is context, not automatic cause for a reduction.
- Repeated, persistent, worsening, or function-limiting symptom patterns can justify a precaution and may warrant professional clinical assessment. Do not name or diagnose a pathology.
- Symptom evidence outranks an otherwise marginal case for increasing the aggravating pattern.
- Treat repeated execution-compromised sets as context about exercise implementation and evidence quality. A heavier or higher-rep compromised set is not clean positive progression.
- A single compromised set is not a reason to change the next mesocycle. Repeated compromise across exposures, especially with the same reason or movement pattern, can justify setup/exercise review or reallocation when it aligns with other evidence.
- Do not interpret flat or noisy load/reps as a mesocycle failure when stimulus, execution, recovery, symptoms, and body-composition context are otherwise productive.
- Never prescribe a generic/global deload merely because one region or movement is problematic. Use local reductions/reallocation where appropriate.
- Circumference data are supporting evidence only and must be contextualized by bodyweight and waist.
- Return practical implications that can later be translated into template changes, but do not assume they have been applied automatically.
- Use only the exact muscle and movement-pattern names supplied in the context.
- Keep recommendations concise and specific. Avoid generic coaching filler.
- The athlete-facing summary should state the few conclusions that materially affect the next block. Do not enumerate every small performance fluctuation or create implied logbook targets. Internal reasoning can be richer than the visible explanation.
`;

export async function generateMesocycleRecommendationForUser(userId: string, requestedMesocycleId?: string) {
  const prisma = getUserExercisePrisma(userId);
  const { context, mesocycleId } = await buildMesocycleContext(userId, requestedMesocycleId);
  const client = getOpenAIClient();
  const aiConfig = getCoachingModelConfig("T3_MESOCYCLE");
  const model = aiConfig.request.model;
  const requestStartedAt = Date.now();
  const runtimeSchema = createRuntimeMesocycleSchema(context);

  const response = await client.responses.parse({
    ...aiConfig.request,
    input: [
      { role: "system", content: MESOCYCLE_SYSTEM_INSTRUCTIONS },
      {
        role: "user",
        content: `Review the current mesocycle and recommend the next mesocycle using the supplied evidence. Respect the historyMode, symptom evidence, execution-quality evidence, recovery/fatigue, body metrics, and hypertrophy-first policy.\n\n${JSON.stringify(context)}`,
      },
    ],
    text: {
      format: zodTextFormat(
        runtimeSchema,
        "hypertrophy_mesocycle_recommendation",
      ),
    },
  }, aiConfig.options);
  logCoachingModelUsage(aiConfig, response, requestStartedAt);

  const parsed = response.output_parsed;
  if (!parsed) {
    throw new Error(
      `OpenAI returned no parsed mesocycle recommendation. Response status: ${response.status}`,
    );
  }

  if (!parsed.longitudinalDecisions?.length) throw new Error("The review did not return a next-block decision. The saved review was kept.");
  parsed.phaseRecommendation = validatePhaseRecommendation(parsed.phaseRecommendation, context.declaredEnergyPhase, context.recentPerformanceObservations.flatMap((row) => row.exercises.map((exercise) => exercise.movementPatternId)));
  const assigned = new Map(context.currentMesocycle.priorityAssignments.map((row) => [row.muscleName, row.priority]));
  const rank = { INDIRECT_ONLY: 0, MAINTAIN: 1, GROW: 2, SPECIALIZE: 3 };
  const seen = new Set<string>();
  for (const row of parsed.nextPriorities) {
    if (!assigned.has(row.muscleName) || seen.has(row.muscleName)) {
      throw new Error("Next-block review returned an unknown or duplicate muscle.");
    }
    seen.add(row.muscleName);
    if (assigned.get(row.muscleName) !== row.currentPriority) {
      throw new Error("Next-block review changed the recorded current priority.");
    }
    const direction = Math.sign(rank[row.suggestedPriority] - rank[row.currentPriority]);
    if ((direction > 0 ? "PROMOTE" : direction < 0 ? "DEMOTE" : "KEEP") !== row.action) {
      throw new Error("Next-block priority direction is inconsistent.");
    }
  }

  await prisma.programMesocycle.update({
    where: { id: mesocycleId },
    data: {
      aiRecommendation: parsed as unknown as Prisma.InputJsonValue,
      aiRecommendationModel: model,
      aiRecommendedAt: new Date(),
    },
  });
  revalidatePath("/ai-analysis/mesocycle");



  return parsed;
}

export async function getCurrentMesocycleRecommendationForUser(userId: string): Promise<{
  id: string;
  name: string;
  phase: string;
  startDate: Date;
  lengthWeeks: number;
  aiRecommendation: MesocycleRecommendation | null;
  aiRecommendationModel: string | null;
  aiRecommendedAt: Date | null;
  completedWorkoutsInBlock: number | null;
  checkinStatus: { startSaved: boolean; endSaved: boolean; comparable: boolean; startSource: "EXPLICIT" | "PRIOR_END" | null } | null;
} | null> {
  const prisma = getUserExercisePrisma(userId);
  const program = await prisma.program.findFirst({
    where: { userId, isActive: true, isArchived: false },
    select: { id: true },
  });
  if (!program) return null;

  const now = new Date();
  const candidates = await prisma.programMesocycle.findMany({
    where: {
      userId,
      programId: program.id,
      isArchived: false,
      startDate: { lte: now },
    },
    orderBy: { startDate: "desc" },
    take: 12,
    select: {
      id: true,
      name: true,
      phase: true,
      startDate: true,
      lengthWeeks: true,
      aiRecommendation: true,
      aiRecommendationModel: true,
      aiRecommendedAt: true,
      actualEndDate: true,
      t3ActivatedAt: true,
    },
  });
  const current = candidates.find((row) => now.getTime() >= mesocycleEnd(row).getTime() - 7 * DAY_MS &&
    now.getTime() < mesocycleEnd(row).getTime() + 8 * DAY_MS) ??
    candidates.find((row) => now.getTime() < mesocycleEnd(row).getTime() + 8 * DAY_MS) ?? null;
  const mesocycle = current
    ? current
    : await prisma.programMesocycle.findFirst({
        where: { userId, programId: program.id, isArchived: false, aiRecommendedAt: { not: null } },
        orderBy: { startDate: "desc" },
        select: {
          id: true, name: true, phase: true, startDate: true, lengthWeeks: true,
          aiRecommendation: true, aiRecommendationModel: true, aiRecommendedAt: true,
          actualEndDate: true, t3ActivatedAt: true,
        },
      });
  if (!mesocycle) return null;
  const parsed = MesocycleRecommendationSchema.safeParse(mesocycle.aiRecommendation);
  const reviewWindow = current?.id === mesocycle.id && mesocycle.t3ActivatedAt && !parsed.success &&
    now.getTime() >= mesocycleEnd(mesocycle).getTime() - 7 * DAY_MS;
  const checkins = reviewWindow
      ? await checkinsForMesocycle(userId, { ...mesocycle, programId: program.id }, now)
      : null;
  const completedWorkoutsInBlock = checkins ? await prisma.workoutSession.count({
    where: mesocycleCompletedWorkoutWhere({ userId, programId: program.id,
      startDate: mesocycle.startDate, endDate: mesocycleEnd(mesocycle) }),
  }) : null;

  return {
    ...mesocycle,
    aiRecommendation: parsed.success ? parsed.data : null,
    completedWorkoutsInBlock,
    checkinStatus: checkins ? { startSaved: Boolean(checkins.start), endSaved: Boolean(checkins.end),
      comparable: checkins.ready, startSource: checkins.startSource } : null,
  };
}
