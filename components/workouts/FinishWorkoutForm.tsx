"use client";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { finishWorkout } from "@/lib/server/workouts";
import { flushWorkoutSetSaves } from "./useSetAutosave";

export function FinishWorkoutForm({ sessionId }: { sessionId: string }) {
  const [message, setMessage] = useState("");
  return <form className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-3" action={async (data) => {
    setMessage("");
    if (!await flushWorkoutSetSaves()) {
      setMessage("A set could not be saved. Check the set entries and try finishing again.");
      return;
    }
    await finishWorkout(sessionId, data);
  }}>
    <Field label="Session notes" name="notes" placeholder="Optional" />
    {message && <p role="alert" className="text-sm text-red-200">{message}</p>}
    <Button className="w-full">Finish workout</Button>
  </form>;
}
