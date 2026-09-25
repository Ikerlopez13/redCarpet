-- Public, token-scoped journey sharing. A viewer never receives the user id or
-- location history; only the current snapshot needed to accompany a journey.
CREATE TABLE IF NOT EXISTS public.shared_journeys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  traveler_name text NOT NULL,
  destination_name text NOT NULL,
  destination_lat double precision NOT NULL,
  destination_lng double precision NOT NULL,
  current_lat double precision NOT NULL,
  current_lng double precision NOT NULL,
  eta timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'arrived', 'cancelled', 'expired')),
  started_at timestamptz NOT NULL DEFAULT now(),
  arrived_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '12 hours')
);

CREATE INDEX IF NOT EXISTS shared_journeys_owner_idx ON public.shared_journeys(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS shared_journeys_token_idx ON public.shared_journeys(token);
ALTER TABLE public.shared_journeys ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.shared_journeys TO authenticated;

CREATE POLICY "Owners create shared journeys" ON public.shared_journeys
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Owners view shared journeys" ON public.shared_journeys
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Owners update shared journeys" ON public.shared_journeys
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.get_shared_journey(p_token uuid)
RETURNS TABLE (
  traveler_name text,
  destination_name text,
  destination_lat double precision,
  destination_lng double precision,
  current_lat double precision,
  current_lng double precision,
  eta timestamptz,
  status text,
  started_at timestamptz,
  arrived_at timestamptz,
  updated_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT traveler_name, destination_name, destination_lat, destination_lng,
         current_lat, current_lng, eta,
         CASE WHEN expires_at <= now() AND status = 'active' THEN 'expired' ELSE status END,
         started_at, arrived_at, updated_at
  FROM public.shared_journeys
  WHERE token = p_token
    AND (expires_at > now() OR status = 'arrived')
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_shared_journey(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_journey(uuid) TO anon, authenticated;
