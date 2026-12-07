import { z } from "zod";

export const decisionReasons = ["Fits my goal", "Worth testing", "Time or equipment", "Tolerance or recovery", "Prefer current approach", "Too soon to tell", "Other"] as const;
export const evidenceChoices = ["Performance", "Local symptoms", "Completed training", "Bodyweight and waist", "Physique photos", "Adherence and appetite"] as const;
export const followUpInput = z.object({
  reason: z.enum(decisionReasons).optional(),
  note: z.string().trim().max(500).optional(),
  expected: z.string().trim().max(700).optional(),
  evidence: z.array(z.enum(evidenceChoices)).max(evidenceChoices.length).optional(),
  days: z.coerce.number().int().min(1).max(90).optional(),
});
export const followUpSchema = followUpInput.extend({
  expected: z.string(),
  evidence: z.array(z.enum(evidenceChoices)),
  dueOn: z.iso.date(),
  mode: z.enum(["TRIAL", "DEFERRED"]),
  outcome: z.enum(["KEEP", "ADJUST", "REVERT"]).optional(),
  outcomeNote: z.string().max(700).optional(),
});
export type FollowUp = z.infer<typeof followUpSchema>;
export const dateAfter = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
export function createFollowUp(input: z.infer<typeof followUpInput>, today: string, defaults: {
  days: number; expected: string; evidence: FollowUp["evidence"]; mode?: FollowUp["mode"];
}): FollowUp {
  return { ...input, expected: (input.expected || defaults.expected).slice(0, 700), evidence: input.evidence?.length ? [...new Set(input.evidence)] : defaults.evidence,
    dueOn: dateAfter(today, input.days ?? defaults.days), mode: defaults.mode ?? "TRIAL" };
}
export function followUpFromForm(data: FormData) {
  return followUpInput.parse({
    reason: data.get("reason") || undefined, note: data.get("note") || undefined,
    expected: data.get("expected") || undefined, days: data.get("days") || undefined,
    evidence: data.getAll("evidence"),
  });
}

export function volumeFollowUpExpectation(benefit?: string) {
  return [benefit?.trim(), "Review after four comparable exposures. Reconsider if performance drops repeatedly at similar load and RIR or local symptoms recur."].filter(Boolean).join(" ");
}
