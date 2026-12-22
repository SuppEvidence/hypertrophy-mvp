import { maskExcludedCircumferences } from "./circumference-trends";
import { secondaryContributionFor } from "./secondary-contribution";
import { selectMesocycleCheckins } from "./mesocycle-checkins";
import { getStimulusContribution } from "@/lib/workouts/stimulus";

const DAY_MS = 86_400_000;

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function round(value: number, decimals = 1) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function dateOnly(value: Date) {
  return value.toISOString().slice(0, 10);
}

function daysBetween(start: Date, end: Date) {
  return Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1);
}

function metricSnapshot(metric: {
  loggedAt: Date;
  logType: string;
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
    logType: metric.logType,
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

function closestMetric(
  metrics: Array<{
    loggedAt: Date;
    logType: string;
    checkinData?: unknown;
    bodyweight: unknown;
    waist: unknown;
    chest: unknown;
    shoulders: unknown;
    arms: unknown;
    thighs: unknown;
    glutes: unknown;
    calves: unknown;
  }>,
  target: Date,
  preferredType: "MESOCYCLE_START" | "MESOCYCLE_END",
) {
  const withinWindow = metrics.filter(
    (metric) => Math.abs(metric.loggedAt.getTime() - target.getTime()) <= 14 * DAY_MS,
  );
  const preferred = withinWindow.filter(
    (metric) => (metric.logType === preferredType || metric.logType === "MESOCYCLE_CHECKIN"),
  );
  const candidates = preferred.length > 0 ? preferred : withinWindow;

  return (
    [...candidates].sort(
      (a, b) =>
        Math.abs(a.loggedAt.getTime() - target.getTime()) -
        Math.abs(b.loggedAt.getTime() - target.getTime()),
    )[0] ?? null
  );
}

export function summarizeHistoricalMesocycle(args: {
  mesocycle: {
    id: string;
    name: string;
    phase: string;
    startDate: Date;
    lengthWeeks: number;
    actualEndDate: Date | null;
    musclePriorities: Array<{ muscleId: string; priority: string; coachTargetWeeklySets: unknown; muscle: { name: string } }>;
    volumeTargets: Array<{
      muscleId: string;
      targetSets: unknown;
      minimumSets: unknown;
      maximumSets: unknown;
      priorityLevel: number;
      muscle: { name: string };
    }>;
  };
  sessions: Array<{
    mesocycleId: string | null;
    performedAt?: Date;
    exercises: Array<{
      painFlag?: boolean;
      exercise: {
        primaryMuscles: Array<{ muscleId: string }>;
        secondaryMuscles: Array<{ muscleId: string; contributionEstimate?: unknown }>;
      };
      sets: Array<{
        setNumber: number;
        isCompleted: boolean;
        painFlag?: boolean;
        setType: { multiplier: unknown; isIntensifier: boolean };
      }>;
    }>;
  }>;
  priorEndDate: Date | null;
  metrics: Array<{
    loggedAt: Date;
    logType: string;
    checkinData?: unknown;
    bodyweight: unknown;
    waist: unknown;
    chest: unknown;
    shoulders: unknown;
    arms: unknown;
    thighs: unknown;
    glutes: unknown;
    calves: unknown;
  }>;
}) {
  const { mesocycle, sessions } = args;
  const metrics = args.metrics.map(maskExcludedCircumferences);
  const totals = new Map<string, number>();
  const direct = new Map<string, number>();
  const directWeeks = new Map<string, Set<number>>();
  let loggedSessions = 0;
  let painfulExposures = 0;

  for (const session of sessions) {
    if (session.mesocycleId !== mesocycle.id) continue;

    if (session.exercises.some(row => row.sets.some(set => set.isCompleted))) loggedSessions++;
    for (const sessionExercise of session.exercises) {
      const contribution = getStimulusContribution({ sets: sessionExercise.sets });
      if (contribution.completed === 0) continue;

      if (sessionExercise.painFlag || sessionExercise.sets.some(set => set.isCompleted && set.painFlag)) painfulExposures++;
      for (const link of sessionExercise.exercise.primaryMuscles) {
        direct.set(link.muscleId, (direct.get(link.muscleId) ?? 0) + contribution.productiveEquivalent);
        if (session.performedAt) {
          const index = Math.max(0, Math.floor((+session.performedAt - +mesocycle.startDate) / (7 * DAY_MS)));
          const weeks = directWeeks.get(link.muscleId) ?? new Set<number>();
          weeks.add(index);
          directWeeks.set(link.muscleId, weeks);
        }
        totals.set(
          link.muscleId,
          (totals.get(link.muscleId) ?? 0) + contribution.productiveEquivalent,
        );
      }
      for (const link of sessionExercise.exercise.secondaryMuscles) {
        totals.set(
          link.muscleId,
          (totals.get(link.muscleId) ?? 0) +
            contribution.productiveEquivalent * secondaryContributionFor(link),
        );
      }
    }
  }

  const endDate =
    mesocycle.actualEndDate ??
    new Date(mesocycle.startDate.getTime() + mesocycle.lengthWeeks * 7 * DAY_MS - DAY_MS);
  const weeks = mesocycle.actualEndDate
    ? Math.max(1, daysBetween(mesocycle.startDate, mesocycle.actualEndDate) / 7)
    : Math.max(1, mesocycle.lengthWeeks);

  const checkins = selectMesocycleCheckins({ logs: metrics, startDate: mesocycle.startDate,
    endDate, priorEndDate: args.priorEndDate, now: new Date() });
  const startMetric = checkins.start ?? closestMetric(metrics, mesocycle.startDate, "MESOCYCLE_START");
  const endMetric = checkins.end ?? closestMetric(metrics, endDate, "MESOCYCLE_END");

  return {
    mesocycleId: mesocycle.id,
    name: mesocycle.name,
    phase: mesocycle.phase,
    startDate: dateOnly(mesocycle.startDate),
    endDate: dateOnly(endDate),
    loggedSessions,
    painfulExposures,
    approximateWeeks: round(weeks, 1),
    muscleDoses: mesocycle.musclePriorities.length ? mesocycle.musclePriorities.map((target) => ({
      muscleId: target.muscleId, muscleName: target.muscle.name, priority: target.priority,
      prescribedWeeklyTarget: finiteNumber(target.coachTargetWeeklySets),
      actualAverageWeeklyEffectiveSets: loggedSessions ? round((totals.get(target.muscleId) ?? 0) / weeks, 1) : null,
      actualAverageWeeklyDirectSets: loggedSessions ? round((direct.get(target.muscleId) ?? 0) / weeks, 1) : null,
      weeksWithLoggedDirectWork: loggedSessions ? (directWeeks.get(target.muscleId)?.size ?? 0) : null,
    })) : mesocycle.volumeTargets.map((target) => ({
      muscleId: target.muscleId,
      muscleName: target.muscle.name,
      prescribedWeeklyTarget: finiteNumber(target.targetSets),
      minimum: finiteNumber(target.minimumSets),
      maximum: finiteNumber(target.maximumSets),
      priorityLevel: target.priorityLevel,
      actualAverageWeeklyEffectiveSets: loggedSessions ? round((totals.get(target.muscleId) ?? 0) / weeks, 1) : null,
    })),
    startMetrics: metricSnapshot(startMetric),
    endMetrics: metricSnapshot(endMetric),
    circumferenceCaution:
      "Circumference changes are indirect/noisy and must be interpreted with bodyweight, waist, training response, and measurement availability.",
  };
}
