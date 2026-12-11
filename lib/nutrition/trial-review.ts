import { z } from "zod";
import { helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";

export const barriers = ["Travel", "Schedule", "Appetite", "Digestion", "Other"] as const;
export const trialAdherence = z.object({
  startedOn: z.iso.date().nullable(),
  status: z.enum(["MOSTLY", "PARTLY", "NOT_YET", "UNKNOWN"]),
  followed: z.number().int().min(0).max(365).nullable(),
  opportunities: z.number().int().min(1).max(365).nullable(),
  unit: z.enum(["days", "workouts"]),
  barrier: z.enum(barriers).nullable(),
  note: z.string().trim().max(500),
}).refine(v => (v.followed === null && v.opportunities === null) ||
  (v.followed !== null && v.opportunities !== null && v.followed <= v.opportunities), "Enter both counts, with followed no greater than opportunities.")
  .refine(v => v.status !== "NOT_YET" || (!v.startedOn && !v.followed), "A trial that has not started cannot have a start date or completed opportunities.");

export const trialReview = z.object({
  verdict: z.enum(["KEEP", "ADJUST", "EXTEND", "TOO_EARLY"]),
  assessment: z.string().max(900),
  nextStep: z.string().max(600),
  reviewAfterDays: z.number().int().min(1).max(90),
});
export type TrialAdherence = z.infer<typeof trialAdherence>;

export function summarizeTrialMetrics(rows: { loggedAt: Date; bodyweight: unknown; waist: unknown }[], from: string, to: string) {
  return Object.fromEntries((["bodyweight", "waist"] as const).map(key => {
    const days = new Map<string, number>();
    for (const row of rows) {
      const day = helsinkiDate(row.loggedAt);
      if (day >= from && day <= to && row[key] != null && !days.has(day)) days.set(day, Number(row[key]));
    }
    const values = [...days.values()];
    return [key, { days: values.length, mean: values.length >= 2 ? Math.round(values.reduce((a,b) => a+b, 0) / values.length * 10) / 10 : null }];
  }));
}
