import { listDecisionFollowUps } from "@/lib/server/decision-follow-ups";
import { requireUserId } from "@/lib/auth/user";
import { getHomeDashboardData } from "@/lib/server/home-dashboard";
import { HomeDashboard } from "@/components/dashboard/HomeDashboard";
import type { HomeAction } from "@/lib/dashboard/overview";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const userId = await requireUserId();
  const [data, rows] = await Promise.all([getHomeDashboardData(userId), listDecisionFollowUps(userId, true)]);
  const due: HomeAction[] = rows.filter(row => row.followUp.dueOn <= data.today).map(row => ({
    id: `follow-up-${row.id}`,
    title: `Follow-up: ${row.title}`,
    detail: row.followUp.expected || row.summary,
    href: "/plan/follow-ups",
    label: "Review outcome",
    tone: "due",
  }));
  return <HomeDashboard data={{ ...data, actions: [...data.actions, ...due] }} />;
}
