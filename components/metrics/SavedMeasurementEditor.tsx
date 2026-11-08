"use client";

import { useActionState, useState } from "react";
import { editSavedMeasurements } from "@/lib/server/metrics";

const fields = [
  ["bodyweight", "Bodyweight (kg)"], ["waist", "Waist (mm)"],
  ["chest", "Chest (mm)"], ["shoulders", "Shoulders (mm)"],
  ["arms", "Arms (mm)"], ["thighs", "Thighs (mm)"],
  ["glutes", "Glutes (mm)"], ["calves", "Calves (mm)"],
] as const;

export function SavedMeasurementEditor({ id, values }: {
  id: string;
  values: Record<(typeof fields)[number][0], number | null>;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(async (previous: { message: string; ok: boolean }, data: FormData) => {
    try {
      const result = await editSavedMeasurements(id, previous, data);
      if (result.ok) setOpen(false);
      return result;
    } catch {
      return { ok: false, message: "Could not save measurements. Please try again." };
    }
  }, { message: "", ok: false });
  return <div className="mt-3">
    {!open ? <button type="button" className="text-sm font-semibold text-orange-300" onClick={() => setOpen(true)}>Edit measurements</button> :
      <form action={action} className="space-y-3 rounded-xl border border-slate-700 p-3">
        <p className="text-xs text-slate-400">Correct the values for this check-in. Clear a field to remove that reading.</p>
        <div className="grid grid-cols-2 gap-3">
          {fields.map(([name, label]) => <label key={name} className="text-xs text-slate-300">{label}
            <input className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-sm" type="number" inputMode="decimal" min="0.01" max="99999.99" step="0.01" name={name} defaultValue={values[name] ?? ""} />
          </label>)}
        </div>
        <div className="flex gap-3">
          <button type="submit" disabled={pending} className="rounded-lg bg-orange-500 px-3 py-2 text-sm font-semibold text-slate-950">{pending ? "Saving…" : "Save corrections"}</button>
          <button type="button" disabled={pending} className="text-sm text-slate-300" onClick={() => setOpen(false)}>Cancel</button>
        </div>
      </form>}
    {state.message ? <p role="status" className={state.ok ? "mt-2 text-sm text-emerald-300" : "mt-2 text-sm text-rose-300"}>{state.message}</p> : null}
  </div>;
}
