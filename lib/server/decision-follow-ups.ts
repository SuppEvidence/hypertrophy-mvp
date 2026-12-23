import { nutritionPortionRestoreSchema } from "@/lib/nutrition/schema";
import { trialAdherence, trialReview } from "@/lib/nutrition/trial-review";
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { previewVolumeTrialRestore } from "./volume-trial-restore";
import { trialReviewSnapshotSchema } from "@/lib/coaching/trial-outcomes";
import { followUpSchema } from "@/lib/coaching/decision-follow-up";

export function followUpObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export async function listDecisionFollowUps(userId: string, openOnly = false) {
  const match = { path: ["followUp", "dueOn"], not: Prisma.AnyNull };
  const openMatch = { path: ["followUp", "outcome"], equals: Prisma.AnyNull };
  const filter = openOnly ? [match, openMatch] : [match];
  const [training, nutrition] = await Promise.all([
    prisma.coachingIntervention.findMany({
      where: { userId, stage: "T3_VOLUME", AND: filter.map(proposal => ({ proposal })) },
      select: { id: true, decidedAt: true, proposal: true, outcome: true, programId: true, mesocycleId: true,
        sourceDecision: { select: { targetMuscleId: true, targetMuscleName: true, decisionSummary: true } } },
      orderBy: { decidedAt: "desc" },
    }),
    prisma.nutritionEvent.findMany({
      where: { userId, kind: { in: ["ACCEPTED", "DISMISSED"] }, AND: filter.map(details => ({ details })) },
      select: { id: true, createdAt: true, details: true }, orderBy: { createdAt: "desc" },
    }),
  ]);
  return [
    ...training.flatMap(row => {
      const proposal = followUpObject(row.proposal);
      const result = followUpSchema.safeParse(proposal.followUp);
      if (!result.success || !row.decidedAt) return [];
      const slots = followUpObject(proposal.appliedPreview).slots;
      const changes = Array.isArray(slots) ? slots.map(followUpObject).filter(s => typeof s.exercise === "string" && s.before !== s.after) : [];
      const summary = changes.map(s => `${s.exercise}: ${s.before} → ${s.after} sets`).join("; ");
      return [{ id: row.id, source: "VOLUME" as const, title: row.sourceDecision?.targetMuscleName ?? "Volume change",
        summary: summary || row.sourceDecision?.decisionSummary || "Volume recommendation", followUp: result.data,
        from: row.decidedAt, proposal, muscleId: row.sourceDecision?.targetMuscleId, restore: previewVolumeTrialRestore(proposal.trialRestore),
        reviewed: trialReviewSnapshotSchema.safeParse(proposal.reviewedOutcome).data, programId: row.programId, mesocycleId: row.mesocycleId,
        exerciseIds: [...new Set(changes.flatMap(s => typeof s.exerciseId === "string" ? [s.exerciseId] : []))],
        href: "/ai-analysis/volume" }];
    }),
    ...nutrition.flatMap(row => {
      const details = followUpObject(row.details);
      const result = followUpSchema.safeParse(details.followUp);
      if (!result.success) return [];
      const phase = details.phaseApplied ? followUpObject(details.proposal).phase : null;
      return [{ id: row.id, source: "NUTRITION" as const, title: "Nutrition & phase",
        summary: [details.summary, typeof phase === "string" && `Phase: ${phase.toLowerCase()}`].filter(v => typeof v === "string").join(" · "),
        followUp: result.data, from: row.createdAt, dietRestore: nutritionPortionRestoreSchema.safeParse(details.portionRestore).data, reviewed: trialReviewSnapshotSchema.safeParse(details.reviewedOutcome).data, adherence: trialAdherence.safeParse(details.trialAdherence).data, review: trialReview.safeParse(details.trialReview).data, href: "/plan/nutrition" }];
    }),
  ].sort((a, b) => a.followUp.dueOn.localeCompare(b.followUp.dueOn));
}
