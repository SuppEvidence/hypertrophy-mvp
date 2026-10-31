"use client";
import { useState } from "react";
import {
  label,
  locations,
  unknownReport,
  type LocalObservation,
  type LocalReport,
} from "@/lib/recovery/model";
const cls =
  "min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 p-2 text-sm text-slate-200";
export function LocalRecoveryFields({
  initial = unknownReport,
  active = [],
  name = "localReport",
  exerciseId = null,
  onChange,
}: {
  initial?: LocalReport;
  active?: (LocalObservation & { observedAt: string })[];
  name?: string;
  exerciseId?: string | null;
  onChange?: (report: LocalReport) => void;
}) {
  const [report, setReport] = useState(initial);
  function change(next: LocalReport) {
    setReport(next);
    onChange?.(next);
  }
  function update(index: number, key: keyof LocalObservation, value: string) {
    change({
      status: "REPORTED",
      entries: report.entries.map((entry, i) =>
        i === index ? { ...entry, [key]: value } : entry,
      ),
    });
  }
  function add(existing?: LocalObservation) {
    const entry: LocalObservation = existing
      ? {
          ...existing,
          trend: "UNCHANGED",
          warmup: "NOT_TESTED",
          laterResponse: "UNKNOWN",
        }
      : {
          issueId: crypto.randomUUID(),
          location: "OTHER",
          side: "NA",
          sensation: "UNSURE",
          timing: "UNSURE",
          trend: "NEW",
          impact: "NORMAL",
          warmup: "NOT_TESTED",
          laterResponse: "UNKNOWN",
          context: "UNSURE",
          note: "",
          exerciseId,
        };
    change({ status: "REPORTED", entries: [...report.entries, entry] });
  }
  const options: Array<[keyof LocalObservation, string, readonly string[]]> = [
    ["location", "Location", locations],
    ["side", "Side", ["LEFT", "RIGHT", "BOTH", "NA"]],
    [
      "sensation",
      "What you notice",
      [
        "MUSCLE_SORENESS",
        "STIFFNESS",
        "LOCAL_ACHE",
        "SHARP_DISCOMFORT",
        "WEAKNESS",
        "UNSURE",
      ],
    ],
    [
      "timing",
      "When",
      [
        "DURING_MOVEMENT",
        "AFTER_TRAINING",
        "NEXT_MORNING",
        "BETWEEN_SESSIONS",
        "UNSURE",
      ],
    ],
    [
      "trend",
      "Change / familiarity",
      [
        "NEW",
        "FAMILIAR_RESOLVING",
        "IMPROVING",
        "UNCHANGED",
        "WORSENING",
        "RECURRING",
        "RESOLVED",
      ],
    ],
    [
      "impact",
      "Effect on movement",
      ["NORMAL", "NOTICEABLE", "ALTERED_EXECUTION", "STOPPED"],
    ],
    [
      "warmup",
      "Warm-up response",
      ["NOT_TESTED", "SETTLES", "UNCHANGED", "WORSENS"],
    ],
    [
      "laterResponse",
      "Later / next-day response",
      ["UNKNOWN", "SETTLED", "UNCHANGED", "WORSE_LATER"],
    ],
    [
      "context",
      "Recent change (if known)",
      [
        "NONE_KNOWN",
        "NEW_EXERCISE",
        "RETURN_AFTER_BREAK",
        "ROM_OR_SETUP_CHANGE",
        "DOSE_CHANGE",
        "UNSURE",
      ],
    ],
  ];
  return (
    <section className="space-y-3 rounded-xl border border-slate-700 p-3">
      <input type="hidden" name={name} value={JSON.stringify(report)} />
      <h3 className="font-semibold text-slate-200">
        Local soreness or discomfort
      </h3>
      <p className="text-xs text-slate-400">
        Report what you feel; no tissue diagnosis needed. Leaving this
        unanswered means unknown. Only an explicit resolved update closes an
        existing issue.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          className={cls + " !w-auto"}
          type="button"
          onClick={() => change({ status: "UNKNOWN", entries: [] })}
        >
          Not reporting
        </button>
        <button
          className={cls + " !w-auto"}
          type="button"
          onClick={() => change({ status: "NOTHING_TO_REPORT", entries: [] })}
        >
          Nothing to report
        </button>
        <button
          className={cls + " !w-auto"}
          type="button"
          disabled={report.entries.length >= 20}
          onClick={() => add()}
        >
          Add location
        </button>
      </div>
      <p role="status" className="text-xs text-slate-400">
        {report.status === "UNKNOWN"
          ? "No report entered"
          : report.status === "NOTHING_TO_REPORT"
            ? "Nothing to report today; open issues remain unchanged"
            : `${report.entries.length} issue update(s)`}
      </p>
      {active
        .filter((a) => !report.entries.some((e) => e.issueId === a.issueId))
        .map((a) => (
          <button
            key={a.issueId}
            type="button"
            className={cls + " text-left"}
            disabled={report.entries.length >= 20}
            onClick={() => add(a)}
          >
            Update {label(a.side)} {label(a.location)} · last reported{" "}
            {a.observedAt.slice(0, 10)}
          </button>
        ))}
      {report.entries.map((entry, index) => (
        <div
          key={entry.issueId}
          className="space-y-3 rounded-xl border border-slate-800 p-3"
        >
          <div className="flex justify-between">
            <span className="text-sm text-slate-300">
              {label(entry.side)} {label(entry.location)}
            </span>
            <button
              type="button"
              className="text-xs text-orange-300"
              onClick={() => {
                const entries = report.entries.filter((_, i) => i !== index);
                change({
                  status: entries.length ? "REPORTED" : "UNKNOWN",
                  entries,
                });
              }}
            >
              Remove from this report
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {options.slice(0, 6).map(([key, title, values]) => (
              <label key={key} className="space-y-1 text-xs text-slate-400">
                {title}
                <select
                  className={cls}
                  value={String(entry[key])}
                  onChange={(e) => update(index, key, e.target.value)}
                >
                  {values.map((value) => (
                    <option key={value} value={value}>
                      {label(value)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <details className="rounded-xl border border-slate-800 p-2">
            <summary className="cursor-pointer text-xs text-slate-400">
              Optional: warm-up, later response and recent changes
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {options.slice(6).map(([key, title, values]) => (
                <label key={key} className="space-y-1 text-xs text-slate-400">
                  {title}
                  <select
                    className={cls}
                    value={String(entry[key])}
                    onChange={(e) => update(index, key, e.target.value)}
                  >
                    {values.map((value) => (
                      <option key={value} value={value}>
                        {label(value)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </details>
          <label className="block text-xs text-slate-400">
            Specific spot, provoking exercise/setup or other context
            <textarea
              className={cls}
              maxLength={500}
              rows={2}
              value={entry.note}
              onChange={(e) => update(index, "note", e.target.value)}
            />
          </label>
        </div>
      ))}
    </section>
  );
}
