import { dateAfter } from "@/lib/coaching/decision-follow-up";

type Override = { physiqueReminderOn?: Date | null; physiqueReminderAnchor?: Date | null } | null;
export function photoReminder(takenOn: string | null, interval: number | null, settings: Override) {
  const defaultDueOn = takenOn && interval ? dateAfter(takenOn, interval) : null;
  const anchor = settings?.physiqueReminderAnchor?.toISOString().slice(0, 10) ?? null;
  const override = anchor === takenOn ? settings?.physiqueReminderOn?.toISOString().slice(0, 10) ?? null : null;
  return { dueOn: override ?? defaultDueOn, rescheduled: override !== null };
}
