"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { circumferenceSeries, summarizeCircumferenceSeries } from "@/lib/coaching/circumference-trends";
import { reviewCircumference } from "@/lib/server/circumference-trends";
import { editSavedMeasurements } from "@/lib/server/metrics";

type Data = Awaited<ReturnType<typeof import("@/lib/server/circumference-trends").getCircumferenceTrends>>;
type Point = ReturnType<typeof circumferenceSeries>[number];
const dateLabel = (date: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
  .format(new Date(date));
const labels = { UP: "Trending up", DOWN: "Trending down", UNCLEAR: "No clear direction", TOO_FEW: "Too early to establish a trend", REVIEW: "Review flagged readings before interpreting the trend" };

export function CircumferenceTrends({ data }: { data: Data }) {
  const router = useRouter();
  const [field, setField] = useState(data.series.find(s => s.points.length)?.field ?? "chest");
  const [scope, setScope] = useState("history");
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const selectedSeries = data.series.find(s => s.field === field);
  const all = selectedSeries?.points ?? [];
  const blockStart = data.blockStart;
  const baseline = all.find(point => point.id === selectedSeries?.baselineId);
  const block = blockStart ? all.filter(point => point.date >= (baseline?.date ?? blockStart)) : [];
  const points = scope === "block" && data.blockStart ? block : all;
  const summary = summarizeCircumferenceSeries(points);
  const blockSummary = summarizeCircumferenceSeries(block);
  const delta = (n: number | null) => n === null ? "—" : `${n > 0 ? "+" : ""}${n} mm`;
  const valid = points.filter(p => p.review !== "EXCLUDED");
  const scale = valid.length ? valid : points;
  const min = Math.min(...scale.map(p => p.mm)), max = Math.max(...scale.map(p => p.mm));
  const first = Date.parse(points[0]?.date), last = Date.parse(points.at(-1)?.date ?? "");
  const x = (p: Point) => first === last ? 160 : 10 + 300 * (Date.parse(p.date) - first) / (last - first);
  const y = (p: Point) => max === min ? p.mm === min ? 50 : p.mm > max ? 8 : 92 :
    Math.max(8, Math.min(92, 82 - 64 * (p.mm - min) / (max - min)));
  const update = (operation: () => Promise<{ ok: boolean; message: string }>) => start(async () => {
    setMessage("");
    try {
      const result = await operation();
      setMessage(result.message);
      if (result.ok) { setEditing(null); router.refresh(); }
    } catch { setMessage("Couldn’t save the change. Try again."); }
  });
  return <Card>
    <h2 className="text-sm font-semibold text-slate-100">Circumference trends</h2>
    <p className="mt-1 text-sm text-slate-400">From saved check-ins. Flags ask you to review a reading; only exclusions remove values from trends and coaching.</p>
    {!data.series.some(s => s.points.length) ? <p className="mt-3 text-sm text-slate-400">No circumference check-ins saved yet.</p> : <>
      <div className="mt-3 flex flex-wrap gap-3">
        <label className="grid gap-1 text-xs text-slate-300">Measurement
          <select className="rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm capitalize" value={field} onChange={event => {
            const selected = data.series.find(s => s.field === event.target.value);
            if (selected) { setField(selected.field); setEditing(null); setMessage(""); }
          }}>{data.series.map(s => <option key={s.field} value={s.field}>{s.field[0].toUpperCase() + s.field.slice(1)}</option>)}</select>
        </label>
        {data.blockStart ? <label className="grid gap-1 text-xs text-slate-300">Date range
          <select className="rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm" value={scope} onChange={event => { setScope(event.target.value); setEditing(null); }}>
            <option value="history">All check-ins</option><option value="block">Current block</option>
          </select>
        </label> : null}
      </div>
      {points.length ? <>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
          <span>{summary.count} included check-in {summary.count === 1 ? "day" : "days"} · {labels[summary.direction]}</span>
          <span>Measured change: {delta(summary.delta)}</span>
          {data.blockStart && scope !== "block" ? <span>Current block: {delta(blockSummary.delta)}</span> : null}
        </div>
        <svg viewBox="0 0 320 100" className="mt-2 h-28 w-full rounded-lg bg-slate-950/60" preserveAspectRatio="none" role="img"
          aria-label={`${field} circumference by check-in date; hollow points are excluded`}>
          <polyline fill="none" stroke="#94a3b8" vectorEffect="non-scaling-stroke" strokeWidth="1.5" points={valid.map(p => `${x(p)},${y(p)}`).join(" ")} />
          {points.map(p => <circle key={p.id} cx={x(p)} cy={y(p)} r="3" vectorEffect="non-scaling-stroke"
            stroke={p.flag ? "#fbbf24" : "#cbd5e1"} fill={p.review === "EXCLUDED" ? "#020617" : p.flag ? "#fbbf24" : "#cbd5e1"}>
            <title>{dateLabel(p.date)} · {p.mm} mm{p.review === "EXCLUDED" ? " · Excluded" : ""}</title>
          </circle>)}
        </svg>
        <p className="flex justify-between gap-2 text-xs text-slate-400"><span>{dateLabel(points[0].date)}</span><span>{dateLabel(points.at(-1)!.date)}</span></p>
        <details className="mt-3 rounded-lg border border-slate-800 p-2">
          <summary className="cursor-pointer text-sm text-slate-200">Review readings{points.some(p => p.flag) ? ` · ${points.filter(p => p.flag).length} flagged` : ""}</summary>
          <ul className="mt-2 divide-y divide-slate-800">
            {[...points].reverse().map(p => <li key={p.id} className="py-2 text-xs">
              <p className="font-medium text-slate-200">{dateLabel(p.date)} · {p.mm} mm</p>
              {p.flag || p.review ? <p className="mt-1 text-amber-200">{p.review === "EXCLUDED" ? "Excluded from trend and coaching" : p.review === "VERIFIED" ? "Confirmed" :
                p.flag === "SPIKE" ? "Isolated jump or drop; check tape placement" : "Latest change is provisional; remeasure at the next check-in"}</p> : null}
              {editing === p.id ? <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={event => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                update(() => editSavedMeasurements(p.id, { ok: false, message: "" }, data));
              }}>
                <label className="grid gap-1">Corrected measurement (mm)
                  <input required type="number" name={field} min="0.01" max="99999.99" step="0.01" defaultValue={p.mm}
                    className="w-32 rounded border border-slate-700 bg-slate-950 p-2 text-sm" />
                </label>
                <button disabled={pending} className="p-2 text-orange-200">Save</button>
                <button type="button" disabled={pending} className="p-2" onClick={() => setEditing(null)}>Cancel</button>
              </form> : <div className="mt-2 flex flex-wrap gap-3 text-orange-200">
                <button type="button" disabled={pending} onClick={() => setEditing(p.id)}>Correct value</button>
                <button type="button" disabled={pending} onClick={() => update(() => reviewCircumference({ id: p.id, field, mm: p.mm,
                  review: p.review === "EXCLUDED" ? "RESET" : "EXCLUDED" }))}>{p.review === "EXCLUDED" ? "Restore reading" : "Exclude reading"}</button>
                {p.flag ? <button type="button" disabled={pending} onClick={() => update(() => reviewCircumference({ id: p.id, field, mm: p.mm, review: "VERIFIED" }))}>Confirm reading</button> : null}
              </div>}
            </li>)}
          </ul>
        </details>
      </> : <p className="mt-3 text-sm text-slate-400">No readings in this view.</p>}
    </>}
    {message ? <p role="status" className="mt-2 text-sm text-slate-300">{message}</p> : null}
  </Card>;
}
