import Link from "next/link";

import { CircumferenceTrends } from "@/components/metrics/CircumferenceTrends";
import { getCircumferenceTrends } from "@/lib/server/circumference-trends";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUserId } from "@/lib/auth/user";
import { getDashboardData } from "@/lib/server/dashboard";

function formatNumber(
  value: number | null | undefined,
  suffix = "",
  decimals = 1,
) {
  if (value === null || value === undefined) return "—";
  return `${Number(value).toFixed(decimals).replace(/\.0$/, "")}${suffix}`;
}

function QuickLink({
  href,
  title,
  description,
}: {
  href: string;
  title: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="rounded-2xl border border-white/[0.07] bg-slate-900/[0.55] p-4 transition hover:border-slate-700 hover:bg-slate-900"
    >
      <p className="font-semibold text-slate-100">{title}</p>
      <p className="mt-1 text-sm leading-5 text-slate-500">{description}</p>
    </Link>
  );
}

export default async function ProgressPage() {
  const userId = await requireUserId();
  const [dashboard, circumferences] = await Promise.all([getDashboardData(userId), getCircumferenceTrends()]);

  return (
    <div className="space-y-5">
      <Link href="/physique" className="inline-flex text-sm font-semibold text-orange-300">Physique photo check-ins and history</Link>
      <PageHeader
        title="Progress"
        description="Full volume, movement, performance, body-metric, and AI review without cluttering Home."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <QuickLink
          href="/metrics"
          title="Body & recovery"
          description="Bodyweight, waist, recovery, and fatigue logs."
        />
        <QuickLink
          href="/performance"
          title="Exercise performance"
          description="Exercise-level exposure, progression, and PR context."
        />
        <QuickLink
          href="/ai-analysis"
          title="AI Advisor"
          description="Workout interpretation and programming recommendations."
        />
      </div>

      <CircumferenceTrends data={circumferences} />

      {!dashboard.activeProgram ? (
        <Card>
          <p className="font-semibold text-slate-100">No active program</p>
          <p className="mt-1 text-sm text-slate-400">
            Activate a program before volume and movement progress can be
            calculated.
          </p>
        </Card>
      ) : (
        <>
          <Card>
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">
                  Current trend
                </p>
                <p className="mt-1 text-sm text-slate-400">
                  Seven-day averages and current recovery context.
                </p>
              </div>
              <p className="text-xs text-slate-600">
                {dashboard.activeProgram.volumeWindowLabel}
              </p>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-3">
              <div>
                <p className="text-xs text-slate-500">Bodyweight</p>
                <p className="mt-1 text-lg font-semibold text-slate-100">
                  {formatNumber(
                    dashboard.bodyMetrics.latestBodyweight,
                    " kg",
                  )}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Waist</p>
                <p className="mt-1 text-lg font-semibold text-slate-100">
                  {formatNumber(
                    dashboard.bodyMetrics.latestWaist,
                    " mm",
                    0,
                  )}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Fatigue</p>
                <p className="mt-1 text-lg font-semibold text-slate-100">
                  {dashboard.fatigueTrend.latest?.category ?? "—"}
                </p>
              </div>
            </div>
          </Card>

          <Card>
            <h2 className="text-sm font-semibold text-slate-100">Volume by muscle</h2>
            <p className="mt-1 text-sm text-slate-300">
              Completed effective sets against the target for this rolling window.
            </p>
            {dashboard.volumeRows.length > 0 ? (
              <div className="mt-4">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-slate-700 pb-2 text-xs font-medium text-slate-300">
                  <span>Muscle</span><span>Effective / target</span>
                </div>
                <ul className="divide-y divide-slate-800">
                  {dashboard.volumeRows.map(row => {
                    const target = row.target && row.target > 0 ? row.target : null;
                    const progress = target ? Math.max(0, Math.min(100, row.effective / target * 100)) : null;
                    return <li key={row.muscleId} className="grid grid-cols-[minmax(0,1fr)_6.75rem] items-start gap-3 py-3 last:pb-0 sm:grid-cols-[minmax(0,1fr)_8rem]">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-medium text-slate-100">
                          {row.muscleName}{row.isPriority ? <span className="ml-2 text-xs font-normal text-orange-200">Priority</span> : null}
                        </p>
                        <p className="mt-1 text-xs text-slate-400">{formatNumber(row.direct)} direct sets</p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-semibold tabular-nums text-slate-100">
                          {formatNumber(row.effective)} <span className="font-normal text-slate-300">/ {formatNumber(target)}</span>
                        </p>
                        {progress !== null ? <div aria-hidden="true" className="my-1.5 h-1.5 overflow-hidden rounded-full bg-slate-700">
                          <div className={`h-full rounded-full ${row.status === "Excessive" ? "bg-amber-300" : progress >= 100 ? "bg-emerald-400" : "bg-slate-400"}`} style={{ width: `${progress}%` }} />
                        </div> : null}
                        <p className={`text-xs ${row.status === "Excessive" ? "text-amber-200" : "text-slate-300"}`}>
                          {target === null ? "No target" : row.status === "Below target" ? "Below target so far" : row.status}
                        </p>
                      </div>
                    </li>;
                  })}
                </ul>
              </div>
            ) : (
              <p className="mt-4 text-sm text-slate-400">No completed workout volume in the selected window yet.</p>
            )}
          </Card>

          <Card>
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">
              Movement coverage
            </p>
            {dashboard.movementCoverage.length > 0 ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {dashboard.movementCoverage.map((row) => (
                  <span
                    key={row.movementGroupId}
                    className="rounded-xl border border-white/[0.07] bg-slate-950/40 px-3 py-2 text-sm text-slate-300"
                  >
                    {row.movementGroupName}
                    <span className="ml-2 text-slate-600">
                      {row.completedSets}
                    </span>
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-sm text-slate-400">
                No movement exposure in the selected window yet.
              </p>
            )}
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">
                Intensifier use
              </p>
              <div className="mt-4 grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs text-slate-500">Intensifier sets</p>
                  <p className="mt-1 text-xl font-semibold text-slate-100">
                    {dashboard.intensifiers.intensifierSets}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Effective share</p>
                  <p className="mt-1 text-xl font-semibold text-slate-100">
                    {dashboard.intensifiers.share}%
                  </p>
                </div>
              </div>
            </Card>

            <Card>
              <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">
                Performance trend
              </p>
              <p className="mt-2 text-lg font-semibold text-slate-100">
                {dashboard.performanceTrend.status}
              </p>
              <p className="mt-1 text-sm text-slate-500">
                {dashboard.performanceTrend.comparedExercises} comparable
                exercises
              </p>

              {dashboard.performanceTrend.declining.length > 0 ? (
                <div className="mt-3 space-y-2 border-t border-white/[0.06] pt-3">
                  {dashboard.performanceTrend.declining
                    .slice(0, 3)
                    .map((item) => (
                      <div
                        key={item.exerciseName}
                        className="flex items-center justify-between gap-3 text-sm"
                      >
                        <span className="truncate text-slate-300">
                          {item.exerciseName}
                        </span>
                        <span className="shrink-0 tabular-nums text-slate-500">
                          {item.changePct}%
                        </span>
                      </div>
                    ))}
                </div>
              ) : null}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
