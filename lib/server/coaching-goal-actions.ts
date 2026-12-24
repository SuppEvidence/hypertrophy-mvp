"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUserId } from "@/lib/auth/user";
import { prisma } from "@/lib/db/prisma";
import { coachingGoalEvent } from "./coaching-goals";

const formSchema = z.object({ longTerm: z.string().trim().max(1200), phaseAim: z.string().trim().max(1200) });
export async function saveCoachingGoals(form: FormData) {
  const userId = await requireUserId();
  const parsed = formSchema.safeParse({ longTerm: form.get("longTerm"), phaseAim: form.get("phaseAim") });
  if (!parsed.success) redirect("/plan/goals?invalid=1");
  const physiqueGoal = parsed.data.longTerm || null;
  await prisma.$transaction([
    prisma.userSettings.upsert({ where: { userId }, create: { userId, physiqueGoal }, update: { physiqueGoal } }),
    prisma.nutritionEvent.create({ data: { userId, kind: coachingGoalEvent, details: { phaseAim: parsed.data.phaseAim || null } } }),
  ]);
  for (const path of ["/plan", "/plan/goals", "/plan/nutrition", "/plan/blocks", "/physique"]) revalidatePath(path);
  redirect("/plan/goals?saved=1");
}
