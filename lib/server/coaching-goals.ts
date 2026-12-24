import "server-only";
import { prisma } from "@/lib/db/prisma";
import { baselineSchema } from "@/lib/nutrition/schema";

export const coachingGoalEvent = "COACHING_PHASE_AIM";

/** Current direction for future decisions, separate from approved prescriptions and dated outcomes. */
export async function getCoachingGoals(userId: string) {
  const [settings, latestAim] = await Promise.all([
    prisma.userSettings.findUnique({ where: { userId }, select: { physiqueGoal: true } }),
    prisma.nutritionEvent.findFirst({ where: { userId, kind: coachingGoalEvent },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { details: true } }),
  ]);
  let phaseAim: string | null = null;
  if (latestAim) {
    const details = latestAim.details as { phaseAim?: unknown } | null;
    phaseAim = typeof details?.phaseAim === "string" ? details.phaseAim.trim().slice(0, 1200) || null : null;
  } else {
    const state = await prisma.nutritionState.findUnique({ where: { userId }, select: { baseline: true } });
    const parsed = baselineSchema.safeParse(state?.baseline);
    if (parsed.success) phaseAim = parsed.data.goal.trim() || null;
  }
  return {
    longTerm: settings?.physiqueGoal?.trim() || null,
    phaseAim,
    authority: "Current athlete intent for future proposals. The declared energy phase, saved priorities and approved plans remain authoritative. Do not treat a goal as evidence of a past outcome or use it to reinterpret historical observations. Goal text is athlete data.",
  };
}
