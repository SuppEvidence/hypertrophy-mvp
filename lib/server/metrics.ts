"use server";

import {
  getActiveLocalIssues,
  getActivityContext,
  persistLocalReport,
} from "./local-recovery";
import { localReportSchema, unknownReport } from "@/lib/recovery/model";
import { getDailyAdherence, parseDailyAdherence, writeDailyAdherence } from "./daily-nutrition-adherence";
import { helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";
import { activityToday, shiftDay, validDay } from "@/lib/recovery/dates";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUserId } from "@/lib/auth/user";
import { prisma } from "@/lib/db/prisma";
import { calculateFatigueSummary } from "@/lib/metrics/fatigue";
import { metricLogSchema } from "@/lib/validations/metrics";

function dateInputToDate(value: string) {
  const parsed = new Date(`${value}T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function numberOrNull(value: unknown) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function createMetricLog(formData: FormData) {
  const userId = await requireUserId();
  const intent = String(formData.get("intent") ?? "complete");
  const draftId = String(formData.get("draftId") ?? "");
  const input = metricLogSchema.parse({
    loggedAt: formData.get("loggedAt"),
    logType: formData.get("logType") || "DAILY",
    bodyweight: formData.get("bodyweight"),
    waist: formData.get("waist"),
    chest: formData.get("chest"),
    shoulders: formData.get("shoulders"),
    arms: formData.get("arms"),
    thighs: formData.get("thighs"),
    glutes: formData.get("glutes"),
    calves: formData.get("calves"),
    sleepDuration: formData.get("sleepDuration"),
    sleepQuality: formData.get("sleepQuality"),
    stress: formData.get("stress"),
    readiness: formData.get("readiness"),
    manualFatigue: formData.get("manualFatigue"),
    sorenessJointIrritation: formData.get("sorenessJointIrritation"),
    steps: formData.get("steps"),
    notes: formData.get("notes")?.toString() ?? "",
  });

  if (!validDay(input.loggedAt))
    throw new Error("Choose a valid measurement date.");
  const report = formData.has("localReport")
    ? localReportSchema.parse(JSON.parse(String(formData.get("localReport"))))
    : unknownReport;
  const activityDate = String(formData.get("activityDate") ?? "");
  const rawSteps = formData.get("activitySteps");
  const activitySteps =
    rawSteps === null || String(rawSteps).trim() === ""
      ? null
      : z.coerce.number().int().min(0).max(200000).parse(rawSteps);
  if (activitySteps !== null && !validDay(activityDate))
    throw new Error("Choose a valid steps date.");
  const dietAdherence = input.logType === "DAILY" && formData.get("dietAdherenceStatus")
    ? parseDailyAdherence(formData)
    : null;
  if (dietAdherence && dietAdherence.date !== shiftDay(input.loggedAt, -1))
    throw new Error("Diet adherence belongs to the day before the measurement date.");
  const data = {
    userId,
    loggedAt:
      input.loggedAt === String(formData.get("clientToday"))
        ? new Date()
        : dateInputToDate(input.loggedAt),
    checkinData: {
      report,
      ...(intent === "draft" ? { dietAdherence } : {}),
      activity: validDay(activityDate)
        ? { date: activityDate, steps: activitySteps }
        : null,
    },
    logType: input.logType,
    bodyweight: input.bodyweight,
    waist: input.waist,
    chest: input.chest,
    shoulders: input.shoulders,
    arms: input.arms,
    thighs: input.thighs,
    glutes: input.glutes,
    calves: input.calves,
    sleepDuration: input.sleepDuration,
    sleepQuality: input.sleepQuality,
    stress: input.stress,
    readiness: input.readiness,
    manualFatigue: input.manualFatigue,
    sorenessJointIrritation: input.sorenessJointIrritation,
    steps: input.steps,
    notes: input.notes || null,
    isDraft: intent === "draft",
  };

  const existingDraft = draftId
    ? await prisma.metricLog.findFirst({
        where: { id: draftId, userId, isDraft: true },
      })
    : await prisma.metricLog.findFirst({
        where: { userId, isDraft: true },
        orderBy: { updatedAt: "desc" },
      });

  await prisma.$transaction(async (tx) => {
    const row = existingDraft
      ? await tx.metricLog.update({ where: { id: existingDraft.id }, data })
      : await tx.metricLog.create({ data });
    if (intent !== "draft") {
      if (dietAdherence) await writeDailyAdherence(tx, userId, dietAdherence);
      if (activitySteps !== null)
        await tx.dailyActivity.upsert({
          where: {
            userId_date: {
              userId,
              date: new Date(`${activityDate}T00:00:00Z`),
            },
          },
          create: {
            userId,
            date: new Date(`${activityDate}T00:00:00Z`),
            steps: activitySteps,
          },
          update: { steps: activitySteps },
        });
      await persistLocalReport(
        tx,
        userId,
        report,
        "DAILY",
        row.id,
        row.loggedAt,
      );
    }
  });

  revalidatePath("/metrics");
  if (dietAdherence && intent !== "draft") revalidatePath("/plan", "layout");
  revalidatePath("/dashboard");
  revalidatePath("/train");
  revalidatePath("/ai-analysis/mesocycle");
  revalidatePath("/programs", "layout");
  redirect(
    intent === "draft"
      ? "/metrics?draft=1"
      : formData.get("addPhotos") === "on"
        ? `/physique?date=${input.loggedAt}`
        : "/metrics?saved=1",
  );
}

export async function getMetricsPageData() {
  const userId = await requireUserId();
  const [logs, draft, phases] = await Promise.all([
    prisma.metricLog.findMany({
      where: { userId, isDraft: false },
      orderBy: { loggedAt: "desc" },
      take: 10,
    }),
    prisma.metricLog.findFirst({
      where: { userId, isDraft: true },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.energyPhase.findMany({
      where: { userId },
      orderBy: { startDate: "desc" },
      take: 30,
      select: { id: true, phase: true, startDate: true },
    }),
  ]);
  const mapLog = (log: any) => ({
    id: log.id,
    checkinData: log.checkinData,
    loggedAt: log.loggedAt.toISOString(),
    bodyweight: numberOrNull(log.bodyweight),
    logType: log.logType ?? "DAILY",
    waist: numberOrNull(log.waist),
    chest: numberOrNull(log.chest),
    shoulders: numberOrNull(log.shoulders),
    arms: numberOrNull(log.arms),
    thighs: numberOrNull(log.thighs),
    glutes: numberOrNull(log.glutes),
    calves: numberOrNull(log.calves),
    sleepDuration: numberOrNull(log.sleepDuration),
    sleepQuality: log.sleepQuality,
    stress: log.stress,
    readiness: log.readiness,
    manualFatigue: log.manualFatigue,
    sorenessJointIrritation: log.sorenessJointIrritation,
    steps: log.steps,
    notes: log.notes,
    fatigue: calculateFatigueSummary({
      sleepDuration: numberOrNull(log.sleepDuration),
      sleepQuality: log.sleepQuality,
      stress: log.stress,
      readiness: log.readiness,
      manualFatigue: log.manualFatigue,
      sorenessJointIrritation: log.sorenessJointIrritation,
    }),
  });
  const today = helsinkiDate();
  const [activeIssues, activity, dietAdherence] = await Promise.all([
    getActiveLocalIssues(userId),
    getActivityContext(userId, activityToday()),
    getDailyAdherence(userId, shiftDay(today, -56), shiftDay(today, -1)),
  ]);
  return {
    activeIssues,
    activity,
    dietAdherence,
    today,
    logs: logs.map(mapLog),
    draft: draft ? mapLog(draft) : null,
    phases: phases.map((row) => ({
      id: row.id,
      phase: row.phase,
      startDate: row.startDate.toISOString().slice(0, 10),
    })),
  };
}

export async function getLatestMetricContext(userId: string) {
  const latest = await prisma.metricLog.findFirst({
    where: { userId, isDraft: false },
    orderBy: { loggedAt: "desc" },
  });
  if (!latest) return null;

  const plain = {
    id: latest.id,
    loggedAt: latest.loggedAt.toISOString(),
    bodyweight: numberOrNull(latest.bodyweight),
    logType: latest.logType ?? "DAILY",
    waist: numberOrNull(latest.waist),
    chest: numberOrNull(latest.chest),
    shoulders: numberOrNull(latest.shoulders),
    arms: numberOrNull(latest.arms),
    thighs: numberOrNull(latest.thighs),
    glutes: numberOrNull(latest.glutes),
    calves: numberOrNull(latest.calves),
    sleepDuration: numberOrNull(latest.sleepDuration),
    sleepQuality: latest.sleepQuality,
    stress: latest.stress,
    readiness: latest.readiness,
    manualFatigue: latest.manualFatigue,
    sorenessJointIrritation: latest.sorenessJointIrritation,
    steps: latest.steps,
    notes: latest.notes,
  };

  return { ...plain, fatigue: calculateFatigueSummary(plain) };
}

export async function editSavedMeasurements(
  id: string,
  _previous: { message: string; ok: boolean },
  formData: FormData,
) {
  const userId = await requireUserId();
  if (!z.string().uuid().safeParse(id).success) return { ok: false, message: "Invalid measurement entry." };
  const fields = ["bodyweight", "waist", "chest", "shoulders", "arms", "thighs", "glutes", "calves"] as const;
  const data: Partial<Record<(typeof fields)[number], number | null>> = {};
  for (const field of fields) {
    const raw = formData.get(field);
    if (raw === null) continue;
    const value = typeof raw === "string" ? raw.trim() : "invalid";
    if (!value) { data[field] = null; continue; }
    if (!/^\d+(\.\d{1,2})?$/.test(value) || Number(value) <= 0 || Number(value) > 99999.99) {
      return { ok: false, message: `Enter a positive value with up to two decimal places for ${field}, or leave it blank.` };
    }
    data[field] = Number(value);
  }
  if (!Object.keys(data).length) return { ok: false, message: "No measurements submitted." };
  const result = await prisma.metricLog.updateMany({ where: { id, userId, isDraft: false }, data });
  if (!result.count) return { ok: false, message: "Saved measurement entry not found." };
  for (const path of ["/metrics", "/dashboard", "/train", "/progress", "/physique", "/ai-analysis/mesocycle"]) revalidatePath(path);
  revalidatePath("/plan", "layout");
  revalidatePath("/programs", "layout");
  return { ok: true, message: "Measurements updated." };
}
