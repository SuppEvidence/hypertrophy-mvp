import { z } from "zod";
import { shiftDay } from "@/lib/recovery/dates";
import { barriers } from "./trial-review";

export const dailyAdherenceLabels = {
  AS_PLANNED: "As planned",
  MOSTLY_AS_PLANNED: "Mostly as planned",
  OFF_PLAN: "Substantially different",
} as const;

export const dailyAdherenceSchema = z.object({
  status: z.enum(["AS_PLANNED", "MOSTLY_AS_PLANNED", "OFF_PLAN"]),
  reason: z.enum(barriers).nullable(),
}).transform((value) => value.status === "AS_PLANNED" ? { ...value, reason: null } : value);

export type DailyAdherenceDay = z.infer<typeof dailyAdherenceSchema> & { date: string };
export const dailyAdherenceKind = "DAILY_ADHERENCE";

export function summarizeDailyAdherence(rows: DailyAdherenceDay[], from: string, through: string) {
  const logged = new Map(rows.map((row) => [row.date, row]));
  const counts = { asPlanned: 0, mostlyAsPlanned: 0, substantiallyDifferent: 0, unknown: 0 };
  const reasons: Partial<Record<(typeof barriers)[number], number>> = {};
  for (let date = from; date <= through; date = shiftDay(date, 1)) {
    const row = logged.get(date);
    if (!row) {
      counts.unknown++;
      continue;
    }
    if (row.status === "AS_PLANNED") counts.asPlanned++;
    else if (row.status === "MOSTLY_AS_PLANNED") counts.mostlyAsPlanned++;
    else counts.substantiallyDifferent++;
    if (row.reason) reasons[row.reason] = (reasons[row.reason] ?? 0) + 1;
  }
  return { from, through, ...counts, reasons };
}
