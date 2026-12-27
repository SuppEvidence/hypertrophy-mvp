"use client";
import { useEffect, useState } from "react";
import { browserDay, shiftDay, validDay } from "@/lib/recovery/dates";
import { readReport, type LocalObservation } from "@/lib/recovery/model";
import { LocalRecoveryFields } from "./LocalRecoveryFields";
import { ActivitySteps } from "./ActivitySteps";
import { DailyDietAdherence } from "./DailyDietAdherence";
import type { DailyAdherenceDay } from "@/lib/nutrition/daily-adherence";
import { createMetricLog } from "@/lib/server/metrics";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";

const selectClass =
  "min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none focus:border-orange-400/80";

function todayInputValue() {
  return new Date().toISOString().slice(0, 10);
}

type MetricVisibility = {
  bodyweight: boolean;
  waist: boolean;
  sleep: boolean;
  stress: boolean;
  readiness: boolean;
  fatigue: boolean;
  soreness: boolean;
  steps: boolean;
};

type MetricDraft = {
  checkinData?: unknown;
  id: string;
  loggedAt: string;
  logType: string;
  bodyweight: number | null;
  waist: number | null;
  chest: number | null;
  shoulders: number | null;
  arms: number | null;
  thighs: number | null;
  glutes: number | null;
  calves: number | null;
  sleepDuration: number | null;
  sleepQuality: number | null;
  stress: number | null;
  readiness: number | null;
  manualFatigue: number | null;
  sorenessJointIrritation: number | null;
  steps: number | null;
  notes: string | null;
} | null;

function dateInputFromIso(value: string | null | undefined) {
  if (!value) return todayInputValue();
  return value.slice(0, 10);
}

const allowedInitialLogTypes = new Set([
  "DAILY",
  "MESOCYCLE_START",
  "MESOCYCLE_END",
  "MESOCYCLE_CHECKIN",
  "OPTIONAL_CHECKIN",
]);

function safeInitialDate(value: string | undefined) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : todayInputValue();
}

export function MetricsForm({
  visibility,
  draft,
  initialLogType,
  initialDate,
  activeIssues = [],
  activityValues = [],
  dietAdherence = [],
  adherenceToday,
}: {
  visibility: MetricVisibility;
  draft?: MetricDraft;
  initialLogType?: string;
  initialDate?: string;
  activeIssues?: (LocalObservation & { observedAt: string })[];
  activityValues?: { date: string; steps: number }[];
  dietAdherence?: DailyAdherenceDay[];
  adherenceToday: string;
}) {
  const requestedType =
    draft?.logType ??
    (initialLogType && allowedInitialLogTypes.has(initialLogType)
      ? initialLogType
      : "DAILY");
  const defaultLogType = ["MESOCYCLE_START", "MESOCYCLE_END"].includes(
    requestedType,
  )
    ? "MESOCYCLE_CHECKIN"
    : requestedType;
  const defaultDate = draft
    ? dateInputFromIso(draft.loggedAt)
    : safeInitialDate(initialDate);
  const [date, setDate] = useState(defaultDate);
  const [logType, setLogType] = useState(defaultLogType);
  const adherenceDay = validDay(date) && date <= adherenceToday ? shiftDay(date, -1) : null;
  const [clientToday, setClientToday] = useState("");
  useEffect(() => {
    const today = browserDay();
    setClientToday(today);
    if (!draft && !initialDate) setDate(today);
  }, [draft, initialDate]);
  const saved =
    draft?.checkinData && typeof draft.checkinData === "object"
      ? (draft.checkinData as {
          report?: unknown;
          dietAdherence?: { date: string; value: Omit<DailyAdherenceDay, "date"> | null };
          activity?: { date: string; steps: number | null };
        })
      : null;
  return (
    <form
      action={createMetricLog}
      className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4"
    >
      <input type="hidden" name="clientToday" value={clientToday} />
      <input type="hidden" name="draftId" value={draft?.id ?? ""} />
      <div>
        <h2 className="font-semibold text-slate-100">
          {draft ? "Continue metrics draft" : "Log metrics"}
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          Save morning measurements and current recovery before training. All
          fields are optional; steps can be added separately.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_1.3fr]">
        <Field
          label="Date"
          name="loggedAt"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          required
        />
        <label className="block space-y-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Log type
          </span>
          <select
            name="logType"
            value={logType}
            onChange={(event) => setLogType(event.target.value)}
            className={selectClass}
          >
            <option value="DAILY">Daily: bodyweight / waist</option>
            <option value="MESOCYCLE_CHECKIN">
              Mesocycle circumference check-in
            </option>
            <option value="OPTIONAL_CHECKIN">Optional check-in</option>
          </select>
        </label>
      </div>

      {visibility.bodyweight || visibility.waist ? (
        <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-800 bg-slate-950/50 p-3">
          {visibility.bodyweight ? (
            <Field
              label="Bodyweight"
              name="bodyweight"
              type="number"
              step="0.1"
              inputMode="decimal"
              placeholder="75.6"
              defaultValue={draft?.bodyweight ?? ""}
            />
          ) : null}
          {visibility.waist ? (
            <Field
              label="Waist"
              name="waist"
              type="number"
              step="0.1"
              inputMode="decimal"
              placeholder="770"
              defaultValue={draft?.waist ?? ""}
            />
          ) : null}
        </div>
      ) : null}

      <details className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3">
        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-slate-500">
          Mesocycle circumference check-in
        </summary>
        <p className="mt-2 text-xs text-slate-500">
          Save circumference measurements within seven days of each block
          boundary. The same check-in counts as the end of one block and the
          start of the next when their dates are close. A review needs at least
          one matching circumference across the block.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Field
            label="Chest"
            name="chest"
            type="number"
            step="0.1"
            inputMode="decimal"
            defaultValue={draft?.chest ?? ""}
          />
          <Field
            label="Shoulders"
            name="shoulders"
            type="number"
            step="0.1"
            inputMode="decimal"
            defaultValue={draft?.shoulders ?? ""}
          />
          <Field
            label="Arms"
            name="arms"
            type="number"
            step="0.1"
            inputMode="decimal"
            defaultValue={draft?.arms ?? ""}
          />
          <Field
            label="Thighs"
            name="thighs"
            type="number"
            step="0.1"
            inputMode="decimal"
            defaultValue={draft?.thighs ?? ""}
          />
          <Field
            label="Glutes"
            name="glutes"
            type="number"
            step="0.1"
            inputMode="decimal"
            defaultValue={draft?.glutes ?? ""}
          />
          <Field
            label="Calves"
            name="calves"
            type="number"
            step="0.1"
            inputMode="decimal"
            defaultValue={draft?.calves ?? ""}
          />
        </div>
      </details>

      <details
        open
        className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3"
      >
        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-slate-500">
          Morning recovery / previous night’s sleep
        </summary>
        <div className="mt-3 space-y-3">
          {visibility.sleep || visibility.steps ? (
            <div className="grid grid-cols-2 gap-3">
              {visibility.sleep ? (
                <Field
                  label="Sleep h"
                  name="sleepDuration"
                  type="number"
                  step="0.25"
                  inputMode="decimal"
                  placeholder="7.5"
                  defaultValue={draft?.sleepDuration ?? ""}
                />
              ) : null}
            </div>
          ) : null}

          {visibility.sleep ||
          visibility.stress ||
          visibility.readiness ||
          visibility.fatigue ? (
            <div className="grid grid-cols-2 gap-3">
              {visibility.sleep ? (
                <Field
                  label="Sleep quality 1–5"
                  name="sleepQuality"
                  type="number"
                  min="1"
                  max="5"
                  step="1"
                  inputMode="numeric"
                  defaultValue={draft?.sleepQuality ?? ""}
                />
              ) : null}
              {visibility.stress ? (
                <Field
                  label="Stress 1–5"
                  name="stress"
                  type="number"
                  min="1"
                  max="5"
                  step="1"
                  inputMode="numeric"
                  defaultValue={draft?.stress ?? ""}
                />
              ) : null}
              {visibility.readiness ? (
                <Field
                  label="Readiness 1–5"
                  name="readiness"
                  type="number"
                  min="1"
                  max="5"
                  step="1"
                  inputMode="numeric"
                  defaultValue={draft?.readiness ?? ""}
                />
              ) : null}
              {visibility.fatigue ? (
                <Field
                  label="Manual fatigue 1–5"
                  name="manualFatigue"
                  type="number"
                  min="1"
                  max="5"
                  step="1"
                  inputMode="numeric"
                  defaultValue={draft?.manualFatigue ?? ""}
                />
              ) : null}
            </div>
          ) : null}

          {visibility.soreness ? (
            <LocalRecoveryFields
              initial={readReport(saved?.report)}
              active={activeIssues}
            />
          ) : null}
        </div>
      </details>

      {logType === "DAILY" && adherenceDay ? (
        <DailyDietAdherence
          key={`${adherenceDay}:${draft?.id ?? ""}`}
          date={adherenceDay}
          saved={dietAdherence.find((day) => day.date === adherenceDay)}
          draft={saved?.dietAdherence?.date === adherenceDay ? saved.dietAdherence : undefined}
        />
      ) : null}

      {visibility.steps ? (
        <ActivitySteps
          measurementDate={date}
          initial={
            saved?.activity ??
            (draft?.steps != null
              ? { date: draft.loggedAt.slice(0, 10), steps: draft.steps }
              : undefined)
          }
          values={activityValues}
        />
      ) : null}

      <label className="block space-y-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
          Notes
        </span>
        <textarea
          name="notes"
          rows={3}
          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-orange-400/80"
          placeholder="Optional context"
          defaultValue={draft?.notes ?? ""}
        />
      </label>

      <label className="flex items-center gap-2 text-sm text-slate-300">
        <input type="checkbox" name="addPhotos" /> Open photo check-in after
        saving measurements
      </label>
      <div className="grid grid-cols-2 gap-2">
        <Button type="submit" name="intent" value="draft" variant="secondary">
          Save draft
        </Button>
        <Button type="submit" name="intent" value="complete">
          Save metrics
        </Button>
      </div>
    </form>
  );
}
