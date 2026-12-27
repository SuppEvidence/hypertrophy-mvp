"use client";
import { useState } from "react";
import { dailyAdherenceLabels, type DailyAdherenceDay } from "@/lib/nutrition/daily-adherence";
import { barriers } from "@/lib/nutrition/trial-review";

type PendingAdherence = { date: string; value: Omit<DailyAdherenceDay, "date"> | null };

const field = "min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 p-2 text-base text-slate-100";

export function DailyDietAdherence({ date, saved, draft }: {
  date: string;
  saved?: DailyAdherenceDay;
  draft?: PendingAdherence;
}) {
  const [status, setStatus] = useState(draft ? draft.value?.status ?? "CLEAR" : "");
  const [reason, setReason] = useState(draft?.value?.reason ?? "");
  return (
    <fieldset className="space-y-2 rounded-2xl border border-slate-800 bg-slate-950/60 p-3">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Yesterday’s diet adherence</legend>
      <p className="text-xs text-slate-400">How closely did you follow your usual diet and any planned changes on {date}? Optional.</p>
      {saved ? <p className="text-xs text-slate-400">Saved: {dailyAdherenceLabels[saved.status]}{saved.reason ? ` · ${saved.reason}` : ""}</p> : null}
      <input type="hidden" name="dietAdherenceDate" value={date} />
      <div className="grid gap-2 sm:grid-cols-2">
        <select aria-label="Diet adherence" name="dietAdherenceStatus" className={field} value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">{saved ? "Keep saved answer" : "Not recorded"}</option>
          {Object.entries(dailyAdherenceLabels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          {saved || status === "CLEAR" ? <option value="CLEAR">Clear saved answer</option> : null}
        </select>
        {(status === "MOSTLY_AS_PLANNED" || status === "OFF_PLAN") ? (
          <select aria-label="Reason for diet deviation" name="dietAdherenceReason" className={field} value={reason} onChange={(event) => setReason(event.target.value)}>
            <option value="">Reason (optional)</option>
            {barriers.map((name) => <option key={name}>{name}</option>)}
          </select>
        ) : null}
      </div>
    </fieldset>
  );
}
