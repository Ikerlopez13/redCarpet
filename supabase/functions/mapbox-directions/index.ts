// Proxy autenticado para Mapbox Directions (rutas). Reenvía la petición TAL CUAL
// (perfil, coords, alternatives, steps, geometry) → la geometría y los tiempos son
// idénticos a los de Mapbox. Aporta: JWT obligatorio, rate limit por usuario y
// TOPE GLOBAL mensual (protege coste/rate de la cuenta Mapbox a gran escala).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const MAPBOX_TOKEN = Deno.env.get('MAPBOX_TOKEN') ?? '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const PER_MINUTE = 30;         // por usuario (una búsqueda de rutas = ~5 llamadas)
const PER_MONTH = 4000;        // por usuario
const GLOBAL_MONTH_CAP = 250000; // tope global mensual (~$0.5/1k → coste acotado)

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
  try {
    if (!MAPBOX_TOKEN) return json({ error: 'server_misconfigured' }, 503);
    const authHeader = req.headers.get('Authorization') ?? '';
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE);
    const { data: userData } = await admin.auth.getUser(authHeader.replace('Bearer ', ''));
    const user = userData?.user;
    if (!user) return json({ error: 'unauthorized' }, 401);

    const b = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    const profile = String(b.profile ?? 'walking').replace(/[^a-z-]/g, '');
    const coords = String(b.coords ?? ''); // "lng,lat;lng,lat[;...]"
    const alternatives = b.alternatives ? 'true' : 'false';
    if (!/^[-0-9.,;]+$/.test(coords) || coords.length < 5) return json({ error: 'bad_coords' }, 400);

    const gateRes = await admin.rpc('mapbox_directions_gate', {
      p_user: user.id, p_per_minute: PER_MINUTE, p_per_month: PER_MONTH, p_global_cap: GLOBAL_MONTH_CAP,
    });
    if (gateRes.error) return json({ error: 'gate_error', detail: gateRes.error.message }, 500);
    if (gateRes.data === 'rate_limited') return json({ error: 'rate_limited' }, 429);
    if (gateRes.data === 'budget_blocked') return json({ error: 'budget_blocked' }, 503);

    const params = new URLSearchParams({
      access_token: MAPBOX_TOKEN,
      geometries: 'geojson',
      steps: 'true',
      overview: 'full',
      alternatives,
      language: String(b.language ?? 'es'),
    });

    // A pie: preferir caminos PEATONALES (walkways / senderos de parques) frente a
    // rodear manzanas por la calzada. Esto hace que la ruta corte por sitios como
    // los diagonales de un parque en vez de hacer "escalones" alrededor. Solo
    // aplica al perfil walking (Mapbox ignora estos parámetros en otros perfiles).
    // walkway_bias 1 = fuerte preferencia por peatonal; alley_bias 0 = neutro.
    if (profile === 'walking') {
      params.set('walkway_bias', '1');
      params.set('alley_bias', '0');
    }

    const url = `https://api.mapbox.com/directions/v5/mapbox/${profile}/${coords}?` + params;
    const r = await fetch(url);
    if (!r.ok) return json({ error: 'mapbox_error', status: r.status }, 502);
    return json(await r.json());
  } catch (e) {
    return json({ error: 'internal', detail: String(e) }, 500);
  }
});
