import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";
import { shiftDay, validDay } from "@/lib/recovery/dates";
import { dailyAdherenceKind, dailyAdherenceSchema, type DailyAdherenceDay } from "@/lib/nutrition/daily-adherence";

export function parseDailyAdherence(formData: FormData, today = helsinkiDate()) {
  const status = formData.get("dietAdherenceStatus");
  if (status == null || status === "") return null;
  const date = String(formData.get("dietAdherenceDate") ?? "");
  if (!validDay(date) || date >= today) throw new Error("Choose a completed day for diet adherence.");
  if (status === "CLEAR") return { date, value: null };
  return {
    date,
    value: dailyAdherenceSchema.parse({ status, reason: formData.get("dietAdherenceReason") || null }),
  };
}

const dayKey = (date: string) => new Date(date + "T00:00:00Z");

// This event kind uses createdAt as the reported calendar day, so the existing
// user/date index can serve bounded review windows without a schema migration.
export async function writeDailyAdherence(
  db: Prisma.TransactionClient,
  userId: string,
  entry: NonNullable<ReturnType<typeof parseDailyAdherence>>,
) {
  const hex = createHash("sha256").update(dailyAdherenceKind + ":" + userId + ":" + entry.date).digest("hex");
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  const where = { id, userId, kind: dailyAdherenceKind };
  if (!entry.value) {
    await db.nutritionEvent.deleteMany({ where });
    return;
  }
  await db.nutritionEvent.upsert({
    where,
    create: { ...where, createdAt: dayKey(entry.date), details: entry.value },
    update: { details: entry.value },
  });
}

export async function getDailyAdherence(userId: string, from: string, through: string): Promise<DailyAdherenceDay[]> {
  if (from > through) return [];
  const rows = await prisma.nutritionEvent.findMany({
    where: { userId, kind: dailyAdherenceKind, createdAt: { gte: dayKey(from), lt: dayKey(shiftDay(through, 1)) } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, details: true },
  });
  return rows.flatMap(({ createdAt, details }) => {
    const value = dailyAdherenceSchema.safeParse(details);
    return value.success ? [{ date: createdAt.toISOString().slice(0, 10), ...value.data }] : [];
  });
}
