ALTER TABLE public.shared_journeys
  ADD COLUMN IF NOT EXISTS route_geometry jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.shared_journeys
  ADD COLUMN IF NOT EXISTS route_type text NOT NULL DEFAULT 'safe';

-- Solo dos tipos de ruta: 'safe' (Inteligente) y 'fast' (Rápida). Se recrea el
-- CHECK de forma explícita para que quede correcto también en BDs donde la
-- columna ya existía con el constraint antiguo que incluía 'balanced'.
ALTER TABLE public.shared_journeys
  DROP CONSTRAINT IF EXISTS shared_journeys_route_type_check;
ALTER TABLE public.shared_journeys
  ADD CONSTRAINT shared_journeys_route_type_check CHECK (route_type IN ('safe', 'fast'));

DROP FUNCTION IF EXISTS public.get_shared_journey(uuid);

CREATE FUNCTION public.get_shared_journey(p_token uuid)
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
  updated_at timestamptz,
  route_geometry jsonb,
  route_type text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT traveler_name, destination_name, destination_lat, destination_lng,
         current_lat, current_lng, eta,
         CASE WHEN expires_at <= now() AND status = 'active' THEN 'expired' ELSE status END,
         started_at, arrived_at, updated_at, route_geometry, route_type
  FROM public.shared_journeys
  WHERE token = p_token
    AND (expires_at > now() OR status = 'arrived')
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_shared_journey(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_journey(uuid) TO anon, authenticated;
