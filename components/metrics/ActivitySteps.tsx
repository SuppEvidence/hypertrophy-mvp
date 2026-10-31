"use client";
import { useEffect, useRef, useState } from "react";
import { browserDay, shiftDay } from "@/lib/recovery/dates";
import { saveDailySteps } from "@/lib/server/activity";
export function ActivitySteps({
  measurementDate,
  initial,
  values = [],
  standalone = false,
}: {
  measurementDate?: string;
  initial?: { date: string; steps: number | null };
  values?: { date: string; steps: number }[];
  standalone?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [date, setDate] = useState(initial?.date ?? "");
  const [steps, setSteps] = useState(String(initial?.steps ?? ""));
  const initializedFor = useRef<string | null>(null);
  useEffect(() => {
    if (
      !initial &&
      initializedFor.current !== (measurementDate || "standalone")
    ) {
      initializedFor.current = measurementDate || "standalone";
      const d = shiftDay(measurementDate || browserDay(), -1);
      setDate(d);
      setSteps(String(values.find((v) => v.date === d)?.steps ?? ""));
    }
  }, [measurementDate, initial, values]);
  const fields = (
    <div className="space-y-2">
      <p className="font-semibold text-slate-200">
        {standalone ? "Add or edit daily steps" : "Yesterday’s steps"}
      </p>
      <p className="text-xs text-slate-400">
        Steps belong to the activity date below. Leave blank to keep existing
        data. Morning recovery saves immediately without steps.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs text-slate-400">
          Activity date
          <input
            className="mt-1 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 p-2 text-slate-100"
            name="activityDate"
            type="date"
            required={Boolean(steps)}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setSteps(
                String(
                  values.find((v) => v.date === e.target.value)?.steps ?? "",
                ),
              );
            }}
          />
        </label>
        <label className="text-xs text-slate-400">
          Completed daily steps
          <input
            className="mt-1 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 p-2 text-slate-100"
            name="activitySteps"
            type="number"
            min="0"
            max="200000"
            step="1"
            inputMode="numeric"
            value={steps}
            onChange={(e) => setSteps(e.target.value)}
            placeholder="Pending / not recorded"
          />
        </label>
      </div>
    </div>
  );
  if (!standalone) return fields;
  return (
    <form
      action={async (data) => {
        setSaving(true);
        setMessage("");
        try {
          if (!String(data.get("activitySteps") ?? "").trim()) {
            setMessage("Enter steps before saving.");
            return;
          }
          await saveDailySteps(data);
          setMessage("Steps saved.");
        } catch {
          setMessage(
            "Steps could not be saved. Check the date and value, then retry.",
          );
        } finally {
          setSaving(false);
        }
      }}
      className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      {fields}
      <button
        className="min-h-11 rounded-xl bg-slate-800 px-4 text-sm text-slate-100"
        type="submit"
        disabled={saving}
      >
        {saving ? "Saving…" : "Save steps only"}
      </button>
      <p role="status" className="text-sm text-slate-400">
        {message}
      </p>
    </form>
  );
}
