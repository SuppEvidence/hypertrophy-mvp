/** Legacy or inconsistent ranges fall back to the accepted preferred dose. */
export function weeklyDoseBand(target: number, lower?: number, upper?: number) {
  return lower != null && upper != null && Number.isFinite(lower) && Number.isFinite(upper) &&
    lower >= 0 && lower <= target && target <= upper
    ? { lower, upper }
    : { lower: target, upper: target };
}

type TimedWorkout = {
  templateId: string | null;
  performedAt: Date;
  completedAt: Date | null;
  exercises: Array<{ sets: Array<{ completedAt: Date | null }> }>;
};

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

/** Send compact benchmarks, not the underlying logs, in the planning request. */
export function summarizeWorkoutTiming(rows: TimedWorkout[]) {
  const byTemplate = new Map<string, Array<{ minutes: number; sets: number; exercises: number; lastDone: boolean }>>();
  for (const row of rows) {
    if (!row.templateId || !row.completedAt) continue;
    const exercises = row.exercises.filter(item => item.sets.length > 0);
    const sets = exercises.flatMap(item => item.sets);
    const minutes = (row.completedAt.getTime() - row.performedAt.getTime()) / 60_000;
    if (!sets.length || !Number.isFinite(minutes) || minutes < 10 || minutes > 150) continue;
    const lastDone = Math.max(...sets.map(set => set.completedAt?.getTime() ?? 0)) === row.completedAt.getTime();
    const samples = byTemplate.get(row.templateId) ?? [];
    samples.push({ minutes, sets: sets.length, exercises: exercises.length, lastDone });
    byTemplate.set(row.templateId, samples);
  }
  return [...byTemplate.entries()].flatMap(([templateId, rows]) => {
    const precise = rows.filter(row => row.lastDone);
    const recent = (precise.length >= 3 ? precise : rows).slice(0, 12);
    if (recent.length < 3) return [];
    const typicalSets = median(recent.map(row => row.sets));
    const comparable = recent.filter(row => Math.abs(row.sets - typicalSets) <= Math.max(2, typicalSets * 0.25));
    if (comparable.length < 3) return [];
    const times = comparable.map(row => row.minutes).sort((a, b) => a - b);
    return [{
      templateId, samples: comparable.length, lastDoneSamples: comparable.filter(row => row.lastDone).length,
      typicalMinutes: median(times), upperTypicalMinutes: Math.round(times[Math.ceil(times.length * 0.75) - 1]),
      typicalPhysicalSets: median(comparable.map(row => row.sets)),
      typicalExercises: median(comparable.map(row => row.exercises)),
    }];
  });
}
