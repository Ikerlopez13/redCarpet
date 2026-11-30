import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import Map, { Layer, Marker, Source, type MapRef } from 'react-map-gl/mapbox';
import 'mapbox-gl/dist/mapbox-gl.css';
import { BASE_STYLE_URL, applyStandardLook } from '../services/mapStyle';
import { Check, CirclePause, Clock3, LocateFixed, Navigation, ShieldCheck } from 'lucide-react';
import { getPublicJourney, type PublicJourney as Journey } from '../services/journeySharingService';

type Coordinate = [number, number];
const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;
const remainingRoute = (route: Coordinate[], current: Coordinate) => {
  if (route.length < 2) return route;
  let nearest = 0;
  let distance = Infinity;
  route.forEach(([lng, lat], index) => {
    const score = (lng - current[0]) ** 2 + (lat - current[1]) ** 2;
    if (score < distance) { distance = score; nearest = index; }
  });
  return [current, ...route.slice(nearest + 1)];
};
const JourneyMap = ({ journey }: { journey: Journey }) => {
  const mapRef = useRef<MapRef>(null);
  const current: Coordinate = [journey.current_lng, journey.current_lat];
  const destination: Coordinate = [journey.destination_lng, journey.destination_lat];
  const route = remainingRoute(Array.isArray(journey.route_geometry) ? journey.route_geometry : [], current);
  const hasRealRoute = route.length > 1;
  const routeColor = journey.route_type === 'safe' ? '#22c55e' : '#ff3131';
  const geojson: GeoJSON.Feature<GeoJSON.LineString> = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route } };
  const fitRoute = () => {
    const points = hasRealRoute ? route : [current, destination];
    const lngs = points.map(point => point[0]), lats = points.map(point => point[1]);
    mapRef.current?.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: { top: 130, bottom: 230, left: 45, right: 45 }, duration: 0, maxZoom: 16 });
  };
  const recenter = () => mapRef.current?.flyTo({ center: current, zoom: 16, duration: 650 });
  return <div className="relative size-full"><Map ref={mapRef} initialViewState={{ longitude: current[0], latitude: current[1], zoom: 15 }} mapboxAccessToken={MAPBOX_TOKEN} mapStyle={BASE_STYLE_URL} reuseMaps attributionControl={false} onLoad={e => { applyStandardLook(e.target, { night: true, buildings3d: false }); fitRoute(); }} style={{ width: '100%', height: '100%' }}>
    {hasRealRoute && <Source id="shared-route" type="geojson" data={geojson}><Layer id="shared-route-outline" type="line" paint={{ 'line-color': '#090909', 'line-width': 11, 'line-opacity': 0.8 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }}/><Layer id="shared-route-line" type="line" paint={{ 'line-color': routeColor, 'line-width': 7 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }}/></Source>}
    <Marker longitude={destination[0]} latitude={destination[1]}><div className="grid size-10 place-items-center rounded-full bg-white text-[#ff3131] shadow-xl"><ShieldCheck size={22}/></div></Marker>
    <Marker longitude={current[0]} latitude={current[1]}><div className="grid size-11 place-items-center rounded-full border-4 border-white bg-[#ff3131] shadow-[0_0_28px_rgba(255,49,49,.6)]"><Navigation size={20} fill="white"/></div></Marker>
  </Map><button type="button" onClick={recenter} aria-label="Centrar en la ubicación actual" className="absolute right-4 top-28 z-20 grid size-12 place-items-center rounded-full border border-white/15 bg-black/85 text-white shadow-2xl backdrop-blur-xl active:scale-95"><LocateFixed size={24}/></button></div>;
};

export const PublicJourney = () => {
  const { token = '' } = useParams();
  const [journey, setJourney] = useState<Journey | null>(null), [loading, setLoading] = useState(true), [failed, setFailed] = useState(false);
  useEffect(() => {
    let mounted = true;
    const refresh = async () => { try { const next = await getPublicJourney(token); if (mounted) { setJourney(next); setFailed(!next); setLoading(false); } } catch { if (mounted) { setFailed(true); setLoading(false); } } };
    void refresh(); const timer = window.setInterval(refresh, 4000);
    return () => { mounted = false; window.clearInterval(timer); };
  }, [token]);
  const etaLabel = useMemo(() => journey?.eta ? new Date(journey.eta).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '—', [journey?.eta]);
  if (loading) return <div className="grid min-h-[100dvh] place-items-center bg-[#070707]"><div className="size-10 animate-spin rounded-full border-2 border-red-500 border-t-transparent"/></div>;
  if (failed || !journey) return <div className="grid min-h-[100dvh] place-items-center bg-[#070707] px-8 text-center text-white"><div><ShieldCheck className="mx-auto mb-4 text-red-500" size={42}/><h1 className="text-2xl font-black">Este enlace ya no está disponible</h1><p className="mt-2 text-sm text-white/50">Por privacidad, los enlaces de trayecto caducan automáticamente.</p></div></div>;
  const arrived = journey.status === 'arrived';
  const updateAge = Date.now() - new Date(journey.updated_at).getTime();
  const explicitlyInterrupted = journey.status === 'cancelled' || journey.status === 'expired';
  const connectionPaused = journey.status === 'active' && updateAge > 30_000;
  const interrupted = explicitlyInterrupted || connectionPaused;
  return <main className="relative min-h-[100dvh] overflow-hidden bg-[#070707] text-white"><div className="absolute inset-0"><JourneyMap journey={journey}/></div>
    <header className="absolute left-4 right-4 top-[max(1rem,env(safe-area-inset-top))] rounded-3xl border border-white/10 bg-black/75 p-4 backdrop-blur-2xl"><div className="flex items-center gap-3"><img src="/logo.png" className="size-10 rounded-xl" alt="RedCarpet"/><div><p className="text-[10px] font-black uppercase tracking-[.2em] text-red-400">Trayecto compartido</p><h1 className="text-lg font-black">Acompañando a {journey.traveler_name}</h1></div></div></header>
    <section className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 right-4 rounded-[2rem] border border-white/10 bg-[#101012]/95 p-5 shadow-2xl backdrop-blur-2xl">
      {arrived ? (
        <div className="py-3 text-center"><div className="mx-auto mb-3 grid size-14 place-items-center rounded-full bg-emerald-500"><Check size={30}/></div><h2 className="text-2xl font-black">{journey.traveler_name} ha llegado</h2><p className="mt-1 text-sm text-white/50">Llegada confirmada cerca de {journey.destination_name}.</p><div className="mt-5 border-t border-white/10 pt-5"><p className="text-sm font-bold">¿Quieres saberlo siempre?</p><a href="https://apps.apple.com/app/id6755689618" className="mt-3 block rounded-2xl bg-[#ff3131] px-5 py-4 text-sm font-black">Crear mi círculo en RedCarpet</a></div></div>
      ) : interrupted ? (
        <div className="py-3 text-center"><div className="mx-auto mb-3 grid size-14 place-items-center rounded-full bg-amber-500/20 text-amber-400"><CirclePause size={30}/></div><h2 className="text-2xl font-black">{explicitlyInterrupted ? 'Trayecto interrumpido' : 'Actualización pausada'}</h2><p className="mt-2 text-sm leading-relaxed text-white/55">{explicitlyInterrupted ? `${journey.traveler_name} ha dejado de compartir este trayecto.` : `Hace un momento que no recibimos la ubicación de ${journey.traveler_name}. Puede haber cerrado la app o perdido la conexión.`}</p><p className="mt-3 text-xs font-bold text-amber-400/80">Esto no confirma que haya llegado al destino.</p></div>
      ) : (
        <><div className="flex items-center justify-between"><div><p className="text-xs text-white/40">Destino</p><p className="max-w-[230px] truncate text-lg font-black">{journey.destination_name}</p></div><div className="text-right"><p className="flex items-center justify-end gap-1 text-xs text-white/40"><Clock3 size={13}/> Llegada estimada</p><p className="text-2xl font-black text-red-400">{etaLabel}</p></div></div><div className="mt-4 flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-400"><span className="size-2 animate-pulse rounded-full bg-emerald-400"/> Ubicación y recorrido actualizándose en directo</div></>
      )}
    </section>
  </main>;
};
