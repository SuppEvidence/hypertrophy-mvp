import "server-only";
import { Prisma } from "@prisma/client";
import { canRestoreVolumeTrial, volumeTrialRestoreSchema } from "@/lib/coaching/trial-outcomes";

export class VolumeTrialRestoreUnavailable extends Error {}

export async function restoreVolumeTrial(tx: Prisma.TransactionClient, input: {
  userId: string; blockId: string | null; muscleId: string | undefined; acceptedAt: Date | null; snapshot: unknown; now: Date;
}) {
  const { userId, blockId, muscleId, acceptedAt, now } = input;
  const snapshot = volumeTrialRestoreSchema.safeParse(input.snapshot);
  const unavailable = () => { throw new VolumeTrialRestoreUnavailable("The block changed or a restorable baseline wasn’t saved."); };
  if (!snapshot.success || !blockId || !muscleId || !acceptedAt) return unavailable();
  const saved = snapshot.data;
  const block = await tx.programMesocycle.findFirst({ where: { id: blockId, userId, isArchived: false, actualEndDate: null,
    program: { isActive: true, isArchived: false }, startDate: { lte: now } },
    select: { updatedAt: true, startDate: true, lengthWeeks: true, t3EvaluationStatus: true, structureOverrides: true, programId: true,
      movementVolumeTargets: { select: { movementGroupId: true, targetSets: true } } } });
  if (!block || block.t3EvaluationStatus === "RUNNING" || +block.startDate + block.lengthWeeks * 7 * 86400000 <= +now) return unavailable();
  const newer = await tx.coachingIntervention.count({ where: { userId, mesocycleId: blockId, stage: "T3_VOLUME", status: "ACCEPTED", decidedAt: { gt: acceptedAt } } });
  const targets = new Map(block.movementVolumeTargets.map(row => [row.movementGroupId, Number(row.targetSets)]));
  if (!canRestoreVolumeTrial(saved, { newer, structure: block.structureOverrides, movementTargets: targets })) return unavailable();
  const claimed = await tx.programMesocycle.updateMany({ where: { id: blockId, userId, updatedAt: block.updatedAt },
    data: { updatedAt: now, structureOverrides: saved.beforeStructure == null ? Prisma.DbNull : saved.beforeStructure as Prisma.InputJsonValue,
      t3Assessment: Prisma.DbNull, t3LastEvaluatedAt: null, t3EvaluationStatus: "PENDING", t3EvaluationError: null } });
  if (!claimed.count) return unavailable();
  const target = await tx.mesocycleMusclePriority.updateMany({ where: { mesocycleId: blockId, muscleId, priority: saved.priority,
    coachTargetWeeklySets: saved.afterTarget, lastAdjustedAt: acceptedAt },
    data: { coachTargetWeeklySets: saved.beforeTarget, lastAdjustedAt: now, coachingStatus: "USER_APPROVED_CHANGE",
      confidence: null, evidence: Prisma.DbNull, lastEvaluatedAt: null, rationale: "Previous dose restored after trial review." } });
  if (!target.count) return unavailable();
  for (const row of saved.movements) {
    const where = { mesocycleId: blockId, movementGroupId: row.id, targetSets: row.after };
    const written = row.before === null ? await tx.mesocycleMovementVolumeTarget.deleteMany({ where }) :
      await tx.mesocycleMovementVolumeTarget.updateMany({ where, data: { targetSets: row.before } });
    if (!written.count) return unavailable();
  }
  await tx.aiProgrammingDecision.updateMany({ where: { userId, mesocycleId: blockId, status: "PENDING" }, data: { status: "SUPERSEDED" } });
  // Invalidate only unapproved proposals; the athlete retains ownership of approved weeks.
  await tx.weeklyCoachPlan.updateMany({ where: { userId, programId: block.programId, mesocycleId: blockId, status: "PROPOSED" },
    data: { status: "SUPERSEDED" } });
}

export function previewVolumeTrialRestore(value: unknown) {
  const parsed = volumeTrialRestoreSchema.safeParse(value);
  return parsed.success ? { from: parsed.data.afterTarget, to: parsed.data.beforeTarget } : null;
}
