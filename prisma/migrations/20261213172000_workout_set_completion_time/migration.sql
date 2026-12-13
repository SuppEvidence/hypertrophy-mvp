ALTER TABLE public.workout_sets
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP(3);
