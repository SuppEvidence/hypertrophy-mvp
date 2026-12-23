"use client";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { barriers, trialAdherence, trialReview } from "@/lib/nutrition/trial-review";
import { saveOrReviewNutritionTrial } from "@/lib/server/nutrition-trial-review";
import type { z } from "zod";

export function NutritionTrialReview({ id, acceptedOn, today, saved, review }: {
  id: string; acceptedOn: string; today: string;
  saved?: z.infer<typeof trialAdherence>; review?: z.infer<typeof trialReview>;
}) {
  const [message, setMessage] = useState("");
  const field = "mt-1 block w-full rounded border border-slate-700 bg-slate-950 p-2";
  return <details className="rounded border border-slate-700 p-3" open={Boolean(review)}>
    <summary className="cursor-pointer text-sm font-medium">Trial check-in and review</summary>
    <form className="mt-3 space-y-3 text-sm" action={async data => {
      const number = (key: string) => data.get(key) ? Number(data.get(key)) : null;
      const parsed = trialAdherence.safeParse({
        startedOn: data.get("startedOn") || (["MOSTLY", "PARTLY"].includes(String(data.get("status"))) ? acceptedOn : null), status: data.get("status"), followed: number("followed"),
        opportunities: number("opportunities"), unit: data.get("unit"), barrier: data.get("barrier") || null, note: data.get("note"),
      });
      if (!parsed.success) { setMessage(parsed.error.issues[0]?.message ?? "Check your entries."); return; }
      try {
        await saveOrReviewNutritionTrial(id, parsed.data, data.get("intent") === "review");
        setMessage("Saved.");
      } catch {
        setMessage("Could not save this check-in or review. Check the trial is still open and retry.");
      }
    }}>
      <label className="block">How closely did you follow this change?
        <select name="status" defaultValue={saved?.status ?? "UNKNOWN"} className={field}>
          <option value="UNKNOWN">Not reported</option><option value="MOSTLY">Mostly followed</option>
          <option value="PARTLY">Partly followed</option><option value="NOT_YET">Not started</option>
        </select>
      </label>
      <details className="space-y-2">
        <summary className="cursor-pointer text-xs text-slate-400">Optional: start date, counts or barriers</summary>
      <label className="block">Actual start date (blank uses acceptance date if you followed it)
        <input type="date" name="startedOn" min={acceptedOn} max={today} defaultValue={saved?.startedOn ?? ""} className={field} />
      </label>
      <div className="grid gap-2 sm:grid-cols-3">
        <label>Times followed<input type="number" name="followed" min={0} max={365} defaultValue={saved?.followed ?? ""} className={field} /></label>
        <label>Out of (optional)<input type="number" name="opportunities" min={1} max={365} defaultValue={saved?.opportunities ?? ""} className={field} /></label>
        <label>Count by<select name="unit" defaultValue={saved?.unit ?? "days"} className={field}><option value="days">Days</option><option value="workouts">Workouts</option></select></label>
      </div>
      <p className="text-xs text-slate-400">A rough estimate is enough. Count only days or workouts when you planned to make this change.</p>
      <label className="block">What got in the way?<select name="barrier" defaultValue={saved?.barrier ?? ""} className={field}><option value="">Optional</option>{barriers.map(barrier => <option key={barrier}>{barrier}</option>)}</select></label>
      <label className="block">Anything else? (optional)<textarea name="note" maxLength={500} defaultValue={saved?.note ?? ""} className={field} /></label>
      </details>
      <div className="flex flex-wrap gap-2">
        <Button name="intent" value="save" variant="secondary">Save check-in</Button>
        <Button name="intent" value="review" pendingText="Reviewing this change…">Review this change</Button>
      </div>
      <p className="text-xs text-slate-400">Only “Review this change” requests coaching. It does not update your diet or phase.</p>
      <p role="status">{message}</p>
    </form>
    {review && <div className="mt-3 space-y-1 border-t border-slate-700 pt-3 text-sm">
      <strong>{{ KEEP: "Keep", ADJUST: "Consider adjusting", EXTEND: "Extend trial", TOO_EARLY: "Too early to tell" }[review.verdict]}</strong>
      <p>{review.assessment}</p><p>{review.nextStep}</p><p>Suggested next review: in {review.reviewAfterDays} days.</p>
    </div>}
  </details>;
}
