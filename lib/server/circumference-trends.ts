"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUserId } from "@/lib/auth/user";
import { prisma } from "@/lib/db/prisma";
import { CIRCUMFERENCE_CHECKINS, CIRCUMFERENCE_FIELDS, circumferenceMm, circumferenceSeries } from "@/lib/coaching/circumference-trends";
import { checkinQueryEndExclusive, selectMesocycleCheckins } from "@/lib/coaching/mesocycle-checkins";
import { helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";

export async function getCircumferenceTrends() {
  const userId = await requireUserId();
  const today = helsinkiDate();
  const end = checkinQueryEndExclusive(new Date(`${today}T12:00:00Z`));
  const [rows, blocks] = await Promise.all([
    prisma.metricLog.findMany({ where: { userId, isDraft: false, loggedAt: { lt: end }, logType: { in: [...CIRCUMFERENCE_CHECKINS] },
      OR: CIRCUMFERENCE_FIELDS.map(field => ({ [field]: { not: null } })) },
      orderBy: [{ loggedAt: "asc" }, { updatedAt: "asc" }],
      select: { id: true, loggedAt: true, updatedAt: true, logType: true, checkinData: true, chest: true, shoulders: true, arms: true, thighs: true, glutes: true, calves: true } }),
    prisma.programMesocycle.findMany({ where: { userId, isArchived: false, startDate: { lt: end }, program: { isActive: true, isArchived: false } },
      orderBy: { startDate: "desc" }, take: 12, select: { startDate: true, actualEndDate: true, lengthWeeks: true } }),
  ]);
  const blockEnd = (block: typeof blocks[number]) => block.actualEndDate ?? new Date(+block.startDate + (block.lengthWeeks * 7 - 1) * 86400000);
  const activeIndex = blocks.findIndex(block => !block.actualEndDate && blockEnd(block).toISOString().slice(0, 10) >= today);
  const active = blocks[activeIndex];
  const prior = active ? blocks[activeIndex + 1] : undefined;
  const baseline = active ? selectMesocycleCheckins({ logs: rows, startDate: active.startDate, endDate: blockEnd(active),
    priorEndDate: prior ? blockEnd(prior) : null, now: new Date(`${today}T12:00:00Z`) }).start : null;
  return { blockStart: active?.startDate.toISOString().slice(0, 10) ?? null,
    series: CIRCUMFERENCE_FIELDS.map(field => ({ field, points: circumferenceSeries(rows, field),
      baselineId: baseline && circumferenceMm(baseline[field]) !== null ? baseline.id : null })) };
}

const input = z.object({ id: z.string().uuid(), field: z.enum(CIRCUMFERENCE_FIELDS), mm: z.number().positive().max(99999.99),
  review: z.enum(["EXCLUDED", "VERIFIED", "RESET"]) });

export async function reviewCircumference(value: unknown) {
  const userId = await requireUserId();
  const parsed = input.safeParse(value);
  if (!parsed.success) return { ok: false, message: "Invalid measurement review." };
  const { id, field, mm, review } = parsed.data;
  // Atomic JSON update: preserve the entire check-in and photo analysis signatures.
  // The trusted field allowlist above is also applied to the numeric comparison.
  const path = JSON.stringify({ status: review, mm });
  const result = await prisma.$executeRaw`
    UPDATE public.metric_logs
    SET checkin_data = jsonb_set(
      CASE WHEN jsonb_typeof(checkin_data) = 'object' THEN checkin_data ELSE '{}'::jsonb END,
      '{circumferenceReview}',
      (CASE WHEN jsonb_typeof(checkin_data->'circumferenceReview') = 'object'
        THEN checkin_data->'circumferenceReview' ELSE '{}'::jsonb END - ${field}::text)
        || CASE WHEN ${review}::text = 'RESET' THEN '{}'::jsonb ELSE jsonb_build_object(${field}::text, ${path}::jsonb) END
    )
    WHERE id = ${id}::uuid AND user_id = ${userId}::uuid AND NOT is_draft
      AND log_type <> 'DAILY' AND (to_jsonb(metric_logs)->>${field}::text)::numeric = ${mm}::numeric
  `;
  if (!result) return { ok: false, message: "This reading changed or is no longer available. Refresh Progress and try again." };
  for (const route of ["/progress", "/metrics", "/physique", "/dashboard", "/ai-analysis/mesocycle", "/ai-analysis/volume"]) revalidatePath(route);
  revalidatePath("/plan", "layout");
  revalidatePath("/programs", "layout");
  return { ok: true, message: review === "EXCLUDED" ? "Reading excluded." : "Reading included." };
}
