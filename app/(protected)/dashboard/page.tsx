import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { listDecisionFollowUps } from "@/lib/server/decision-follow-ups";
import { helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";
import { requireUserId } from "@/lib/auth/user";
import { getHomeDashboardData } from "@/lib/server/home-dashboard";
import { HomeDashboard } from "@/components/dashboard/HomeDashboard";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const userId = await requireUserId();
  const [data, rows] = await Promise.all([getHomeDashboardData(userId), listDecisionFollowUps(userId, true)]);
  const due = rows.filter(row => row.followUp.dueOn <= helsinkiDate());
  const followUps = rows.length > 0 ? <Card className="space-y-2">
    <h2 className="text-sm font-semibold">Follow-ups due · {due.length}</h2>
    {!due.length && <p className="text-xs text-slate-400">Next review: {rows[0].followUp.dueOn}</p>}
    {due.slice(0, 3).map(row => <div key={row.id} className="text-sm">
      <p className="font-medium">{row.title} · {row.summary}</p>
      <p className="text-xs text-slate-400">{row.followUp.expected}</p>
    </div>)}
    <Link prefetch={false} href="/plan/follow-ups" className="inline-flex min-h-11 items-center text-sm font-semibold text-orange-300">Open decision follow-ups</Link>
  </Card> : null;
  return <HomeDashboard data={data} followUps={followUps} />;
}
