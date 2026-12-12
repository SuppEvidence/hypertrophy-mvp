"use client";

import { useEffect, useState, type ReactNode } from "react";

type Option = { id: string; name: string };
type Result = { options: Option[]; hasMore: boolean };

export function WorkoutExercisePicker({ label, movement, current, action, children }: {
  label: string;
  movement?: string;
  current?: Option;
  action: (formData: FormData) => void | Promise<void>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(current?.id ?? "");
  const [loaded, setLoaded] = useState<{ key: string; result: Result } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const key = new URLSearchParams({ ...(movement ? { movement } : {}), q: query.trim() }).toString();
  const result = loaded?.key === key ? loaded.result : undefined;
  const selectedIsVisible = selected === current?.id || result?.options.some(option => option.id === selected);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/workout-exercise-options?${key}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Search unavailable");
        const result: Result = await response.json();
        if (controller.signal.aborted) return;
        setLoaded({ key, result });
      } catch {
        if (!controller.signal.aborted) setFailed(key);
      }
    }, query.trim() ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, key, query, retry]);

  return <details className="rounded-xl border border-slate-800 p-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-medium text-slate-400">{label}</summary>
    {open && <form action={action} className="mt-3 space-y-3">
      <label className="block space-y-1 text-xs text-slate-400">
        <span>Search {movement ? "compatible exercises" : "exercise library"}</span>
        <input type="search" value={query} maxLength={80}
          onChange={event => { setQuery(event.target.value); setSelected(current?.id ?? ""); setFailed(null); }}
          className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-slate-100" />
      </label>
      <label className="block space-y-1 text-xs text-slate-400">
        <span>Exercise</span>
        <select name="exerciseId" value={selectedIsVisible ? selected : ""} required onChange={event => setSelected(event.target.value)}
          className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-slate-100">
          {current ? <option value={current.id}>{current.name} · current</option> : <option value="">Select an exercise</option>}
          {result?.options.filter(option => option.id !== current?.id).map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select>
      </label>
      <p role="status" className="text-xs text-slate-400">
        {failed === key ? <>Could not load exercises.{" "}<button type="button" className="underline" onClick={() => { setFailed(null); setRetry(value => value + 1); }}>Retry</button></>
          : !result ? "Loading exercises…" : result.hasMore ? "Showing the first 40 matches. Search to narrow the list."
          : !result.options.length ? "No matching exercises." : null}
      </p>
      {children}
    </form>}
  </details>;
}
