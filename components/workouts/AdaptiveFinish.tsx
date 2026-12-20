"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { acceptAdaptiveFinish, reviewAdaptiveFinish } from "@/lib/server/adaptive-finish";
import { WORKOUT_SET_COMPLETION_EVENT } from "./ExerciseCollapseCard";
import { flushWorkoutSetSaves } from "./useSetAutosave";

type SetState = { id: string; isCompleted: boolean };
type Result = Awaited<ReturnType<typeof reviewAdaptiveFinish>>;

export function AdaptiveFinish({ sessionId, initialSets }: { sessionId: string; initialSets: SetState[] }) {
  const router = useRouter();
  const [updates, setUpdates] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<Result | null>(null);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  useEffect(() => {
    const receive = (event: Event) => {
      const row = (event as CustomEvent<SetState>).detail;
      setUpdates(old => ({ ...old, [row.id]: row.isCompleted }));
      setResult(null);
    };
    window.addEventListener(WORKOUT_SET_COMPLETION_EVENT, receive);
    return () => window.removeEventListener(WORKOUT_SET_COMPLETION_EVENT, receive);
  }, []);
  if (!initialSets.length || !initialSets.every(row => updates[row.id] ?? row.isCompleted)) return null;
  return <div className="space-y-2 rounded-xl border border-slate-800 p-3 text-sm text-slate-300">
    <p className="font-semibold text-slate-100">Planned sets complete</p>
    <p className="text-xs text-slate-400">Finish as planned, or check if a distinct exercise fits the time and would improve the week.</p>
    <Button type="button" variant="ghost" disabled={pending} onClick={() => start(async () => {
      setMessage("");
      setResult(null);
      try {
        if (!await flushWorkoutSetSaves()) return setMessage("A set failed to save. Check the logger and try again.");
        setResult(await reviewAdaptiveFinish(sessionId));
      } catch {
        setMessage("Couldn’t check for an adjustment. You can still finish as planned.");
      }
    })}>{pending ? "Checking…" : "Check remaining time"}</Button>
    {result && !result.options.length ? <div role="status" className="text-xs">
      <p className="font-medium">Finish as planned</p>
      <p className="mt-1 text-slate-400">{result.reason}</p>
    </div> : null}
    {result?.options.length ? <p className="text-xs">{result.minutesLeft} minutes left in this session.</p> : null}
    {result?.options.map(option => <div key={option.kind} className="space-y-1 rounded-lg border border-slate-700 p-2">
      <p className="font-medium">{option.kind === "MOVE" ? "Move planned work" : "Trial extra volume"} · {option.name}</p>
      <p className="text-xs">{option.setTypeIds.length} {option.setTypeIds.length === 1 ? "set" : "sets"} · about {option.minutes} minutes{option.kind === "MOVE" ? ` · from ${option.from}` : ""}</p>
      <p className="text-xs">{option.reason}</p>
      {option.kind === "MOVE" ? <p className="text-xs text-slate-400">Only sets you mark Done and save with Finish workout come off the later session.</p>
        : <p className="text-xs text-slate-400">Review performance and local recovery at the next exposure. Your future target stays the same.</p>}
      <Button type="button" variant="secondary" disabled={pending} onClick={() => start(async () => {
        setMessage("");
        try {
          if (!await flushWorkoutSetSaves()) return setMessage("A set failed to save. Check the logger and try again.");
          const saved = await acceptAdaptiveFinish(sessionId, option);
          if (!saved.ok) return setMessage(saved.error ?? "That option is no longer available.");
          setResult(null);
          router.refresh();
        } catch {
          setMessage("Couldn’t add the exercise. Check the logger before trying again.");
        }
      })}>{option.release ? "Move sets and free the later day if completed" : option.kind === "MOVE" ? "Move sets into this workout" : option.setTypeIds.length === 1 ? "Add one trial set" : "Add two trial sets"}</Button>
    </div>)}
    {message ? <p role="status" className="text-xs text-amber-200">{message}</p> : null}
  </div>;
}
