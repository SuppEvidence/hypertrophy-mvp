import Link from "next/link";
import { ArrowRight, CalendarDays, ClipboardCheck, Layers3, Settings2, Target, Utensils } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUserId } from "@/lib/auth/user";
import { prisma } from "@/lib/db/prisma";
import { coachedWeek, helsinkiDate } from "@/lib/coaching/weekly-coach-calendar";
import { blockStatus, object, validDay } from "@/lib/dashboard/overview";

export default async function PlanPage() {
  const userId = await requireUserId();
  const now = new Date();
  const today = helsinkiDate(now);
  const week = coachedWeek(now);
  const [program, nutrition, decision, design] = await Promise.all([
    prisma.program.findFirst({ where: { userId, isActive: true, isArchived: false },
      orderBy: { createdAt: "asc" }, select: { id: true } }),
    prisma.nutritionState.findUnique({ where: { userId }, select: { draft: true } }),
    prisma.nutritionEvent.findFirst({ where: { userId, kind: { in: ["BASELINE", "ACCEPTED"] } },
      orderBy: { createdAt: "desc" }, select: { kind: true, details: true } }),
    prisma.mesocycleDesign.findFirst({ where: { userId, status: "DRAFT" }, select: { id: true } }),
  ]);
  const [savedWeek, blocks] = program ? await Promise.all([
    prisma.weeklyCoachPlan.findFirst({ where: { userId, programId: program.id, weekStart: week.dbWeekStart },
      select: { status: true } }),
    prisma.programMesocycle.findMany({ where: { userId, programId: program.id, isArchived: false },
      orderBy: { startDate: "desc" }, take: 12,
      select: { name: true, startDate: true, actualEndDate: true, lengthWeeks: true } }),
  ]) : [null, []] as const;
  const current = blocks.find(block => blockStatus(block, today).status === "Current");
  const block = current ? blockStatus(current, today) : null;
  const due = decision?.kind === "ACCEPTED" ? validDay(object(decision.details).reviewDueOn) : null;
  const dietDue = Boolean(due && due <= today);
  const items = [
    { href: "/plan/week", title: "This week", description: "Set availability, review the schedule, or edit the approved week.",
      icon: CalendarDays, status: savedWeek?.status === "APPROVED" ? "Plan approved" : savedWeek?.status === "PROPOSED" ? "Draft to approve" : "No approved plan",
      attention: savedWeek?.status === "PROPOSED" },
    { href: "/plan/blocks", title: "Mesocycle planner", description: "Manage the current block and design the next one.",
      icon: Layers3, status: design ? "Design draft saved" : current && block ? `Week ${block.currentWeek} of ${current.lengthWeeks}` : "No current block", attention: false },
    { href: "/plan/goals", title: "Coaching goals", description: "Set your long-term direction and phase aim. See the priorities agreed for this block.",
      icon: Target, status: "Shared by your coaches", attention: false },
    { href: "/plan/nutrition", title: "Nutrition & phase", description: "Review your diet baseline, outcomes, and phase.",
      icon: Utensils, status: dietDue ? "Review due" : nutrition?.draft ? "Proposal saved" : nutrition ? "Baseline saved" : "Set a baseline", attention: dietDue },
  ];
  return (
    <div className="space-y-5">
      <PageHeader title="Plan" />
      <div className="grid gap-3 md:grid-cols-2">
        {items.map(({ href, title, description, icon: Icon, status, attention }, index) => (
          <Link key={href} href={href} prefetch={false}
            className={index === 0 ? "rounded-2xl md:col-span-2" : "rounded-2xl"}>
            <Card className={`h-full transition hover:border-slate-500 ${index === 0 ? "border-orange-400/30 bg-orange-950/25" : ""}`}>
              <div className="flex items-start gap-3">
                <Icon size={22} aria-hidden="true" className={`mt-1 shrink-0 ${index === 0 ? "text-orange-300" : "text-slate-300"}`} />
                <div className="min-w-0 flex-1">
                  <h2 className={`font-semibold text-slate-100 ${index === 0 ? "text-lg" : "text-base"}`}>{title}</h2>
                  <p className={`mt-1 text-xs font-medium ${attention ? "text-amber-200" : "text-slate-300"}`}>{status}</p>
                  <p className="mt-1 text-sm leading-5 text-slate-400">{description}</p>
                </div>
                <ArrowRight size={17} aria-hidden="true" className="mt-1 shrink-0 text-slate-400" />
              </div>
            </Card>
          </Link>
        ))}
      </div>
      <nav aria-label="Other planning tools" className="flex flex-wrap gap-x-6 border-t border-slate-800 px-1 pt-2">
        <Link prefetch={false} href="/plan/follow-ups" className="inline-flex min-h-11 items-center gap-2 text-sm text-slate-300 hover:text-white">
          <ClipboardCheck size={16} aria-hidden="true" /> Decision follow-ups
        </Link>
        <Link prefetch={false} href="/programs" className="inline-flex min-h-11 items-center gap-2 text-sm text-slate-300 hover:text-white">
          <Settings2 size={16} aria-hidden="true" /> Program settings
        </Link>
      </nav>
    </div>
  );
}
