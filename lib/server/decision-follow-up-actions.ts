"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { requireUserId } from "@/lib/auth/user";
import { prisma } from "@/lib/db/prisma";
import { dateAfter, followUpSchema } from "@/lib/coaching/decision-follow-up";
import { helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";
import { followUpObject } from "./decision-follow-ups";

export async function recordDecisionOutcome(data: FormData) {
  const userId = await requireUserId();
  const id = z.uuid().parse(data.get("id"));
  const source = z.enum(["VOLUME", "NUTRITION"]).parse(data.get("source"));
  const action = z.enum(["KEEP", "ADJUST", "REVERT", "EXTEND", "RESCHEDULE"]).parse(data.get("action"));
  const outcomeNote = z.string().trim().max(700).parse(data.get("outcomeNote") ?? "");
  const days = action === "EXTEND" ? z.coerce.number().int().min(1).max(90).parse(data.get("days")) : 0;
  const today = helsinkiDate();
  const newDate = z.iso.date().safeParse(data.get("newDate"));
  if (action === "RESCHEDULE" && (!newDate.success || newDate.data < today || newDate.data > dateAfter(today, 365))) redirect("/plan/follow-ups?dateError=1");
  const error = () => redirect("/plan/follow-ups?changed=1");
  const row = source === "VOLUME"
    ? await prisma.coachingIntervention.findFirst({ where: { id, userId, stage: "T3_VOLUME" }, select: { proposal: true } })
    : await prisma.nutritionEvent.findFirst({ where: { id, userId, kind: { in: ["ACCEPTED", "DISMISSED"] } }, select: { details: true } });
  if (!row) return error();
  const raw = "proposal" in row ? row.proposal : row.details;
  const payload = followUpObject(raw);
  const old = followUpSchema.safeParse(payload.followUp);
  if (!old.success || old.data.outcome || old.data.dueOn !== data.get("dueOn")) return error();
  const followUp = action === "EXTEND"
    ? { ...old.data, dueOn: dateAfter([old.data.dueOn, helsinkiDate()].sort()[1], days), outcomeNote }
    : action === "RESCHEDULE" ? { ...old.data, dueOn: newDate.data! }
    : { ...old.data, outcome: action, outcomeNote };
  const next = { ...payload, followUp, ...(source === "NUTRITION" && old.data.mode === "TRIAL" ? { reviewDueOn: action === "EXTEND" || action === "RESCHEDULE" ? followUp.dueOn : null } : {}) } as Prisma.InputJsonValue;
  const revision = { equals: raw as Prisma.InputJsonValue };
  const saved = source === "VOLUME"
    ? await prisma.coachingIntervention.updateMany({ where: { id, userId, proposal: revision }, data: { proposal: next } })
    : await prisma.nutritionEvent.updateMany({ where: { id, userId, details: revision }, data: { details: next } });
  if (!saved.count) return error();
  for (const path of ["/dashboard", "/plan/follow-ups", "/plan/nutrition", "/ai-analysis/volume"]) revalidatePath(path);
  redirect("/plan/follow-ups");
}
