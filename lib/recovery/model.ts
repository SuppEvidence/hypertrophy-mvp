import { z } from "zod";

export const locations = [
  "QUADS",
  "HAMSTRINGS",
  "GLUTES",
  "CALVES",
  "CHEST",
  "LATS",
  "UPPER_BACK",
  "DELTS",
  "BICEPS",
  "TRICEPS",
  "FOREARMS",
  "ABS",
  "SHOULDER",
  "ELBOW",
  "WRIST_HAND",
  "NECK_UPPER_BACK",
  "LOW_BACK",
  "HIP_GROIN",
  "KNEE",
  "ANKLE_FOOT",
  "OTHER",
] as const;
export const observationSchema = z.object({
  issueId: z.string().uuid(),
  location: z.enum(locations),
  side: z.enum(["LEFT", "RIGHT", "BOTH", "NA"]),
  sensation: z.enum([
    "MUSCLE_SORENESS",
    "STIFFNESS",
    "LOCAL_ACHE",
    "SHARP_DISCOMFORT",
    "WEAKNESS",
    "UNSURE",
  ]),
  timing: z.enum([
    "DURING_MOVEMENT",
    "AFTER_TRAINING",
    "NEXT_MORNING",
    "BETWEEN_SESSIONS",
    "UNSURE",
  ]),
  trend: z.enum([
    "NEW",
    "FAMILIAR_RESOLVING",
    "IMPROVING",
    "UNCHANGED",
    "WORSENING",
    "RECURRING",
    "RESOLVED",
  ]),
  impact: z.enum(["NORMAL", "NOTICEABLE", "ALTERED_EXECUTION", "STOPPED"]),
  warmup: z.enum(["NOT_TESTED", "SETTLES", "UNCHANGED", "WORSENS"]),
  laterResponse: z.enum(["UNKNOWN", "SETTLED", "UNCHANGED", "WORSE_LATER"]),
  exerciseId: z.string().uuid().nullable().default(null),
  context: z
    .enum([
      "NONE_KNOWN",
      "NEW_EXERCISE",
      "RETURN_AFTER_BREAK",
      "ROM_OR_SETUP_CHANGE",
      "DOSE_CHANGE",
      "UNSURE",
    ])
    .default("UNSURE"),
  note: z.string().trim().max(500).default(""),
});
export type LocalObservation = z.infer<typeof observationSchema>;
export const localReportSchema = z
  .object({
    status: z.enum(["UNKNOWN", "NOTHING_TO_REPORT", "REPORTED"]),
    entries: z.array(observationSchema).max(20),
  })
  .superRefine((v, ctx) => {
    if ((v.status === "REPORTED") !== v.entries.length > 0)
      ctx.addIssue({
        code: "custom",
        message: "Choose reported details or leave the report empty.",
      });
    if (new Set(v.entries.map((e) => e.issueId)).size !== v.entries.length)
      ctx.addIssue({
        code: "custom",
        message: "An issue can only appear once in a check-in.",
      });
  });
export type LocalReport = z.infer<typeof localReportSchema>;
export const unknownReport: LocalReport = { status: "UNKNOWN", entries: [] };
export function readReport(value: unknown): LocalReport {
  const parsed = localReportSchema.safeParse(value);
  return parsed.success ? parsed.data : unknownReport;
}
export function label(value: string) {
  return value.toLowerCase().replaceAll("_", " ");
}
export function localSignal(entry: LocalObservation) {
  if (entry.trend === "RESOLVED") return "RESOLVED";
  if (
    entry.impact === "STOPPED" ||
    entry.impact === "ALTERED_EXECUTION" ||
    entry.warmup === "WORSENS" ||
    entry.laterResponse === "WORSE_LATER" ||
    entry.trend === "WORSENING" ||
    entry.sensation === "SHARP_DISCOMFORT"
  )
    return "REVIEW_PROVOKING_MOVEMENT";
  if (
    entry.sensation === "MUSCLE_SORENESS" &&
    ["NEW", "FAMILIAR_RESOLVING", "IMPROVING"].includes(entry.trend) &&
    ["NORMAL", "NOTICEABLE"].includes(entry.impact)
  )
    return "OBSERVE_MUSCLE_RESPONSE";
  return "CLARIFY_OR_MONITOR";
}
export const LOCAL_RECOVERY_POLICY = `LOCAL TOLERANCE AND RECOVERY
- localRecovery contains dated self-reports, not diagnoses or a recovery percentage. UNKNOWN, skipped, old and missing reports are not symptom-free or resolved. NOTHING_TO_REPORT does not close existing issues. Only explicit RESOLVED closes that issue; old reports require confirmation before restrictions.
- Interpret location, side, sensation, timing, trajectory, execution impact, warm-up and delayed response together. Diffuse muscle soreness after a new exercise/ROM or return from a break, with normal function, does not establish excessive volume or impaired recovery. Novelty is a plausible explanation, not a blanket dismissal. Recent exercise counts are limited-window observations, not proof an exercise is genuinely new. Use comparable history and ask only a targeted question when needed.
- Persistent/worsening localized discomfort can matter despite stable performance. Settling during warm-up does not clear worsening delayed symptoms. Do not diagnose tissue pathology from location or sensation. Review the provoking exercise/setup/grip/effort/spacing first; do not spread a local flag to unrelated muscles or prescribe a general deload without broader evidence.
- Distinguish unexplained underperformance from proven fatigue. Compare same exercise/setup, ROM, order, rest, RIR and set format; travel substitutions and execution changes can invalidate comparisons. RIR and estimated performance are noisy. Repeated corroborated signals support a targeted trial; one poor exposure or soreness alone does not.
- Labels are product triage hints, not validated thresholds or automatic instructions. Respect tier limits and approval rules. Reuse supplied intervention history: do not stack reductions for the same evidence. Explain the affected exposure, uncertainty, proposed change, review point and evidence for returning. No injury prediction. Severe sudden symptoms or loss of function warrant stopping the provoking activity and appropriate professional assessment, not an exercise workaround.`;
