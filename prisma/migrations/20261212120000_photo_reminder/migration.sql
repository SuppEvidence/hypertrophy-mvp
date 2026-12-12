ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS physique_reminder_on DATE,
  ADD COLUMN IF NOT EXISTS physique_reminder_anchor DATE;
