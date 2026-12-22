export const CIRCUMFERENCE_FIELDS = ["chest", "shoulders", "arms", "thighs", "glutes", "calves"] as const;
export type CircumferenceField = typeof CIRCUMFERENCE_FIELDS[number];
export const CIRCUMFERENCE_CHECKINS = ["MESOCYCLE_START", "MESOCYCLE_END", "MESOCYCLE_CHECKIN", "OPTIONAL_CHECKIN"] as const;
export type CircumferenceReadings = { checkinData?: unknown } & Partial<Record<CircumferenceField, unknown>>;
type Review = "EXCLUDED" | "VERIFIED";
type Point = { id: string; date: string; mm: number; review: Review | null; flag: "SPIKE" | "PROVISIONAL" | null };

const dayMs = 86_400_000;
const day = (date: Date) => date.toISOString().slice(0, 10);
const object = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export function circumferenceMm(value: unknown): number | null {
  const number = value == null || typeof value === "boolean" ? NaN : Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function circumferenceReview(row: CircumferenceReadings, field: CircumferenceField): Review | null {
  const item = object(object(object(row.checkinData).circumferenceReview)[field]);
  return (item.status === "EXCLUDED" || item.status === "VERIFIED") && item.mm === circumferenceMm(row[field]) ? item.status : null;
}

/** Strip only explicitly excluded values from coaching evidence; leave the saved log intact. */
export function maskExcludedCircumferences<T extends CircumferenceReadings>(row: T) {
  const result = { ...row };
  for (const field of CIRCUMFERENCE_FIELDS) {
    if (circumferenceReview(row, field) === "EXCLUDED") Object.assign(result, { [field]: null });
  }
  return result;
}

export function circumferenceSeries(rows: (CircumferenceReadings & { id: string; loggedAt: Date })[], field: CircumferenceField): Point[] {
  const points = rows.flatMap(row => {
    const mm = circumferenceMm(row[field]);
    return mm === null ? [] : [{ id: row.id, date: day(row.loggedAt), mm, review: circumferenceReview(row, field), flag: null } satisfies Point];
  }).sort((a, b) => a.date.localeCompare(b.date)) as Point[];
  const included = points.filter(p => p.review !== "EXCLUDED");
  const distinctNeighbor = (p: Point, from: number, step: number) => {
    for (let i = from; i >= 0 && i < included.length; i += step) if (included[i].date !== p.date) return included[i];
  };
  for (const [index, p] of included.entries()) {
    if (p.review === "VERIFIED") continue;
    const prev = distinctNeighbor(p, index - 1, -1), next = distinctNeighbor(p, index + 1, 1);
    const near = (a: Point, b: Point) => Math.abs(Date.parse(a.date) - Date.parse(b.date)) <= 56 * dayMs;
    if (prev && next && near(prev, p) && near(next, p)) {
      const threshold = Math.max(10, Math.min(prev.mm, next.mm) * 0.02);
      if (Math.abs(prev.mm - next.mm) <= threshold / 2 && (p.mm - prev.mm) * (p.mm - next.mm) > 0 &&
          Math.min(Math.abs(p.mm - prev.mm), Math.abs(p.mm - next.mm)) >= threshold) p.flag = "SPIKE";
    } else if (prev && !next && near(prev, p)) {
      const prior = distinctNeighbor(prev, included.indexOf(prev) - 1, -1);
      const threshold = Math.max(10, prev.mm * 0.02);
      if (prior && near(prior, prev) && Math.abs(prev.mm - prior.mm) <= threshold / 2 &&
          Math.abs(p.mm - prev.mm) >= threshold) p.flag = "PROVISIONAL";
    }
  }
  return points;
}

export function summarizeCircumferenceSeries(points: Point[]) {
  const daily = new Map(points.filter(p => p.review !== "EXCLUDED").map(p => [p.date, p]));
  const usable = [...daily.values()];
  const first = usable[0], latest = usable.at(-1);
  const delta = usable.length >= 2 ? Number((latest!.mm - first.mm).toFixed(2)) : null;
  let direction: "UP" | "DOWN" | "UNCLEAR" | "TOO_FEW" | "REVIEW" = usable.length < 3 ? "TOO_FEW" : "UNCLEAR";
  if (usable.some(p => p.flag)) direction = "REVIEW";
  else if (usable.length >= 3 && delta !== null) {
    // A direction requires multiple agreeing intervals and a change larger than a small tape fluctuation.
    const steps = usable.slice(1).map((p, i) => p.mm - usable[i].mm).filter(step => Math.abs(step) >= 1);
    if (Math.abs(delta) >= Math.max(5, first.mm * 0.01) && steps.filter(step => Math.sign(step) === Math.sign(delta)).length >= 2 &&
        steps.filter(step => Math.sign(step) === Math.sign(delta)).length > steps.length * 2 / 3) direction = delta > 0 ? "UP" : "DOWN";
  }
  return { count: usable.length, first, latest, delta, direction };
}
