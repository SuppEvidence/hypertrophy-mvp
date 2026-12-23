import { compareExposureConditions } from "./comparable-exposure";
import { z } from "zod";

export const trialObservation = z.enum(["HELPED", "NO_CLEAR_CHANGE", "WORSE", "NOT_IMPLEMENTED", "TOO_EARLY"]);
export const trialObservationLabels = {
  HELPED: "Moved in the intended direction", NO_CLEAR_CHANGE: "No clear change", WORSE: "Moved in the wrong direction",
  NOT_IMPLEMENTED: "Change wasn’t carried out", TOO_EARLY: "Too early to tell",
} as const;

export const volumeTrialEvidenceSchema = z.object({
  planned: z.object({ before: z.number(), after: z.number() }).nullable(),
  before: z.object({ days: z.number(), weeklyDose: z.number().nullable(), exposures: z.number(), symptomExposures: z.number() }),
  after: z.object({ days: z.number(), weeklyDose: z.number().nullable(), exposures: z.number(), symptomExposures: z.number() }),
  comparisons: z.array(z.object({ exercise: z.string(), before: z.string(), after: z.string(), matched: z.number(), limited: z.number().optional(), higher: z.number(), lower: z.number(), mixed: z.number(), sharedRestRecorded: z.boolean() })),
  cautions: z.array(z.string()),
});

export type TrialAnchor = {
  exerciseId: string; exercise: string; position: number; templateId: string | null; context: string | null;
  weight: number; reps: number; rir: number; setTypeId: string; precedingSets: number | null;
  precedingPattern?: string | null; restSeconds: number | null; phase: string | null;
};

export function compareTrialAnchors(before: TrialAnchor[], after: TrialAnchor[]) {
  const used = new Set<number>();
  const pairs = after.flatMap(post => {
    const index = before.findIndex((pre, i) => !used.has(i) && compareExposureConditions(pre, post).quality !== "CONFOUNDED");
    if (index < 0) return [];
    used.add(index);
    return [{ pre: before[index], post }];
  });
  const result = new Map<string, z.infer<typeof volumeTrialEvidenceSchema>["comparisons"][number]>();
  const display = (row: TrialAnchor) => `${row.weight} × ${row.reps} @ ${row.rir} RIR`;
  for (const { pre, post } of pairs) {
    const prior = result.get(post.exerciseId);
    // A heavier set with fewer reps, or more reps with less load, is not a clear win.
    const higher = post.weight >= pre.weight && post.reps >= pre.reps && post.rir >= pre.rir &&
      (post.weight > pre.weight || post.reps > pre.reps);
    const lower = post.weight <= pre.weight && post.reps <= pre.reps && post.rir <= pre.rir &&
      (post.weight < pre.weight || post.reps < pre.reps);
    const mixed = !higher && !lower && (post.weight !== pre.weight || post.reps !== pre.reps || post.rir !== pre.rir);
    result.set(post.exerciseId, { exercise: post.exercise, before: display(pre), after: display(post),
      matched: (prior?.matched ?? 0) + 1, limited: (prior?.limited ?? 0) + Number(compareExposureConditions(pre, post).quality === "LIMITED"), higher: (prior?.higher ?? 0) + Number(higher),
      lower: (prior?.lower ?? 0) + Number(lower), mixed: (prior?.mixed ?? 0) + Number(mixed), sharedRestRecorded: (prior?.sharedRestRecorded ?? true) && pre.restSeconds !== null && post.restSeconds !== null });
  }
  return [...result.values()];
}

export const volumeTrialRestoreSchema = z.object({
  beforeTarget: z.number().nonnegative(), afterTarget: z.number().nonnegative(),
  priority: z.enum(["SPECIALIZE", "GROW", "MAINTAIN", "INDIRECT_ONLY"]),
  beforeStructure: z.json(), afterStructure: z.json(),
  movements: z.array(z.object({ id: z.string().uuid(), before: z.number().nullable(), after: z.number() })),
});

export const trialReviewSnapshotSchema = z.object({
  reviewedAt: z.iso.datetime(), observation: trialObservation.nullable(),
  volume: volumeTrialEvidenceSchema.nullable(), implementation: z.enum(["NO_CHANGE", "REVERT_APPLIED"]),
});

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a],[b]) => a.localeCompare(b))
    .map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`).join(",")}}`;
  return JSON.stringify(value);
};

/** Compare the approved after-state to the current block before touching any targets. */
export function canRestoreVolumeTrial(saved: z.infer<typeof volumeTrialRestoreSchema>, current: {
  newer: number; structure: unknown; movementTargets: ReadonlyMap<string, number>;
}) {
  return current.newer === 0 && canonical(current.structure) === canonical(saved.afterStructure) &&
    saved.movements.every(row => current.movementTargets.get(row.id) === row.after);
}
