import { setNativeNavigationTracking } from '../services/nativeBackgroundLocation';
import { ProgressPanel } from '../components/ProgressPanel';
import { beginRoute, completeRoute, type RouteCompletion } from '../services/progressService';
import { recordRoute as recordGreenRoute } from '../services/greenService';
import { BusinessMarkers } from '../components/map/BusinessMarkers';
import { BusinessDetailModal, type BusinessListing } from '../components/map/BusinessDetailModal';
import { calculateRouteWithStops, type RouteStop } from '../services/routeStopsService';
import { ROUTE_TYPES, isRouteType, type RouteType } from '../config/routeTypes';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Geolocation } from '../services/consentedGeolocation';
import { useTranslation } from 'react-i18next';

import Map, { Marker } from 'react-map-gl/mapbox';
import 'mapbox-gl/dist/mapbox-gl.css';
import { RouteLine } from '../components/map/RouteLine';
import { BASE_STYLE_URL, applyStandardLook } from '../services/mapStyle';
import { IncidenceZones } from '../components/map/IncidenceZone';
import { AuthorityAlerts } from '../components/map/AuthorityAlerts';
import { getRoute, getAlternativeRoutes, formatDuration, formatDistance, type RouteStep } from '../services/directionsService';
import { ReportDangerModal } from '../components/safety/ReportDangerModal';
import { useAuth } from '../contexts/AuthContext';
import { createJourneyShare, finishJourneyShare, updateJourneyShare, type ActiveJourneyShare } from '../services/journeySharingService';
import { supabase } from '../services/supabaseClient';

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;

// Icons for maneuvers
const getManeuverIcon = (type: string, modifier?: string): string => {
    if (type.includes('arrive')) return 'flag';
    if (type.includes('depart')) return 'trip_origin';
    if (type.includes('turn')) {
        if (modifier?.includes('left')) return 'turn_left';
        if (modifier?.includes('right')) return 'turn_right';
        if (modifier?.includes('slight left')) return 'turn_slight_left';
        if (modifier?.includes('slight right')) return 'turn_slight_right';
        if (modifier?.includes('sharp left')) return 'turn_sharp_left';
        if (modifier?.includes('sharp right')) return 'turn_sharp_right';
        return 'straight';
    }
    if (type.includes('roundabout')) return 'roundabout_right';
    if (type.includes('continue')) return 'straight';
    if (type.includes('merge')) return 'merge';
    if (type.includes('fork')) return 'fork_right';
    return 'straight';
};

interface PrecomputedRoute {
    geometry?: [number, number][];
    steps?: RouteStep[];
    duration?: number;
    distance?: number;
}

interface NavigationViewProps {
    origin: { lat: number; lng: number };
    destination: { lat: number; lng: number };
    destinationName: string;
    transportMode: 'walking' | 'cycling' | 'driving';
    routeType: RouteType;
    precomputed?: PrecomputedRoute;
    onClose: () => void;
}

export const NavigationView: React.FC<NavigationViewProps> = ({
    origin,
    destination,
    destinationName,
    transportMode,
    routeType,
    precomputed,
    onClose
}) => {
    const { t, i18n } = useTranslation();
    const { user } = useAuth();
    const [selectedBusiness, setSelectedBusiness] = useState<BusinessListing | null>(null);
    const [addingStop, setAddingStop] = useState(false);
    const [stopError, setStopError] = useState('');
    useEffect(() => {
        void setNativeNavigationTracking(true);
        return () => { void setNativeNavigationTracking(false); };
    }, []);
    const navigationStartedAt = useRef(Date.now());
    const autoArrivalAttempted = useRef(false);
    const rewardSession = useRef(crypto.randomUUID());
    const rewardStart = useRef<Promise<void> | null>(null);
    const rewardDistance = useRef(0);
    const latestFix = useRef<{ at: number; accuracy: number } | null>(null);
    const [completion, setCompletion] = useState<RouteCompletion | null>(null);
    const [finishError, setFinishError] = useState(false);
    const [finishing, setFinishing] = useState(false);
    const finishingRef = useRef(false);
    const mounted = useRef(true);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    const pendingStops = useRef<RouteStop[]>([]);
    const addingStopRef = useRef(false);
    const [steps, setSteps] = useState<RouteStep[]>([]);
    const [currentStepIndex, setCurrentStepIndex] = useState(0);
    const [routeGeometry, setRouteGeometry] = useState<[number, number][] | null>(null);
    const [totalDuration, setTotalDuration] = useState(0);
    const [totalDistance, setTotalDistance] = useState(0);
    const [isLoading, setIsLoading] = useState(true);
    const [eta, setEta] = useState('');
    const [showReportDangerModal, setShowReportDangerModal] = useState(false);
    const [viewState, setViewState] = useState({
        latitude: origin.lat,
        longitude: origin.lng,
        zoom: 18,
        bearing: 0,
        pitch: 60
    });
    const [userLocation, setUserLocation] = useState({ lat: origin.lat, lng: origin.lng });
    const [distanceToNext, setDistanceToNext] = useState<number | null>(null);
    const [heading, setHeading] = useState(0);
    const [journeyShare, setJourneyShare] = useState<ActiveJourneyShare | null>(null);
    const [isSharingJourney, setIsSharingJourney] = useState(false);
    const [incidenceZones, setIncidenceZones] = useState<any[]>([]);
    const lastShareUpdateRef = useRef(0);
    const stepsRef = useRef<RouteStep[]>([]);
    const stepIdxRef = useRef(0);
    useEffect(() => { stepsRef.current = steps; }, [steps]);
    useEffect(() => { stepIdxRef.current = currentStepIndex; }, [currentStepIndex]);

    // Las mismas incidencias activas del mapa principal, limitadas al corredor
    // del trayecto. Realtime evita que una alerta nueva o resuelta se quede
    // desactualizada mientras el usuario navega.
    useEffect(() => {
        let cancelled = false;
        const coordinates = routeGeometry?.length
            ? routeGeometry
            : [[origin.lng, origin.lat], [destination.lng, destination.lat]] as [number, number][];
        const lngs = coordinates.map(point => point[0]);
        const lats = coordinates.map(point => point[1]);
        const margin = 0.025;

        const loadIncidences = async () => {
            const { data, error } = await supabase
                .from('danger_zones')
                .select('id, lat, lng, radius, type, description, expires_at')
                .gte('lng', Math.min(...lngs) - margin)
                .lte('lng', Math.max(...lngs) + margin)
                .gte('lat', Math.min(...lats) - margin)
                .lte('lat', Math.max(...lats) + margin)
                .or(`expires_at.gte.${new Date().toISOString()},expires_at.is.null`);
            if (cancelled) return;
            if (error) {
                console.warn('[Navigation] Could not load danger zones:', error);
                return;
            }
            setIncidenceZones((data || []).map((zone: any) => ({
                id: zone.id,
                lat: zone.lat,
                lng: zone.lng,
                radius: zone.radius || 30,
                title: zone.description?.split(' - ')[0] || zone.type || 'Incidencia',
                description: zone.description || '',
                type: zone.type,
            })));
        };

        void loadIncidences();
        const refresh = window.setInterval(loadIncidences, 45_000);
        const channel = supabase.channel(`navigation-danger-zones-${Date.now()}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'danger_zones' }, loadIncidences)
            .subscribe();
        return () => {
            cancelled = true;
            window.clearInterval(refresh);
            void supabase.removeChannel(channel);
        };
    }, [origin.lat, origin.lng, destination.lat, destination.lng, routeGeometry]);

    // Distancia en metros entre dos coordenadas (Haversine).
    const metersBetween = (aLat: number, aLng: number, bLat: number, bLng: number) => {
        const R = 6371e3;
        const p1 = (aLat * Math.PI) / 180, p2 = (bLat * Math.PI) / 180;
        const dPhi = ((bLat - aLat) * Math.PI) / 180, dLam = ((bLng - aLng) * Math.PI) / 180;
        const x = Math.sin(dPhi / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLam / 2) ** 2;
        return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
    };

    // Fetch route on mount
    useEffect(() => {
        const applyRoute = (r: { steps: RouteStep[]; coordinates: [number, number][]; duration: number; distance: number }) => {
            if (!rewardStart.current && r.distance >= 100) {
                rewardDistance.current = r.distance;
                rewardStart.current = beginRoute(rewardSession.current, destination, r.distance);
                // Keep navigation usable if progress is temporarily unavailable.
                void rewardStart.current.catch(() => undefined);
            }
            setSteps(r.steps || []);
            setRouteGeometry(r.coordinates || null);
            setTotalDuration(r.duration || 0);
            setTotalDistance(r.distance || 0);
            const now = new Date();
            now.setSeconds(now.getSeconds() + (r.duration || 0));
            setEta(now.toLocaleTimeString(i18n.language === 'es' ? 'es-ES' : 'en-US', { hour: '2-digit', minute: '2-digit' }));
            setViewState(prev => ({ ...prev, latitude: origin.lat, longitude: origin.lng }));
        };

        const fetchRoute = async () => {
            setIsLoading(true);

            // 1) Ruta ya calculada en la selección → usarla directamente (sin
            //    re-pedir Directions, sin fallo por rate-limit, tiempos idénticos).
            if (precomputed?.geometry && precomputed.geometry.length > 1) {
                applyRoute({
                    steps: precomputed.steps || [],
                    coordinates: precomputed.geometry,
                    duration: precomputed.duration || 0,
                    distance: precomputed.distance || 0,
                });
                setIsLoading(false);
                return;
            }

            // 2) Fallback: pedir la ruta, con 1 reintento (no fallar en silencio).
            const calculate = () => routeType === 'safe' ? getAlternativeRoutes(origin, destination, transportMode).then(result => result.safe) : getRoute(origin, destination, transportMode);
            let route = await calculate();
            if (!route) {
                await new Promise(r => setTimeout(r, 800));
                route = await calculate();
            }
            if (route) {
                applyRoute({
                    steps: route.steps,
                    coordinates: route.geometry.coordinates as [number, number][],
                    duration: route.duration,
                    distance: route.distance,
                });
            }
            setIsLoading(false);
        };
        fetchRoute();
        
    }, [origin, destination, transportMode, precomputed]);

    // Track position and heading for rotation
    useEffect(() => {
        let watchId: string | null = null;
        let disposed = false;
        
        const startTracking = async () => {
            try {
                if (disposed) return;
                watchId = await Geolocation.watchPosition({ 
                    enableHighAccuracy: true,
                    timeout: 5000 
                }, (position) => {
                    if (position) {
                        const lat = position.coords.latitude;
                        const lng = position.coords.longitude;
                        const gpsHeading = position.coords.heading;
                        const nextHeading = gpsHeading != null && Number.isFinite(gpsHeading) && gpsHeading >= 0
                            ? gpsHeading
                            : null;
                        latestFix.current = { at: position.timestamp, accuracy: position.coords.accuracy };
                        setUserLocation({ lat, lng });
                        if (!addingStopRef.current && pendingStops.current[0] && metersBetween(lat, lng, pendingStops.current[0].lat, pendingStops.current[0].lng) <= 35) {
                            pendingStops.current.shift();
                        }
                        if (journeyShare && Date.now() - lastShareUpdateRef.current > 4000) {
                            lastShareUpdateRef.current = Date.now();
                            void updateJourneyShare(journeyShare.id, { lat, lng });
                        }
                        if (nextHeading !== null) setHeading(nextHeading);
                        // El GPS mueve únicamente el marcador. El mapa solo
                        // cambia con gestos o al pulsar explícitamente centrar.

                        // Turn-by-turn: avanzar al siguiente paso cuando llegamos
                        // al punto de giro (~25 m), y actualizar la distancia en vivo.
                        const arr = stepsRef.current;
                        let idx = stepIdxRef.current;
                        if (arr.length > 0) {
                            const targetLoc = (s?: RouteStep) => s?.maneuver?.location;
                            // El "siguiente giro" es el maniobra del paso idx+1 (fin del paso actual).
                            let nextLoc = targetLoc(arr[idx + 1]) || targetLoc(arr[idx]);
                            if (nextLoc) {
                                let d = metersBetween(lat, lng, nextLoc[1], nextLoc[0]);
                                // Si ya pasamos el giro, avanzar (puede saltar varios si vamos rápido).
                                while (d < 25 && idx < arr.length - 1) {
                                    idx++;
                                    const nl = targetLoc(arr[idx + 1]) || targetLoc(arr[idx]);
                                    if (!nl) break;
                                    d = metersBetween(lat, lng, nl[1], nl[0]);
                                }
                                if (idx !== stepIdxRef.current) setCurrentStepIndex(idx);
                                setDistanceToNext(d);
                            }
                        }
                    }
                });
                if (disposed && watchId) { await Geolocation.clearWatch({ id: watchId }); watchId = null; }
            } catch (e) {
                console.error("Tracking failed:", e);
            }
        };

        const timer = setTimeout(startTracking, 1000);
        return () => {
            clearTimeout(timer);
            disposed = true;
            if (watchId) Geolocation.clearWatch({ id: watchId });
        };
    }, [journeyShare?.id]);

    const handleShareArrival = async () => {
        if (!user || isSharingJourney) return;
        setIsSharingJourney(true);
        try {
            const share = journeyShare || await createJourneyShare({
                userId: user.id,
                travelerName: user.profile?.full_name || 'Alguien importante para ti',
                destinationName,
                destination,
                current: userLocation,
                durationSeconds: totalDuration,
                routeGeometry: routeGeometry || [],
                routeType,
            });
            setJourneyShare(share);
            const payload = {
                title: `Acompaña a ${user.profile?.full_name || 'mí'} en RedCarpet`,
                text: `Puedes ver mi llegada a ${destinationName} en tiempo real, sin instalar nada.`,
                url: share.url,
            };
            if (navigator.share) await navigator.share(payload);
            else {
                await navigator.clipboard.writeText(share.url);
                window.alert('Enlace de llegada copiado');
            }
        } catch (error) {
            console.error('[JourneyShare] could not share:', error);
            window.alert('No se ha podido crear el enlace. Inténtalo de nuevo.');
        } finally {
            setIsSharingJourney(false);
        }
    };

    const handleAddStop = async (business: BusinessListing) => {
        if (addingStopRef.current || pendingStops.current.some(stop => stop.id === business.id)) return;
        addingStopRef.current = true; setAddingStop(true); setStopError('');
        const stops: RouteStop[] = [...pendingStops.current, { id: business.id, name: business.name, lat: business.lat, lng: business.lng, kind: 'business' }];
        try {
            const next = await calculateRouteWithStops(userLocation, stops, destination, transportMode, routeType);
            if (!mounted.current) return;
            // Commit only when every leg was calculated. Failed reroutes leave the old route intact.
            pendingStops.current = stops;
            setSteps(next.steps); stepsRef.current = next.steps;
            setCurrentStepIndex(0); stepIdxRef.current = 0;
            setRouteGeometry(next.geometry.coordinates);
            setTotalDuration(next.duration); setTotalDistance(next.distance);
            setEta(new Date(Date.now() + next.duration * 1000).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }));
            if (journeyShare) {
                await (supabase.from('shared_journeys') as any).update({ route_geometry: next.geometry.coordinates, eta: new Date(Date.now() + next.duration * 1000).toISOString(), updated_at: new Date().toISOString() }).eq('id', journeyShare.id);
            }
            setSelectedBusiness(null);
        } catch { setStopError(t('route_stops.error')); }
        finally { addingStopRef.current = false; setAddingStop(false); }
    };

    const handleFinish = async () => {
        if (finishingRef.current) return;
        const fix = latestFix.current;
        const reachedDestination = !!fix && Date.now() - fix.at < 120_000 && fix.accuracy <= 100
            && pendingStops.current.length === 0
            && metersBetween(userLocation.lat, userLocation.lng, destination.lat, destination.lng) <= 75;
        if (!reachedDestination) {
            if (journeyShare) await finishJourneyShare(journeyShare.id, false);
            onClose(); return;
        }
        finishingRef.current = true; setFinishing(true); setFinishError(false);
        try {
            if (!rewardStart.current) throw new Error('No qualifying route session');
            try { await rewardStart.current; } catch {
                rewardStart.current = beginRoute(rewardSession.current, destination, rewardDistance.current);
                await rewardStart.current;
            }
            const result = await completeRoute(rewardSession.current);
            if (result.newCompletion && transportMode !== 'driving') {
                await recordGreenRoute(origin, destination, rewardDistance.current);
            }
            if (journeyShare) await finishJourneyShare(journeyShare.id, true).catch(error => console.warn('[JourneyShare] finish failed', error));
            await setNativeNavigationTracking(false);
            if (mounted.current) setCompletion(result);
        } catch { if (mounted.current) setFinishError(true); }
        finally { finishingRef.current = false; if (mounted.current) setFinishing(false); }
    };

    // Brújula como apoyo cuando el usuario camina despacio y el GPS todavía no
    // proporciona rumbo. El marcador rota respecto al mapa, no respecto a la UI.
    useEffect(() => {
        const handleOrientation = (event: DeviceOrientationEvent) => {
            const compass = (event as any).webkitCompassHeading;
            const nextHeading = typeof compass === 'number'
                ? compass
                : (event.alpha == null ? null : 360 - event.alpha);
            if (nextHeading == null || !Number.isFinite(nextHeading)) return;
            setHeading(nextHeading);
        };
        window.addEventListener('deviceorientation', handleOrientation, true);
        return () => window.removeEventListener('deviceorientation', handleOrientation, true);
    }, []);

    const handleRecenter = () => {
        setViewState(prev => ({
            ...prev,
            latitude: userLocation.lat,
            longitude: userLocation.lng,
            zoom: Math.max(prev.zoom, 17),
        }));
    };

    // Maniobra que viene (coincide con la distancia en vivo al siguiente giro).
    const upcomingStep = steps[currentStepIndex + 1] || steps[currentStepIndex];
    const followingStep = steps[currentStepIndex + 2];
    const routeColor = ROUTE_TYPES[routeType].color;
    useEffect(() => {
        const fix = latestFix.current;
        if (completion || autoArrivalAttempted.current || !fix || fix.accuracy > 50
            || Date.now() - fix.at > 60_000 || Date.now() - navigationStartedAt.current < 30_000
            || !rewardStart.current || pendingStops.current.length || addingStopRef.current) return;
        if (metersBetween(userLocation.lat, userLocation.lng, destination.lat, destination.lng) <= 35) {
            autoArrivalAttempted.current = true;
            void handleFinish();
        }
    }, [userLocation, completion, destination.lat, destination.lng]);

    if (completion) return <div className="fixed inset-0 z-50 overflow-y-auto bg-[#071411] p-6 pt-16 text-white">
        <div className="mx-auto max-w-md space-y-6"><p className="text-5xl">🎉</p><h1 className="text-3xl font-bold">{t('progress.completed')}</h1>
        <p className="text-4xl font-bold text-emerald-300">+{completion.awarded} {t('progress.points')}</p>
        {completion.newBadges.map(id => <p key={id} className="rounded-2xl bg-amber-300/10 p-4">🏅 {t('progress.unlocked')}: {t(`progress.badges.${id}`)}</p>)}
        <ProgressPanel progress={completion} /><button onClick={onClose} className="w-full rounded-2xl bg-white p-4 font-bold text-black">{t('progress.continue')}</button></div>
    </div>;

    if (isLoading) {
        return (
            <div className="h-full w-full bg-[#0d0d0d] flex items-center justify-center">
                <div className="flex flex-col items-center gap-4 text-center">
                    <div className="size-16 border-4 border-primary border-t-transparent rounded-full animate-spin" />
                    <p className="text-white text-xl font-bold">{t('navigation.loading')}</p>
                </div>
            </div>
        );
    }

    return (
        <div className="h-full w-full bg-[#080808] font-display overflow-hidden relative">
            <div className="absolute inset-0">
                <Map
                    {...viewState}
                    onMove={evt => setViewState(evt.viewState)}
                    mapStyle={BASE_STYLE_URL}
                    onLoad={e => applyStandardLook(e.target, { night: true, buildings3d: true })}
                    mapboxAccessToken={MAPBOX_TOKEN}
                    style={{ width: '100%', height: '100%' }}
                    attributionControl={false}
                >
                    <RouteLine id="navigation-route" coordinates={routeGeometry || []} color={routeColor} isSelected={true} />

                    <BusinessMarkers routeCoords={routeGeometry} zoom={viewState.zoom} onBusinessClick={business => { setStopError(''); setSelectedBusiness(business); }} onClusterClick={point => setViewState(previous => ({ ...previous, latitude: point.lat, longitude: point.lng, zoom: Math.min(20, previous.zoom + 2) }))} />
                    <IncidenceZones zones={incidenceZones} zoom={viewState.zoom} />
                    <AuthorityAlerts bounds={[
                        viewState.longitude - 0.05,
                        viewState.latitude - 0.05,
                        viewState.longitude + 0.05,
                        viewState.latitude + 0.05,
                    ]} />

                    {/* Marcador propio: nunca desaparece al recentrar y no depende
                        del estado interno del GeolocateControl de Mapbox. */}
                    <Marker latitude={userLocation.lat} longitude={userLocation.lng} anchor="center">
                        <div
                            className="relative size-10 flex items-center justify-center"
                            aria-label={t('navigation.your_location', 'Tu ubicación')}
                            style={{ transform: `rotate(${heading - viewState.bearing}deg)` }}
                        >
                            <div className="absolute inset-0 rounded-full bg-primary/15 animate-ping" />
                            <div className="relative size-8 rounded-full bg-white border-[3px] border-primary shadow-[0_4px_18px_rgba(255,49,49,0.45)] flex items-center justify-center">
                                <span className="material-symbols-outlined text-primary text-[23px] leading-none">navigation</span>
                            </div>
                        </div>
                    </Marker>

                    <Marker latitude={destination.lat} longitude={destination.lng} anchor="bottom">
                        <div className="flex flex-col items-center">
                            <div className="size-8 bg-primary rounded-full border-3 border-white shadow-lg flex items-center justify-center">
                                <span className="material-symbols-outlined text-white text-base" style={{ fontVariationSettings: "'FILL' 1" }}>
                                    flag
                                </span>
                            </div>
                            <div className="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[8px] border-t-white -mt-0.5" />
                        </div>
                    </Marker>
                </Map>
            </div>

            {/* Maniobra principal: una sola tarjeta, legible de un vistazo. */}
            <div
                className="absolute left-3 right-3 z-30"
                style={{ top: 'max(0.75rem, env(safe-area-inset-top, 0px))' }}
            >
                <div className="overflow-hidden rounded-[1.65rem] border border-white/10 bg-zinc-950/90 backdrop-blur-2xl shadow-2xl">
                    <div className="flex items-center gap-4 px-5 py-4 min-h-[108px]">
                        <span className="material-symbols-outlined text-white text-[58px] leading-none shrink-0">
                            {upcomingStep ? getManeuverIcon(upcomingStep.maneuver.type, upcomingStep.maneuver.modifier) : 'straight'}
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className="text-white text-[34px] font-black leading-none tracking-tight">
                                {distanceToNext != null
                                    ? formatDistance(distanceToNext)
                                    : (upcomingStep ? formatDistance(upcomingStep.distance) : '--')}
                            </p>
                            <p className="mt-2 text-zinc-300 text-xl font-semibold leading-tight line-clamp-2">
                                {upcomingStep?.maneuver.instruction || t('navigation.continue_straight')}
                            </p>
                        </div>
                    </div>
                    {followingStep && (
                        <div className="flex items-center gap-3 border-t border-white/10 bg-white/[0.045] px-5 py-3">
                            <span className="material-symbols-outlined text-zinc-300 text-3xl">
                                {getManeuverIcon(followingStep.maneuver.type, followingStep.maneuver.modifier)}
                            </span>
                            <p className="text-zinc-300 text-base font-semibold truncate">
                                {followingStep.maneuver.instruction}
                            </p>
                        </div>
                    )}
                </div>
                <div className="mt-3 flex justify-end gap-3">
                    <button
                        type="button"
                        onClick={handleRecenter}
                        aria-label={t('navigation.recenter', 'Centrar en mi ubicación')}
                        className="size-12 bg-zinc-950/90 text-white backdrop-blur-xl rounded-full border border-white/10 shadow-2xl flex items-center justify-center active:scale-95 transition-all"
                    >
                        <span className="material-symbols-outlined text-2xl">my_location</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowReportDangerModal(true)}
                        aria-label={t('navigation.report_danger', 'Reportar peligro')}
                        className="size-12 bg-zinc-950/90 backdrop-blur-xl rounded-full border border-white/10 shadow-2xl flex items-center justify-center text-primary active:scale-95 transition-transform"
                    >
                        <span className="material-symbols-outlined text-2xl">report</span>
                    </button>
                </div>
            </div>

            {/* Resumen inferior inspirado en navegación nativa, con branding oscuro. */}
            <div
                className="absolute left-3 right-3 z-30"
                style={{ bottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))' }}
            >
                <div className="bg-zinc-950/90 backdrop-blur-2xl border border-white/10 rounded-[1.75rem] px-5 pt-4 pb-3 shadow-2xl">
                    <div className="grid grid-cols-3 items-start text-center">
                        <div>
                            <p className="text-white text-2xl font-black leading-tight">{eta}</p>
                            <p className="text-zinc-500 text-xs font-semibold">Llegada</p>
                        </div>
                        <div>
                            <p className="text-white text-2xl font-black leading-tight">{formatDuration(totalDuration)}</p>
                            <p className="text-zinc-500 text-xs font-semibold">Tiempo</p>
                        </div>
                        <div>
                            <p className="text-white text-2xl font-black leading-tight">{formatDistance(totalDistance)}</p>
                            <p className="text-zinc-500 text-xs font-semibold">Distancia</p>
                        </div>
                    </div>
                    <div className="mt-3 flex items-center gap-3 border-t border-white/10 pt-3">
                        <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-zinc-300">{destinationName}</p>
                        </div>
                        <button
                            disabled={finishing}
                            onClick={handleFinish}
                            className="h-10 px-4 bg-primary/15 text-primary rounded-full flex items-center justify-center gap-1.5 border border-primary/30 active:scale-95 transition-transform"
                        >
                            <span className="material-symbols-outlined text-lg">close</span>
                            <span className="font-bold text-sm">{t('navigation.finish')}</span>
                        </button>
                    </div>
                    <button
                        onClick={handleShareArrival}
                        disabled={!user || isSharingJourney}
                        className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-white text-sm font-black text-black transition-transform active:scale-[.98] disabled:opacity-50"
                    >
                        <span className="material-symbols-outlined text-xl">ios_share</span>
                        {journeyShare ? 'Volver a compartir mi llegada' : (isSharingJourney ? 'Creando enlace…' : 'Compartir mi llegada')}
                    </button>
                </div>
            </div>

            {finishError && <div role="alert" className="absolute inset-x-4 top-24 z-50 rounded-2xl bg-neutral-900 p-5 text-white shadow-xl"><p>{t('progress.finish_error')}</p><button onClick={handleFinish} disabled={finishing} className="mr-5 mt-4 font-bold">{t('progress.retry')}</button><button onClick={onClose} className="mt-4">{t('progress.close')}</button></div>}
            <BusinessDetailModal business={selectedBusiness} onClose={() => { if (!addingStop) setSelectedBusiness(null); }} onAddStop={handleAddStop} addingStop={addingStop} error={stopError} />
            <ReportDangerModal 
                isOpen={showReportDangerModal} 
                onClose={() => setShowReportDangerModal(false)} 
                userLat={userLocation.lat} 
                userLng={userLocation.lng} 
            />
        </div>
    );
};



// Page wrapper for routing
export const Navigation: React.FC = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const state = location.state as any;

    if (!state?.origin || !state?.destination) {
        // Redirect back if no navigation data
        navigate('/');
        return null;
    }

    return (
        <NavigationView
            origin={state.origin}
            destination={state.destination}
            destinationName={state.destinationName || t('navigation.destination')}
            transportMode={state.transportMode || 'walking'}
            routeType={isRouteType(state.routeType) ? state.routeType : 'safe'}
            precomputed={state.precomputed}
            onClose={() => navigate('/')}
        />
    );
};
