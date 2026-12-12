import { NutritionTrialReview } from "@/components/nutrition/NutritionTrialReview";
export const maxDuration = 120;
import Link from "next/link";
import { requireUserId } from "@/lib/auth/user";
import { prisma } from "@/lib/db/prisma";
import { helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";
import { listDecisionFollowUps } from "@/lib/server/decision-follow-ups";
import { recordDecisionOutcome } from "@/lib/server/decision-follow-up-actions";
import { PageHeader } from "@/components/ui/PageHeader";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";

async function evidenceFor(userId: string, row: Awaited<ReturnType<typeof listDecisionFollowUps>>[number]) {
  const span = { gte: row.from, lte: new Date() };
  const selected = row.followUp.evidence;
  const [workouts, metrics, photos, reports, exposures] = await Promise.all([
    selected.some(s => s === "Completed training" || s === "Performance") ? prisma.workoutSession.count({ where: { userId,
      status: "COMPLETED", performedAt: span, ...(row.source === "VOLUME" ? { programId: row.programId, mesocycleId: row.mesocycleId } : {}) } }) : null,
    selected.includes("Bodyweight and waist") ? prisma.metricLog.findMany({ where: { userId, loggedAt: span, isDraft: false,
      OR: [{ bodyweight: { not: null } }, { waist: { not: null } }] }, orderBy: { loggedAt: "desc" },
      select: { loggedAt: true, bodyweight: true, waist: true }, take: 100 }) : [],
    selected.includes("Physique photos") ? prisma.physiqueCheckin.count({ where: { userId, takenOn: { gt: new Date(helsinkiDate(row.from)), lte: new Date(helsinkiDate()) }, photos: { some: {} } } }) : null,
    selected.includes("Adherence and appetite") ? prisma.nutritionEvent.count({ where: { userId, createdAt: span, kind: "CHECK_IN" } }) : null,
    row.source === "VOLUME" && row.exerciseIds.length && selected.some(s => s === "Performance" || s === "Local symptoms") ?
      prisma.workoutSession.findMany({ where: { userId, programId: row.programId, mesocycleId: row.mesocycleId,
        performedAt: span, status: "COMPLETED", exercises: { some: { exerciseId: { in: row.exerciseIds },
          OR: [{ exerciseChoiceIntent: null }, { exerciseChoiceIntent: { not: "ONE_OFF_EQUIVALENT" } }], sets: { some: { isCompleted: true, weight: { not: null }, reps: { not: null }, rir: { not: null } } } } } },
        select: { id: true }, take: 4 }) : null,
  ]);
  const lastWeek = Date.now() - 7 * 86_400_000;
  const bodyTrend = (key: "bodyweight" | "waist", unit: string) => {
    const days = new Map<string, number>();
    for (const metric of metrics) {
      const day = helsinkiDate(metric.loggedAt);
      if (+metric.loggedAt >= lastWeek && metric[key] != null && !days.has(day)) days.set(day, Number(metric[key]));
    }
    const values = [...days.values()];
    return values.length >= 2 ? `${key === "bodyweight" ? "Bodyweight" : "Waist"}: ${(values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(key === "bodyweight" ? 1 : 0)} ${unit} over the last 7 days (${values.length} days logged since the decision).` : null;
  };
  return [
    workouts !== null && `${workouts} completed workouts since the decision.`,
    exposures && (exposures.length < 4 ? `Too early to judge the volume change: ${exposures.length}/4 workouts with logged load, reps and RIR on the changed exercises.` :
      "At least four workouts with logged load, reps and RIR on changed exercises. Check whether the loads, effort and execution are comparable."),
    selected.includes("Local symptoms") && "Check symptoms around the changed exercises in the recovery log.",
    selected.includes("Bodyweight and waist") && `${new Set(metrics.map(m => helsinkiDate(m.loggedAt))).size} days with weight or waist logged since the decision. Compare rolling trends on Home.`,
    selected.includes("Bodyweight and waist") && bodyTrend("bodyweight", "kg"),
    selected.includes("Bodyweight and waist") && bodyTrend("waist", "mm"),
    photos !== null && `${photos} newer photo check-ins.`,
    reports !== null && `${reports} nutrition check-ins since the decision.`,
  ].filter(Boolean) as string[];
}

export default async function FollowUpsPage({ searchParams }: { searchParams: Promise<{ changed?: string; dateError?: string; review?: string }> }) {
  const userId = await requireUserId();
  const [rows, query] = await Promise.all([listDecisionFollowUps(userId), searchParams]);
  const today = helsinkiDate();
  const open = rows.filter(row => !row.followUp.outcome);
  const closed = rows.filter(row => row.followUp.outcome).reverse().slice(0, 15);
  return <div className="space-y-4">
    <PageHeader title="Decision follow-ups" description="Review what happened after a coaching decision using your saved logs." />
    {query.changed && <p role="alert">This follow-up changed. Review the current version below.</p>}
    {query.dateError && <p role="alert">Choose a reminder date from today through the next year.</p>}
    {!open.length && <Card>No open follow-ups.</Card>}
    {await Promise.all(open.map(async row => <Card key={row.id} id={`trial-${row.id}`} className="space-y-3">
      <div><p className="text-xs text-orange-300">{row.followUp.mode === "DEFERRED" ? "Deferred" : "Trial"} · {row.followUp.dueOn <= today ? "Due" : "Review"} {row.followUp.dueOn}</p>
      <h2 className="font-semibold">{row.title}</h2><p className="text-sm">{row.summary}</p></div>
      {(row.followUp.reason || row.followUp.note) && <p className="text-xs text-slate-400">{[row.followUp.reason, row.followUp.note].filter(Boolean).join(" · ")}</p>}
      <p className="text-sm"><strong>Review criteria:</strong> {row.followUp.expected}</p>
      <p className="text-xs text-slate-400">{row.followUp.evidence.join(" · ")}</p>
      {row.followUp.mode === "TRIAL" && (row.followUp.dueOn <= today || query.review === row.id) &&
        <ul className="list-disc space-y-1 pl-5 text-xs text-slate-300">{(await evidenceFor(userId, row)).map(line => <li key={line}>{line}</li>)}</ul>}
      <Link prefetch={false} href={row.href} className="text-sm text-orange-300">Open {row.source === "VOLUME" ? "Volume Coach" : "Nutrition & Phase"} for a review or plan changes</Link>
      {row.source === "NUTRITION" && row.followUp.mode === "TRIAL" &&
        <NutritionTrialReview id={row.id} acceptedOn={helsinkiDate(row.from)} today={today} saved={row.adherence} review={row.review} />}
      {row.followUp.mode === "TRIAL" && row.followUp.dueOn > today && query.review !== row.id &&
        <Link prefetch={false} href={`/plan/follow-ups?review=${row.id}#trial-${row.id}`} className="block text-sm text-orange-300">Review now · show logged evidence</Link>}
      <details className="rounded border border-slate-700 p-3 text-sm">
        <summary className="cursor-pointer">Reschedule reminder</summary>
        <form action={recordDecisionOutcome} className="mt-2 flex flex-wrap items-end gap-2">
          <input type="hidden" name="id" value={row.id} /><input type="hidden" name="source" value={row.source} />
          <input type="hidden" name="dueOn" value={row.followUp.dueOn} /><input type="hidden" name="action" value="RESCHEDULE" />
          <label>Reminder date<input className="mt-1 block rounded border border-slate-700 bg-slate-950 p-2" name="newDate" type="date" min={today} defaultValue={row.followUp.dueOn < today ? today : row.followUp.dueOn} required /></label>
          <Button type="submit" variant="secondary">Save date</Button>
        </form>
      </details>
      <form action={recordDecisionOutcome} className="space-y-2">
        <input type="hidden" name="id" value={row.id} /><input type="hidden" name="source" value={row.source} />
        <input type="hidden" name="dueOn" value={row.followUp.dueOn} />
        <label className="block text-xs">Review note<textarea name="outcomeNote" maxLength={700} defaultValue={row.followUp.outcomeNote} className="mt-1 block w-full rounded border border-slate-700 bg-slate-950 p-2" /></label>
        <p className="text-xs text-slate-400">Recording an outcome leaves your training and nutrition settings as they are.</p>
        <div className="flex flex-wrap gap-2">
          {row.followUp.mode === "TRIAL" ? <>
            <Button name="action" value="KEEP" variant="secondary">Keep</Button>
            <Button name="action" value="ADJUST" variant="secondary">Record adjustment</Button>
            <Button name="action" value="REVERT" variant="secondary">Record revert</Button>
          </> : <Button name="action" value="KEEP" variant="secondary">Close reminder</Button>}
          <label className="self-center text-xs">Extend by <input name="days" type="number" min={1} max={90} defaultValue={7} className="w-14 rounded border border-slate-700 bg-slate-950 p-1" /> days</label>
          <Button name="action" value="EXTEND" variant="ghost">Extend</Button>
        </div>
      </form>
    </Card>))}
    {closed.length > 0 && <Card><details><summary className="cursor-pointer">Recent closed follow-ups</summary><ul className="mt-3 space-y-3 text-sm">{closed.map(row =>
      <li key={row.id}><strong>{row.title}</strong> · {row.followUp.mode === "DEFERRED" ? "Reminder closed" : row.followUp.outcome?.toLowerCase()}<p>{row.summary}</p>{row.followUp.outcomeNote && <p className="text-slate-400">{row.followUp.outcomeNote}</p>}</li>)}</ul></details></Card>}
  </div>;
}
