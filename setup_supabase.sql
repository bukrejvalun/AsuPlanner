-- Запусти этот скрипт в Supabase -> SQL Editor -> New query.
CREATE TABLE IF NOT EXISTS public.planner_data (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.planner_data ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.planner_data TO authenticated;

DROP POLICY IF EXISTS "Users can read own planner data" ON public.planner_data;
CREATE POLICY "Users can read own planner data"
ON public.planner_data FOR SELECT TO authenticated
USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own planner data" ON public.planner_data;
CREATE POLICY "Users can insert own planner data"
ON public.planner_data FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own planner data" ON public.planner_data;
CREATE POLICY "Users can update own planner data"
ON public.planner_data FOR UPDATE TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);
