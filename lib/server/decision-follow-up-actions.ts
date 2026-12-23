"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireUserId } from "@/lib/auth/user";
import { prisma } from "@/lib/db/prisma";
import { dateAfter, followUpSchema } from "@/lib/coaching/decision-follow-up";
import { helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";
import { baselineSchema, restoreNutritionPortion } from "@/lib/nutrition/schema";
import { buildVolumeTrialEvidence } from "./trial-outcomes";
import { trialObservation } from "@/lib/coaching/trial-outcomes";
import { restoreVolumeTrial, VolumeTrialRestoreUnavailable } from "./volume-trial-restore";
import { followUpObject } from "./decision-follow-ups";

export async function recordDecisionOutcome(data: FormData) {
  const userId = await requireUserId();
  const id = z.uuid().parse(data.get("id"));
  const source = z.enum(["VOLUME", "NUTRITION"]).parse(data.get("source"));
  const action = z.enum(["KEEP", "ADJUST", "REVERT", "EXTEND", "RESCHEDULE", "APPLY_REVERT", "RESTORE_DIET"]).parse(data.get("action"));
  const observation = trialObservation.nullable().parse(data.get("observation") || null);
  const outcomeNote = z.string().trim().max(700).parse(data.get("outcomeNote") ?? "");
  const days = action === "EXTEND" ? z.coerce.number().int().min(1).max(90).parse(data.get("days")) : 0;
  const today = helsinkiDate();
  const newDate = z.iso.date().safeParse(data.get("newDate"));
  if (action === "RESCHEDULE" && (!newDate.success || newDate.data < today || newDate.data > dateAfter(today, 365))) redirect("/plan/follow-ups?dateError=1");
  const error = () => redirect("/plan/follow-ups?changed=1");
  const row = source === "VOLUME"
    ? await prisma.coachingIntervention.findFirst({ where: { id, userId, stage: "T3_VOLUME" }, select: { proposal: true, decidedAt: true, programId: true, mesocycleId: true, sourceDecision: { select: { targetMuscleId: true } } } })
    : await prisma.nutritionEvent.findFirst({ where: { id, userId, kind: { in: ["ACCEPTED", "DISMISSED"] } }, select: { details: true } });
  if (!row) return error();
  const raw = "proposal" in row ? row.proposal : row.details;
  const payload = followUpObject(raw);
  const old = followUpSchema.safeParse(payload.followUp);
  if (!old.success || old.data.outcome || old.data.dueOn !== data.get("dueOn")) return error();
  const now = new Date();
  const applyRevert = action === "APPLY_REVERT";
  const restoreDiet = action === "RESTORE_DIET";
  const closing = action !== "EXTEND" && action !== "RESCHEDULE";
  const training = "proposal" in row ? row : null;
  if ((applyRevert && !training) || (restoreDiet && source !== "NUTRITION") || ((applyRevert || restoreDiet) && old.data.mode !== "TRIAL")) return error();
  const followUp = action === "EXTEND"
    ? { ...old.data, dueOn: dateAfter([old.data.dueOn, today].sort()[1], days), outcomeNote }
    : action === "RESCHEDULE" ? { ...old.data, dueOn: newDate.data! }
    : { ...old.data, outcome: applyRevert || restoreDiet ? "REVERT" : action, outcomeNote };
  const muscleId = training?.sourceDecision?.targetMuscleId;
  const slots = followUpObject(payload.appliedPreview).slots;
  const exerciseIds = Array.isArray(slots) ? [...new Set(slots.map(followUpObject).flatMap(slot =>
    typeof slot.exerciseId === "string" && slot.before !== slot.after ? [slot.exerciseId] : []))] : [];
  const volume = closing && old.data.mode === "TRIAL" && training?.decidedAt && muscleId
    ? await buildVolumeTrialEvidence(userId, { programId: training.programId, mesocycleId: training.mesocycleId, muscleId,
      exerciseIds, from: training.decidedAt, proposal: payload }, now) : null;
  const next = { ...payload, followUp,
    ...(closing && old.data.mode === "TRIAL" ? { reviewedOutcome: { reviewedAt: now.toISOString(), observation, volume,
      implementation: applyRevert || restoreDiet ? "REVERT_APPLIED" : "NO_CHANGE" } } : {}),
    ...(source === "NUTRITION" && old.data.mode === "TRIAL" ? { reviewDueOn: closing ? null : followUp.dueOn } : {}) } as Prisma.InputJsonValue;
  const revision = { equals: raw as Prisma.InputJsonValue };
  const saved = await (restoreDiet
    ? prisma.$transaction(async tx => {
      const state = await tx.nutritionState.findUnique({ where: { userId } });
      const base = baselineSchema.safeParse(state?.baseline);
      const restored = base.success ? restoreNutritionPortion(base.data, payload.portionRestore) : null;
      if (!state || !restored || state.requestToken) throw new VolumeTrialRestoreUnavailable();
      const changed = await tx.nutritionState.updateMany({ where: { userId, revision: state.revision, requestToken: null },
        data: { baseline: restored as Prisma.InputJsonValue, revision: { increment: 1 }, draft: Prisma.DbNull } });
      if (!changed.count) throw new VolumeTrialRestoreUnavailable();
      const result = await tx.nutritionEvent.updateMany({ where: { id, userId, kind: "ACCEPTED", details: revision }, data: { details: next } });
      if (!result.count) throw new VolumeTrialRestoreUnavailable();
      await tx.nutritionEvent.create({ data: { userId, kind: "BASELINE", baseline: restored as Prisma.InputJsonValue,
        details: { summary: "Previous meal portion restored after trial review." } } });
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch(error => {
      if (error instanceof VolumeTrialRestoreUnavailable || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034"))
        redirect("/plan/follow-ups?dietRestoreError=1");
      throw error;
    })
    : applyRevert && training
    ? prisma.$transaction(async tx => {
      await restoreVolumeTrial(tx, { userId, blockId: training.mesocycleId, muscleId, acceptedAt: training.decidedAt,
        snapshot: payload.trialRestore, now });
      const result = await tx.coachingIntervention.updateMany({ where: { id, userId, proposal: revision }, data: { proposal: next } });
      if (!result.count) throw new VolumeTrialRestoreUnavailable();
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000 }).catch(error => {
      if (error instanceof VolumeTrialRestoreUnavailable || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034"))
        redirect("/plan/follow-ups?restoreError=1");
      throw error;
    })
    : source === "VOLUME"
      ? prisma.coachingIntervention.updateMany({ where: { id, userId, proposal: revision }, data: { proposal: next } })
      : prisma.nutritionEvent.updateMany({ where: { id, userId, details: revision }, data: { details: next } }));
  if (!saved.count) return error();
  for (const path of ["/dashboard", "/plan/follow-ups", "/plan/nutrition", "/ai-analysis/volume"]) revalidatePath(path);
  revalidatePath("/plan", "layout");
  revalidatePath("/programs", "layout");
  redirect(restoreDiet ? "/plan/follow-ups?dietRestored=1" : applyRevert ? "/plan/follow-ups?restored=1" : "/plan/follow-ups");
}
