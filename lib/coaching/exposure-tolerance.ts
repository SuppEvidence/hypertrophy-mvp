import { compareExposureConditions, loggedSetup, recordedExposureContext } from "./comparable-exposure";
import { helsinkiDate } from "./weekly-coach-calendar";
import { estimateRirAdjustedE1rm } from "../calculations/training-analytics";
import { secondaryContributionFor } from "./secondary-contribution";
import { isEdtSetType } from "./set-type-classification";

export type ToleranceExposure = {
  id?: string; exerciseId: string; painFlag: boolean; exerciseChoiceIntent?: string | null; muscleSnapshot?: unknown;
  exercise: { name: string; movementGroupId: string;
    primaryMuscles: { muscleId: string }[]; secondaryMuscles: { muscleId: string; contributionEstimate?: unknown }[] };
  session: { performedAt: Date; templateId?: string | null; exercises?: Parameters<typeof recordedExposureContext>[0] };
  sets: { startedAt?: Date | null; endedAt?: Date | null; setTypeId?: string; weight: unknown; reps: number | null; rir: unknown; painFlag: boolean; intensifierDetails: unknown;
    setType: { name: string; slug: string; isIntensifier: boolean; multiplier: unknown } }[];
};
const number = (v: unknown) => v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const details = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
function compare(previous: ToleranceExposure, next: ToleranceExposure, priorPhase: string | null, nextPhase: string | null) {
  const unavailable = (reason: string) => ({ change: null, basis: "UNKNOWN", quality: "CONFOUNDED" as const, changed: [reason], missing: [] as string[] });
  if ([previous, next].some(row => row.painFlag || row.sets.some(set => set.painFlag))) return unavailable("SYMPTOMS");
  if ([previous, next].some(row => ["TEMPORARY", "ONE_OFF_EQUIVALENT"].includes(row.exerciseChoiceIntent ?? ""))) return unavailable("TEMPORARY_OR_ONE_OFF");
  const a = previous.sets[0], b = next.sets[0];
  const valid = (set: typeof a | undefined) => set && !details(set.intensifierDetails).executionCompromised &&
    number(set.weight) !== null && number(set.rir) !== null && set.reps != null && set.reps > 0;
  if (!valid(a) || !valid(b)) return unavailable("WORKING_SET_MISSING_OR_COMPROMISED");
  const conditions = (row: ToleranceExposure, set: typeof a, phase: string | null) => ({
    ...recordedExposureContext(row.session.exercises, row.id, set), exerciseId: row.exerciseId, phase,
    context: loggedSetup(row.muscleSnapshot), templateId: row.session.templateId ?? null,
    setTypeId: set.setTypeId ?? set.setType.slug, rir: number(set.rir)!,
  });
  const result = compareExposureConditions(conditions(previous, a, priorPhase), conditions(next, b, nextPhase));
  if (result.quality === "CONFOUNDED") return { ...result, change: null, basis: "UNKNOWN" };
  const intensified = (set: typeof a) => set.setType.isIntensifier || isEdtSetType(set.setType);
  if (intensified(a) !== intensified(b)) return unavailable("SET_FORMAT");
  if (!intensified(a)) {
    if (a.reps! > 30 || b.reps! > 30) return unavailable("REP_RANGE");
    const left = estimateRirAdjustedE1rm(a.weight, a.reps, a.rir), right = estimateRirAdjustedE1rm(b.weight, b.reps, b.rir);
    if (!left || !right) return unavailable("NO_COMPARABLE_LOAD");
    return { ...result, change: Math.round((right / left - 1) * 1000) / 10, basis: "STRAIGHT_SET_RIR_ADJUSTED" };
  }
  const protocol = (set: typeof a) => {
    const d = details(set.intensifierDetails);
    return {
      cluster: number(d.clusterCount), clusterRest: number(d.clusterRestSeconds),
      drop: Array.isArray(d.dropSets) && d.dropSets.length ? d.dropSets.map(row => number(details(row).weight)) : null,
    };
  };
  const x = protocol(a), y = protocol(b);
  if (number(a.weight)! <= 0 || number(a.weight) !== number(b.weight) ||
      (x.cluster === null && (!x.drop || x.drop.some(weight => weight === null))) || JSON.stringify(x) !== JSON.stringify(y))
    return unavailable("INTENSIFIER_PROTOCOL");
  const uncertain = x.cluster !== null && x.clusterRest === null;
  return { ...result, ...(uncertain ? { quality: "LIMITED" as const, missing: [...result.missing, "CLUSTER_REST"] } : {}),
    change: Math.round((b.reps! / a.reps! - 1) * 1000) / 10, basis: "MATCHED_INTENSIFIER_PROTOCOL_REPS" };
}

export type ExposurePhase = { phase: string; startDate: string; endDateExclusive: string | null };

export function summarizeExposureTolerance(history: ToleranceExposure[], timeline: ExposurePhase[] = []) {
  const phaseKeys = new Map<number, string>();
  const dateKey = (date: Date) => {
    const key = phaseKeys.get(+date) ?? helsinkiDate(date);
    phaseKeys.set(+date, key);
    return key;
  };
  const phaseAt = (date: Date) => {
    const key = dateKey(date);
    return timeline.find(row => row.startDate <= key && (!row.endDateExclusive || row.endDateExclusive > key)) ?? null;
  };
  const exercises = new Map<string, ToleranceExposure[]>();
  const weeks = new Map<string, Record<string, number>>();
  for (const row of history) {
    const list = exercises.get(row.exerciseId) ?? []; list.push(row); exercises.set(row.exerciseId, list);
    const monday = new Date(dateKey(row.session.performedAt));
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    const key = monday.toISOString().slice(0, 10), dose = weeks.get(key) ?? {};
    const effective = row.sets.reduce((sum, s) => sum + Math.max(0, number(s.setType.multiplier) ?? 0), 0);
    for (const { muscleId } of row.exercise.primaryMuscles) dose[muscleId] = (dose[muscleId] ?? 0) + effective;
    for (const link of row.exercise.secondaryMuscles) dose[link.muscleId] = (dose[link.muscleId] ?? 0) + effective * secondaryContributionFor(link);
    weeks.set(key, dose);
  }
  const responses = [...exercises.values()].flatMap((rows) => {
    const sorted = [...rows].sort((a, b) => +a.session.performedAt - +b.session.performedAt);
    const latest = sorted.at(-1)!;
    const pairs = sorted.slice(1).flatMap((next, i) => {
      const previous = sorted[i], hours = (+next.session.performedAt - +previous.session.performedAt) / 3600000;
      if (hours <= 0 || hours > 14 * 24) return [];
      const priorPhase = phaseAt(previous.session.performedAt), nextPhase = phaseAt(next.session.performedAt);
      const comparison = compare(previous, next, priorPhase?.startDate ?? null, nextPhase?.startDate ?? null);
      const priorTypes = [...new Set(previous.sets.filter((s) => s.setType.isIntensifier || isEdtSetType(s.setType)).map((s) => s.setType.slug))];
      const effective = previous.sets.reduce((sum, s) => sum + Math.max(0, number(s.setType.multiplier) ?? 0), 0);
      const rirs = previous.sets.map((s) => number(s.rir)).filter((n): n is number => n !== null);
      return [{ priorDate: dateKey(previous.session.performedAt), nextDate: dateKey(next.session.performedAt),
        priorPhase: priorPhase?.phase ?? "UNKNOWN", nextPhase: nextPhase?.phase ?? "UNKNOWN",
        priorPhaseStart: priorPhase?.startDate ?? null, nextPhaseStart: nextPhase?.startDate ?? null,
        hoursBetween: Math.round(hours), priorSetTypes: priorTypes, priorEffectiveSets: Math.round(effective * 10) / 10,
        priorMeanRir: rirs.length ? Math.round(rirs.reduce((a, b) => a + b, 0) / rirs.length * 10) / 10 : null,
        nextPerformanceChangePct: comparison.change, comparisonBasis: comparison.basis, quality: comparison.quality, changedConditions: comparison.changed, missingConditions: comparison.missing,
        nextPain: next.painFlag || next.sets.some((s) => s.painFlag),
        nextCompromisedSets: next.sets.filter((s) => details(s.intensifierDetails).executionCompromised === true).length }];
    });
    if (!pairs.length) return [];
    const currentPhase = phaseAt(latest.session.performedAt);
    const summarize = (intensified: boolean) => {
      const selected = pairs.filter((p) => Boolean(p.priorSetTypes.length) === intensified &&
        p.priorPhaseStart === p.nextPhaseStart && p.nextPhaseStart === (currentPhase?.startDate ?? null));
      const comparable = selected.filter((p) => p.quality === "MATCHED" && p.nextPerformanceChangePct !== null);
      return { transitions: selected.length, comparable: comparable.length, limited: selected.filter(p => p.quality === "LIMITED" && p.nextPerformanceChangePct !== null).length,
        stableOrImproved: comparable.filter((p) => p.nextPerformanceChangePct! >= -2).length,
        lowerPerformance: comparable.filter((p) => p.nextPerformanceChangePct! < -2).length,
        nextPain: selected.filter((p) => p.nextPain).length };
    };
    return [{ exerciseId: latest.exerciseId, name: latest.exercise.name, movementPatternId: latest.exercise.movementGroupId,
      primaryMuscleIds: latest.exercise.primaryMuscles.map((m) => m.muscleId), summaryPhase: currentPhase?.phase ?? "UNKNOWN", summaryPhaseStart: currentPhase?.startDate ?? null, afterIntensified: summarize(true), afterRegular: summarize(false), recentTransitions: pairs.slice(-3) }];
  });
  return { weeklyCompletedMuscleDose: [...weeks].sort(([a], [b]) => a.localeCompare(b)).slice(-8).map(([weekStart, muscles]) => ({ weekStart, muscles })),
    exerciseResponses: responses,
    caution: "Use MATCHED transitions for performance trends. LIMITED transitions are context only; CONFOUNDED transitions are not evidence of improved or reduced performance. Pain observations still count. Observed next-exposure associations are not causation. Compare the same exercise at similar RIR/technique, phase and spacing, accounting for intervening muscle overlap, illness, exercise order and sleep. Summary counts use only same-period transitions from the latest exposure's phase period; crossing-phase pairs remain dated observations, not like-for-like recovery evidence. Unknown phases stay UNKNOWN. Flat performance in a cut may be successful preservation. Early phase responses need transition-lag interpretation. Stable performance after intensified doses supports tolerance; missing anchors are unknown, not poor recovery. The 2% comparison band is a noise heuristic, not a fatigue diagnosis. Weekly doses may be partial weeks or incomplete history. Circumference and phase-aware performance are supporting outcomes, not direct stimulus measures." };
}


/** On broad reviews send a bounded selection, prioritizing relevant and recent work. */
export function compactComparableExposures(history: ToleranceExposure[], timeline: ExposurePhase[], limit = 12) {
  const { exerciseResponses, caution } = summarizeExposureTolerance(history, timeline);
  return { caution, exercises: exerciseResponses.sort((a, b) =>
    b.recentTransitions.at(-1)!.nextDate.localeCompare(a.recentTransitions.at(-1)!.nextDate)).slice(0, limit) };
}
