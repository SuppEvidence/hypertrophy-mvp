export type HistoricalLoadSet = {
  weight: number;
  reps: number;
  rir: number | null;
  typeId: string;
  typeName: string;
  isIntensifier: boolean;
};

export function comparableLoad(sets: HistoricalLoadSet[], target: {
  typeId: string; isIntensifier: boolean; minReps: number | null;
  maxReps: number | null; rir: number | null; increment: number;
}) {
  const valid = sets.filter(s => Number.isFinite(s.weight) && s.weight > 0 && s.reps > 0 && s.typeId === target.typeId);
  const targetReps = target.minReps && target.maxReps
    ? Math.round((target.minReps + target.maxReps) / 2)
    : target.minReps ?? target.maxReps;
  const matching = valid.find(s =>
    (target.minReps === null || s.reps >= target.minReps) &&
    (target.maxReps === null || s.reps <= target.maxReps) &&
    (target.rir === null || (s.rir !== null && Math.abs(s.rir - target.rir) <= 1))
  );
  const source = matching ?? (!target.isIntensifier && targetReps !== null ? valid.find(s =>
    !s.isIntensifier && Math.abs(s.reps - targetReps) <= 5 && s.reps <= 20 && targetReps <= 20 &&
    (target.rir === null || (s.rir !== null && Math.abs(s.rir - target.rir) <= 3))
  ) : undefined);
  const estimated = !!source && !matching;
  let suggestedWeight = source?.weight ?? null;
  if (source && estimated && targetReps !== null) {
    // Limit extrapolation and preserve the machine's observed loading grid.
    const reference = source.reps + (source.rir ?? 0);
    const desired = targetReps + (target.rir ?? source.rir ?? 0);
    const estimate = source.weight * (30 + reference) / (30 + desired);
    const step = Number.isFinite(target.increment) && target.increment > 0 ? target.increment : 0.5;
    const steps = Math.round((estimate - source.weight) / step);
    const maxSteps = Math.floor(source.weight * 0.1 / step);
    suggestedWeight = Number((source.weight + Math.min(maxSteps, Math.max(-maxSteps, steps)) * step).toFixed(2));
  }
  return { suggestedWeight, targetReps, source: source ?? null, estimated };
}

export type ComparableLoad = ReturnType<typeof comparableLoad>;
