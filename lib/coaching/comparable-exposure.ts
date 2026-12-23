export type ExposureConditions = {
  exerciseId: string; phase: string | null; context: string | null; position: number | null;
  templateId: string | null; setTypeId: string; rir: number; precedingSets: number | null;
  precedingPattern?: string | null; restSeconds: number | null;
};

export function compareExposureConditions(before: ExposureConditions, after: ExposureConditions) {
  const changed: string[] = [], missing: string[] = [];
  if (before.exerciseId !== after.exerciseId) changed.push("EXERCISE");
  if (before.setTypeId !== after.setTypeId) changed.push("SET_FORMAT");
  if (Math.abs(before.rir - after.rir) > 1) changed.push("EFFORT");
  const check = (label: string, a: unknown, b: unknown, differs: boolean) => {
    if (a == null || b == null) missing.push(label);
    else if (differs) changed.push(label);
  };
  check("PHASE", before.phase, after.phase, before.phase !== after.phase);
  check("SETUP", before.context, after.context, before.context !== after.context);
  check("ORDER", before.position, after.position, before.position !== after.position);
  if (before.templateId !== after.templateId) changed.push("SESSION_TEMPLATE");
  check("PRECEDING_WORK", before.precedingSets, after.precedingSets, Math.abs((before.precedingSets ?? 0) - (after.precedingSets ?? 0)) > 1);
  check("PRECEDING_EXERCISES", before.precedingPattern, after.precedingPattern, before.precedingPattern !== after.precedingPattern);
  // No preceding sets in either session means there is no rest interval to match.
  if (before.precedingSets !== 0 || after.precedingSets !== 0) {
    check("REST", before.restSeconds, after.restSeconds, Math.abs((before.restSeconds ?? 0) - (after.restSeconds ?? 0)) > 45);
  }
  return { quality: changed.length ? "CONFOUNDED" as const : missing.length ? "LIMITED" as const : "MATCHED" as const, changed, missing };
}

type TimedSet = { startedAt?: Date | null; endedAt?: Date | null; intensifierDetails?: unknown };
type SessionItem = { id: string; exerciseId: string; sortOrder: number; sets: TimedSet[] };
export const exposureSessionItems = { orderBy: { sortOrder: "asc" as const }, select: { id: true, exerciseId: true, sortOrder: true,
  sets: { where: { isCompleted: true }, select: { startedAt: true, endedAt: true, intensifierDetails: true } } } };

export function recordedExposureContext(items: SessionItem[] | undefined, rowId: string | undefined, anchor: TimedSet) {
  const row = items?.find(item => item.id === rowId);
  if (!items || !row) return { position: null, precedingSets: null, precedingPattern: null, restSeconds: null };
  const sets = items.flatMap(item => item.sets.map(set => ({ ...set, item })));
  const start = anchor.startedAt?.getTime();
  const filmed = (set: TimedSet) => Boolean(set.intensifierDetails && typeof set.intensifierDetails === "object" &&
    "filmed" in set.intensifierDetails && set.intensifierDetails.filmed === true);
  const timed = start !== undefined && sets.every(set => set.startedAt && set.endedAt && +set.endedAt >= +set.startedAt);
  const earlier = timed ? sets.filter(set => +set.endedAt! <= start && +set.startedAt! < start)
    .sort((a, b) => +a.endedAt! - +b.endedAt!)
    : sets.filter(set => set.item.sortOrder < row.sortOrder);
  const earlierItems = [...new Set(earlier.map(set => set.item.id))];
  const pattern = [...new Set(earlier.map(set => set.item))].map(item => item.exerciseId).join("|");
  const gap = timed && earlier.length && !filmed(anchor) && !filmed(earlier.at(-1)!) ? (start - +earlier.at(-1)!.endedAt!) / 1000 : null;
  return { position: timed ? earlierItems.filter(id => id !== rowId).length : items.findIndex(item => item.id === rowId),
    precedingSets: earlier.length, precedingPattern: pattern, restSeconds: gap !== null && gap >= 0 && gap <= 1800 ? gap : null };
}

export function loggedSetup(snapshot: unknown) {
  if (!snapshot || typeof snapshot !== "object") return null;
  const evidence = snapshot as { basis?: unknown; executionSetup?: unknown };
  if (typeof evidence.basis !== "string") return null;
  try {
    const basis = JSON.parse(evidence.basis) as { setup?: unknown; executionSetup?: unknown; movement?: unknown } | null;
    return basis ? JSON.stringify([basis.setup ?? null, evidence.executionSetup ?? basis.executionSetup ?? null, basis.movement ?? null]) : null;
  } catch {
    return null;
  }
}
