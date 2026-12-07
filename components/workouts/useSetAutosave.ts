"use client";
import { useEffect, useRef } from "react";

type Flush = () => Promise<boolean>;
const pending = new Map<string, Flush>();

export async function flushWorkoutSetSaves() {
  // A new edit can arrive while a request is in flight.
  while (pending.size) {
    const results = await Promise.all([...pending.values()].map((flush) => flush()));
    if (results.some((ok) => !ok)) return false;
  }
  return true;
}

export function useSetAutosave<T>(id: string, value: T, delay: number, save: (value: T) => Promise<boolean>, onDirty: () => void) {
  const previous = useRef({ id, value });
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const handlers = useRef({ save, onDirty });
  useEffect(() => { handlers.current = { save, onDirty }; }, [save, onDirty]);
  useEffect(() => {
    const old = previous.current;
    previous.current = { id, value };
    if (old.id !== id || Object.is(old.value, value)) return;
    handlers.current.onDirty();
    let task: Promise<boolean> | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const flush: Flush = () => {
      clearTimeout(timer);
      task ??= queue.current.then(() => handlers.current.save(value)).catch(() => false).then((ok) => {
        if (ok && pending.get(id) === flush) pending.delete(id);
        if (!ok) task = undefined;
        return ok;
      });
      queue.current = task;
      return task;
    };
    timer = setTimeout(() => { void flush(); }, delay);
    pending.set(id, flush);
    return () => {
      clearTimeout(timer);
      if (pending.get(id) === flush) pending.delete(id);
    };
  }, [id, value, delay]);
}
