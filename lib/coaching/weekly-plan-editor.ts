import type { WeeklyCoachPlan } from "./weekly-coach-policy";

type Workout = WeeklyCoachPlan["workouts"][number];

export function editableWeeklyOccurrence(day: Workout, today: string, lockedIds: ReadonlySet<string>) {
  return day.date >= today && !lockedIds.has(day.id);
}

export function weeklyEditDates(plan: WeeklyCoachPlan, today: string, lockedIds: ReadonlySet<string>, occupiedDates: ReadonlySet<string>) {
  return Array.from({ length: 7 }, (_, offset) => new Date(Date.parse(plan.weekStart) + offset * 86_400_000).toISOString().slice(0, 10))
    .filter((date) => date >= today && !occupiedDates.has(date) &&
      !plan.workouts.some((day) => day.date === date && lockedIds.has(day.id)));
}

export function rescheduleWeeklyOccurrence(plan: WeeklyCoachPlan, input: {
  occurrenceId: string; date: string; minutes: number; today: string;
  lockedIds: ReadonlySet<string>; occupiedDates: ReadonlySet<string>;
}) {
  const source = plan.workouts.find((day) => day.id === input.occurrenceId);
  if (!source || !editableWeeklyOccurrence(source, input.today, input.lockedIds)) return null;
  if (!weeklyEditDates(plan, input.today, input.lockedIds, input.occupiedDates).includes(input.date) ||
      input.occupiedDates.has(source.date) || input.date === source.date) return null;
  const target = plan.workouts.find((day) => day.date === input.date);
  const minutes = target?.durationMinutes ?? input.minutes;
  if (!Number.isInteger(minutes) || minutes < 20 || minutes > 120) return null;
  const dateChanges = new Map([[source.date, input.date], ...(target ? [[target.date, source.date] as const] : [])]);
  const availability = plan.availability ? new Map(plan.availability.map(day => [day.date, day.minutes])) : null;
  availability?.set(input.date, minutes);
  return { ...plan, availability: availability ? [...availability].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, minutes]) => ({ date, minutes })) : undefined, userEdited: true, doseReviews: undefined,
    exerciseChanges: plan.exerciseChanges?.map((row) => ({ ...row, date: dateChanges.get(row.date) ?? row.date })),
    workouts: plan.workouts.map((day) => day.id === source.id
      ? { ...day, date: input.date, durationMinutes: minutes, rationale: "Rescheduled by you." }
      : day.id === target?.id
        ? { ...day, date: source.date, durationMinutes: source.durationMinutes, rationale: "Rescheduled by you." }
        : day).sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export function roughWeeklyWorkoutMinutes(day: Workout) {
  // Same planning heuristic used when checking space for redistributed sets.
  return Math.ceil(day.items.length + 1.5 * day.items.reduce((sum, item) => sum + item.sets, 0));
}
