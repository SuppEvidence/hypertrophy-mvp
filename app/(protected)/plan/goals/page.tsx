import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUserId } from "@/lib/auth/user";
import { t3PriorityLabel } from "@/lib/coaching/t3-volume-policy";
import { getCoachingGoals } from "@/lib/server/coaching-goals";
import { saveCoachingGoals } from "@/lib/server/coaching-goal-actions";
import { getVolumeReviewBlock } from "@/lib/server/dashboard";
import { getEnergyPhaseContext } from "@/lib/server/energy-phases";
import { approvedDesignContext } from "@/lib/mesocycle-design/handoff";

const field = "mt-2 block w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-base text-slate-100";
export default async function GoalsPage({ searchParams }: { searchParams: Promise<{ saved?: string; invalid?: string }> }) {
  const userId = await requireUserId();
  const [goals, phase, { mesocycle }, query] = await Promise.all([
    getCoachingGoals(userId), getEnergyPhaseContext(userId), getVolumeReviewBlock(userId), searchParams,
  ]);
  const design = approvedDesignContext(mesocycle?.approvedDesign);
  const review = design && "successCriteria" in design ? design : null;
  return <div className="space-y-5">
    <PageHeader title="Coaching goals" description="Set the direction once. Each coach uses it when reviewing or proposing the next step." />
    {query.saved && <p role="status" className="text-sm text-emerald-300">Goals saved. Your approved plans are unchanged.</p>}
    {query.invalid && <p role="alert" className="text-sm text-amber-200">Keep each goal under 1,200 characters.</p>}
    <Card>
      <form action={saveCoachingGoals} className="space-y-4">
        <label className="block text-sm font-medium">Long-term physique target
          <span className="mt-1 block font-normal text-slate-400">Describe the look and proportions you want, and what you want to keep sustainable.</span>
          <textarea className={field} name="longTerm" rows={4} maxLength={1200} defaultValue={goals.longTerm ?? ""}
            placeholder="Fuller upper chest, capped delts and more quad sweep while keeping a tapered waist." />
        </label>
        <label className="block text-sm font-medium">Current phase aim
          <span className="mt-1 block font-normal text-slate-400">What should this phase achieve? Include what you want to preserve and what would make you reassess.</span>
          <textarea className={field} name="phaseAim" rows={3} maxLength={1200} defaultValue={goals.phaseAim ?? ""}
            placeholder="Gain gradually while training performance improves and waist stays close to baseline." />
        </label>
        <p className="text-xs text-slate-400">Saving these goals gives future reviews direction. It does not change your declared phase, diet, volume or workouts.</p>
        <Button type="submit">Save coaching goals</Button>
      </form>
    </Card>
    <Card className="space-y-2">
      <h2 className="font-semibold">Declared phase</h2>
      <p className="text-sm capitalize text-slate-300">{phase ? phase.phase.toLowerCase() : "No phase declared"}{phase && ` · since ${phase.startDate}`}</p>
      <Link href="/plan/nutrition" className="text-sm text-orange-300">Open Nutrition &amp; Phase</Link>
    </Card>
    <Card className="space-y-3">
      <h2 className="font-semibold">Approved block priorities{mesocycle ? ` · ${mesocycle.name}` : ""}</h2>
      {design?.goals && <p className="whitespace-pre-wrap text-sm text-slate-300">{design.goals}</p>}
      {mesocycle?.musclePriorities.length ? <ul className="grid gap-1 text-sm text-slate-300 sm:grid-cols-2">
        {mesocycle.musclePriorities.map(row => <li key={row.muscleId}>{row.muscle.name} · {t3PriorityLabel(row.priority)}</li>)}
      </ul> : <p className="text-sm text-slate-400">No current block priorities saved.</p>}
      {review?.successCriteria?.length ? <div>
        <h3 className="text-sm font-medium">What success looks like</h3>
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-300">{review.successCriteria.map((text, i) => <li key={i}>{text}</li>)}</ul>
      </div> : null}
      {review?.adjustmentCriteria?.length ? <div>
        <h3 className="text-sm font-medium">What would change the plan</h3>
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-300">{review.adjustmentCriteria.map((text, i) => <li key={i}>{text}</li>)}</ul>
      </div> : null}
      <div className="flex flex-wrap gap-4 text-sm text-orange-300">
        <Link href="/plan/blocks">Review block with the coach</Link>
        <Link href="/plan/follow-ups">Decision follow-ups</Link>
      </div>
    </Card>
  </div>;
}
