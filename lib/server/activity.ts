"use server";
import { requireUserId } from "@/lib/auth/user";
import { prisma } from "@/lib/db/prisma";
import { revalidatePath } from "next/cache";
import { validDay } from "@/lib/recovery/dates";
import { z } from "zod";

export async function saveDailySteps(formData: FormData) {
  const userId = await requireUserId();
  const day = String(formData.get("activityDate") ?? "");
  if (!validDay(day)) throw new Error("Choose a valid activity date.");
  const raw = formData.get("activitySteps");
  if (raw === null || String(raw).trim() === "") return;
  const steps = z.coerce.number().int().min(0).max(200000).parse(raw);
  await prisma.dailyActivity.upsert({
    where: { userId_date: { userId, date: new Date(`${day}T00:00:00Z`) } },
    create: { userId, date: new Date(`${day}T00:00:00Z`), steps },
    update: { steps },
  });
  revalidatePath("/metrics");
  revalidatePath("/dashboard");
  revalidatePath("/train");
}
