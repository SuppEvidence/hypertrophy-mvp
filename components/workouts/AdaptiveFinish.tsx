"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { FinishChoice } from "@/lib/coaching/adaptive-finish";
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
  const [patternId, setPatternId] = useState("");
  const [exerciseId, setExerciseId] = useState("");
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
  const suggested = result?.patterns[0];
  const pattern = result?.patterns.find(row => row.id === patternId) ?? suggested;
  const exercise = pattern?.exercises.find(row => row.exerciseId === exerciseId);
  const move = result?.move;
  const hasOptions = Boolean(move || pattern);
  const setLabel = (min: number, max = min) => min === max ? `${min} ${min === 1 ? "set" : "sets"}` : `${min}–${max} sets`;
  const accept = (choice: FinishChoice) => start(async () => {
    setMessage("");
    try {
      if (!await flushWorkoutSetSaves()) return setMessage("A set failed to save. Check the logger and try again.");
      const saved = await acceptAdaptiveFinish(sessionId, choice);
      if (!saved.ok) {
        setResult(null);
        return setMessage(saved.error ?? "That option is no longer available.");
      }
      setResult(null);
      router.refresh();
    } catch {
      setMessage("Couldn’t add the exercise. Check the logger before trying again.");
    }
  });
  return <div className="space-y-2 rounded-xl border border-slate-800 p-3 text-sm text-slate-300">
    <p className="font-semibold text-slate-100">Planned sets complete</p>
    <p className="text-xs text-slate-400">Finish as planned, or check if there’s room to move work or add a short trial.</p>
    <Button type="button" variant="ghost" disabled={pending} onClick={() => start(async () => {
      setMessage("");
      setResult(null);
      setPatternId("");
      setExerciseId("");
      try {
        if (!await flushWorkoutSetSaves()) return setMessage("A set failed to save. Check the logger and try again.");
        setResult(await reviewAdaptiveFinish(sessionId));
      } catch {
        setMessage("Couldn’t check for an adjustment. You can still finish as planned.");
      }
    })}>{pending ? "Checking…" : "Check remaining time"}</Button>
    {result && !hasOptions ? <div role="status" className="text-xs">
      <p className="font-medium">Finish as planned</p>
      <p className="mt-1 text-slate-400">{result.reason}</p>
    </div> : null}
    {hasOptions ? <p className="text-xs">{result?.minutesLeft} minutes left in this session.</p> : null}
    {move ? <div className="space-y-1 rounded-lg border border-slate-700 p-2">
      <p className="font-medium">Move planned work · {move.name}</p>
      <p className="text-xs">{setLabel(move.setTypeIds.length)} · about {move.minutes} minutes · from {move.from}</p>
      <p className="text-xs">{move.reason}</p>
      <p className="text-xs text-slate-400">Only sets you mark Done and save with Finish workout come off the later session.</p>
      <Button type="button" variant="secondary" disabled={pending} onClick={() => accept(move)}>
        {move.release ? "Move sets and free the later day if completed" : "Move sets into this workout"}
      </Button>
    </div> : null}
    {pattern && suggested ? <div className="space-y-2 rounded-lg border border-slate-700 p-2">
      <p className="font-medium">Trial extra volume</p>
      <p className="text-xs">Suggested: {suggested.muscleName} · {suggested.name} · {setLabel(suggested.minSets, suggested.maxSets)}</p>
      <label className="block space-y-1 text-xs">
        <span>Movement pattern</span>
        <select className="block w-full rounded-md border border-slate-700 bg-slate-950 p-2 text-sm" disabled={pending}
          value={pattern.id} onChange={event => { setPatternId(event.target.value); setExerciseId(""); }}>
          {result?.patterns.map(row => <option key={row.id} value={row.id}>{row.muscleName} · {row.name} · {setLabel(row.minSets, row.maxSets)}</option>)}
        </select>
      </label>
      <label className="block space-y-1 text-xs">
        <span>Exercise</span>
        <select className="block w-full rounded-md border border-slate-700 bg-slate-950 p-2 text-sm" disabled={pending}
          value={exercise?.exerciseId ?? ""} onChange={event => setExerciseId(event.target.value)}>
          <option value="">Choose an exercise</option>
          {pattern.exercises.map(row => <option key={row.exerciseId} value={row.exerciseId}>{row.name} · {setLabel(row.setTypeIds.length)}</option>)}
        </select>
      </label>
      {exercise ? <>
        <p className="text-xs">{setLabel(exercise.setTypeIds.length)} · about {exercise.minutes} minutes</p>
        <p className="text-xs">{exercise.reason}</p>
        <Button type="button" variant="secondary" disabled={pending} onClick={() => accept(exercise)}>
          {exercise.setTypeIds.length === 1 ? "Add one trial set" : "Add two trial sets"}
        </Button>
      </> : null}
    </div> : null}
    {message ? <p role="status" className="text-xs text-amber-200">{message}</p> : null}
  </div>;
}
