import type { RouteType } from '../config/routeTypes';
import React, { useCallback, useState, useEffect, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Capacitor } from '@capacitor/core';
import Map, { NavigationControl, GeolocateControl, Marker, Source, Layer, type MapRef } from 'react-map-gl/mapbox';
import clsx from 'clsx';
import 'mapbox-gl/dist/mapbox-gl.css';
import { MapMarker } from './map/MapMarker';
import { IncidenceZones } from './map/IncidenceZone';
import { RouteLine, ROUTE_COLORS } from './map/RouteLine';
import { TransitLayer } from './map/TransitMarkers';
import { POILayer } from './map/POIMarker';
import { SafeZones } from './map/SafeZone';
import { AuthorityAlerts } from './map/AuthorityAlerts';
import { BusinessDetailModal, type BusinessListing } from './map/BusinessDetailModal';
import { LOCATIONS } from '../services/directionsService';
import { getNearbyBusStops, getNearbyMetroStations, type BusStop, type MetroStation } from '../services/tmbService';
import { getNearbyPOIs, type POI } from '../services/poiService';
import { getSafeZones, type SafeZone } from '../services/locationService';
import { track as trackMapboxSpend } from '../services/mapboxBudget';
import { BASE_STYLE_URL, applyStandardLook } from '../services/mapStyle';
import { Geolocation } from '../services/consentedGeolocation';
import { Preferences } from '@capacitor/preferences';
import { supabase } from '../services/supabaseClient';
import type { DangerZone as IncidenceZone } from '../services/database.types';

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;

// Default location: Sagrada Familia, Barcelona (as requested to avoid doxing)
const DEFAULT_VIEW = {
    latitude: 41.4036,
    longitude: 2.1744,
    zoom: 16
};

export interface MapMember {
    id: string; // Changed from string | number to string to match FamilyMember
    name: string;
    avatar: string;
    avatarUrl?: string | null;
    lat: number;
    lng: number;
    lastUpdate?: string;
    isEmergency?: boolean;
}

export interface RouteGeometry {
    safe: [number, number][] | null;
    fast: [number, number][] | null;
}

interface UnifiedMapProps {
    children?: React.ReactNode;
    className?: string;
    showMarkers?: boolean;
    familyMembers?: MapMember[];
    showIncidenceZones?: boolean;
    externalIncidenceZones?: any[];
    showRoutes?: boolean;
    showTransit?: boolean;
    showPOIs?: boolean;
    onPOIClick?: (poi: POI) => void;
    onMemberClick?: (memberId: string) => void;
    transportMode?: 'walking' | 'cycling' | 'transit' | 'driving';
    selectedRoute?: RouteType | null;
    routeGeometry?: RouteGeometry;
    origin?: { lat: number; lng: number };
    destination?: { lat: number; lng: number };
    onZoneClick?: (zoneId: string) => void;
    // Centrar/zoom el mapa en un punto (p. ej. al pulsar una persona del círculo).
    // El `nonce` fuerza el recentrado aunque el punto sea el mismo que antes.
    focusPoint?: { lat: number; lng: number; nonce: number; zoom?: number } | null;
    // Id del miembro seleccionado → se resalta su marcador (sin duplicarlo).
    selectedMemberId?: string | null;
    // Cambiar este número reencuadra el mapa a TODOS los miembros (vista general).
    overviewNonce?: number;
    // En pantallas con controles propios, usa una versión compacta dentro de la
    // esquina visible del mapa (evita que quede bajo barras o bottom sheets).
    compactLocationControl?: boolean;
}

export const UnifiedMap: React.FC<UnifiedMapProps> = ({
    children,
    className,
    showMarkers = true,
    familyMembers = [],
    showIncidenceZones = true,
    externalIncidenceZones = [],
    showRoutes = false,
    showTransit = false,
    showPOIs = false,
    onPOIClick,
    onMemberClick,
    transportMode = 'walking',
    selectedRoute = 'safe',
    routeGeometry,
    origin,
    destination,
    onZoneClick,
    focusPoint,
    selectedMemberId = null,
    overviewNonce,
    compactLocationControl = false
}) => {
    const { t } = useTranslation();
    const mapRef = useRef<MapRef>(null);
    const [showTraffic, setShowTraffic] = useState(true);
    const [activeZoneId, setActiveZoneId] = useState<string | null>(null);
    const [viewState, setViewState] = useState({ ...DEFAULT_VIEW, pitch: 60, bearing: 0 }); // 3D por defecto
    const [busStops, setBusStops] = useState<BusStop[]>([]);
    const [metroStations, setMetroStations] = useState<MetroStation[]>([]);
    const [deviceHeading, setDeviceHeading] = useState<number | null>(null);

    // Centrar/zoom el mapa sobre un punto cuando cambia focusPoint (ver ubicación
    // de una persona del círculo). Animación SUAVE (flyTo) en vez de salto.
    useEffect(() => {
        if (!focusPoint || !focusPoint.lat || !focusPoint.lng) return;
        setIsTrackingUser(false);
        const map = mapRef.current;
        if (map) {
            map.flyTo({
                center: [focusPoint.lng, focusPoint.lat],
                zoom: focusPoint.zoom ?? 16,
                pitch: is3DRef.current ? 60 : 0,
                bearing: 0,
                duration: 1200,
                essential: true,
            });
        } else {
            // Fallback si el mapa aún no montó el ref.
            setViewState(prev => ({
                ...prev,
                latitude: focusPoint.lat,
                longitude: focusPoint.lng,
                zoom: focusPoint.zoom ?? Math.max(prev.zoom, 16),
                pitch: is3DRef.current ? 60 : 0,
                bearing: 0,
            }));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focusPoint?.nonce]);

    // Reencuadrar a TODOS los miembros (vista general del círculo) al cerrar la
    // ficha de una persona. Anima con fitBounds; deja hueco abajo para el sheet.
    useEffect(() => {
        if (!overviewNonce) return;
        const map = mapRef.current;
        if (!map) return;
        const pts: [number, number][] = familyMembers
            .filter(m => m.lat && m.lng)
            .map(m => [m.lng, m.lat] as [number, number]);
        if (userLocation) pts.push([userLocation.lng, userLocation.lat]);
        if (pts.length === 0) return;
        if (pts.length === 1) {
            map.flyTo({ center: pts[0], zoom: 15, duration: 900, essential: true });
            return;
        }
        const lngs = pts.map(p => p[0]);
        const lats = pts.map(p => p[1]);
        map.fitBounds(
            [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
            { padding: { top: 90, bottom: 160, left: 60, right: 60 }, duration: 900, maxZoom: 16, essential: true }
        );
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [overviewNonce]);
    const [pois, setPois] = useState<POI[]>([]);
    const [incidenceZones, setIncidenceZones] = useState<any[]>([]);
    const [selectedBusiness, setSelectedBusiness] = useState<BusinessListing | null>(null);
    const [safeZones, setSafeZones] = useState<SafeZone[]>([]);
    const [is3D, setIs3D] = useState(true); // 3D por defecto
    const is3DRef = useRef(true);
    // Edificios 3D (Mapbox Standard) solo en modo 3D: el 2D queda limpio y ligero.
    useEffect(() => {
        is3DRef.current = is3D;
        applyStandardLook(mapRef.current?.getMap(), { buildings3d: is3D });
    }, [is3D]);
    const [userLocation, setUserLocation] = useState<{ lat: number, lng: number } | null>(null);
    const [isTrackingUser, setIsTrackingUser] = useState(true);
    const geoControlRef = useRef<any>(null);

    useEffect(() => {
        if (isTrackingUser && !showRoutes && userLocation) {
            setViewState(prev => ({
                ...prev,
                latitude: userLocation.lat,
                longitude: userLocation.lng
            }));
        }
    }, [userLocation, isTrackingUser, showRoutes]);

    // Fetch Danger Zones from Supabase
    useEffect(() => {
        const fetchIncidenceZones = async () => {
            try {
                const { data, error } = await supabase
                    .from('danger_zones')
                    .select('*')
                    .or(`expires_at.gte.${new Date().toISOString()},expires_at.is.null`);
                
                if (error) throw error;
                
                if (data && data.length > 0) {
                    const mappedZones = data.map((zone: IncidenceZone) => {
                        let title = (zone.type === 'dark' ? t('map.light_notice') : 
                                     zone.type === 'incident' ? t('map.incident') : 
                                     zone.type === 'construction' ? t('map.construction') : 
                                     zone.type === 'traffic' ? t('map.traffic') : t('map.poi'));
                        let description = zone.description || t('map.active_zone_detected');
                        
                        if (zone.description && zone.description.includes(' - ')) {
                            const parts = zone.description.split(' - ');
                            // La descripción se guarda en español (canónico). La traducimos a
                            // partir de las claves de categoría del reporte.
                            const CAT: Record<string, string> = {
                                'Poca luz': 'report.cat.dark_light',
                                'Ambiente Inseguro': 'report.cat.unsafe_env',
                                'Acceso limitado': 'report.cat.limited_mobility',
                                'Acceso seguro': 'report.cat.safe_mobility',
                                'Zona inclusiva': 'report.cat.inclusive_zone',
                                'Calle cortada': 'report.cat.street_closed',
                                'Calle en mal estado': 'report.cat.street_damaged',
                                'Autoridades presentes': 'report.cat.security',
                            };
                            const SUB: Record<string, string> = {
                                'BAJA VISIBILIDAD': 'report.sub.low_visibility',
                                'PELIGRO': 'report.sub.danger',
                                'MOVILIDAD REDUCIDA': 'report.sub.reduced_mobility',
                                'INCLUSIVIDAD': 'report.sub.inclusivity',
                                'VIALIDAD': 'report.sub.roadway',
                                'SEGURIDAD': 'report.sub.safety',
                            };
                            const rawLabel = (parts[0] || '').trim();
                            const rawSub = (parts[1] || '').trim();
                            title = CAT[rawLabel] ? t(CAT[rawLabel]) : rawLabel;
                            description = SUB[rawSub.toUpperCase()] ? t(SUB[rawSub.toUpperCase()]) : rawSub;
                        }

                        return {
                            id: zone.id,
                            lat: zone.lat,
                            lng: zone.lng,
                            radius: zone.radius,
                            title,
                            description
                        };
                    });
                    setIncidenceZones(mappedZones);
                } else {
                    setIncidenceZones([]);
                }
            } catch (err) {
                console.error("Error fetching incidence zones:", err);
                setIncidenceZones([]);
            }
        };

        fetchIncidenceZones();

        // Subscribe to real-time updates for incidence zones
        const subscription = supabase
            .channel('danger-zones-changes')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'danger_zones' }, (payload: any) => {
                console.log('Real-time incidence update:', payload);
                fetchIncidenceZones();
            })
            .subscribe();

        // Fetch Safe Zones
        const fetchSafeZones = async () => {
            try {
                const { data: { user } } = await supabase.auth.getUser();
                if (!user) return;

                const { data: membership } = await supabase
                    .from('family_members')
                    .select('group_id')
                    .eq('user_id', user.id)
                    .maybeSingle();

                if (membership?.group_id) {
                    const zones = await getSafeZones(membership.group_id);
                    setSafeZones(zones);
                }
            } catch (err) {
                console.error("Error fetching safe zones:", err);
            }
        };

        fetchSafeZones();

        return () => {
            subscription.unsubscribe();
        };
    }, []);

    // In route selection, the arrow may indicate heading but the map stays
    // north-up. Active navigation has its own camera-follow implementation.
    useEffect(() => {
        if (!showRoutes) return;

        const handleHeading = (e: DeviceOrientationEvent) => {
            if ((e as any).webkitCompassHeading !== undefined) {
                const heading = (e as any).webkitCompassHeading as number;
                setDeviceHeading(heading);
            } else if (e.alpha !== null) {
                const heading = 360 - e.alpha!;
                setDeviceHeading(heading);
            }
        };

        window.addEventListener('deviceorientation', handleHeading, true);
        return () => window.removeEventListener('deviceorientation', handleHeading);
    }, [showRoutes]);

    // Auto trigger geolocation and custom watch on load
    useEffect(() => {
        let watchId: string | null = null;
        let disposed = false;

        const initLocation = async () => {
            try {
                // Load cached location instantly so map centers immediately
                try {
                    const { value: cachedStr } = await Preferences.get({ key: 'LAST_KNOWN_LOCATION' });
                    if (cachedStr) {
                        const cached = JSON.parse(cachedStr);
                        setUserLocation({ lat: cached.lat, lng: cached.lng });
                        setViewState(prev => ({ ...prev, latitude: cached.lat, longitude: cached.lng, zoom: 17, pitch: is3DRef.current ? 60 : 0 }));
                    }
                } catch { /* ignore */ }

                const status = await Geolocation.checkPermissions();
                if (status.location !== 'granted' && status.location !== 'denied') {
                    await Geolocation.requestPermissions();
                }

                // Request orientation permissions for iOS (needed for compass during navigation)
                if (Capacitor.isNativePlatform() && typeof (DeviceOrientationEvent as any).requestPermission === 'function') {
                    try { await (DeviceOrientationEvent as any).requestPermission(); } catch { /* ignore */ }
                }

                const initialPos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 });
                if (initialPos) {
                    const { latitude, longitude } = initialPos.coords;
                    setUserLocation({ lat: latitude, lng: longitude });
                    setViewState(prev => ({ ...prev, latitude, longitude, zoom: 17, pitch: is3DRef.current ? 60 : 0 }));
                    await Preferences.set({ key: 'LAST_KNOWN_LOCATION', value: JSON.stringify({ lat: latitude, lng: longitude }) });
                }

                // Continuous real-time location updates for the map display only
                if (disposed) return;
                watchId = await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 10000 }, async (pos) => {
                    if (pos) {
                        const { latitude, longitude } = pos.coords;
                        setUserLocation({ lat: latitude, lng: longitude });
                        await Preferences.set({ key: 'LAST_KNOWN_LOCATION', value: JSON.stringify({ lat: latitude, lng: longitude }) });
                    }
                });
                if (disposed && watchId) { await Geolocation.clearWatch({ id: watchId }); watchId = null; }
            } catch (e) {
                console.error("Permission request or location error:", e);
            }
        };

        initLocation();

        return () => {
            disposed = true;
            if (watchId) {
                Geolocation.clearWatch({ id: watchId });
            }
        };
    }, []);

    const toggle3D = useCallback(() => {
        setIs3D(prev => {
            const next3D = !prev;
            setViewState(curr => ({
                ...curr,
                pitch: next3D ? 60 : 0
            }));
            return next3D;
        });
    }, []);

    const recenterToUser = useCallback(() => {
        setIsTrackingUser(!showRoutes);
        if (userLocation) {
            setViewState(prev => ({
                ...prev,
                latitude: userLocation.lat,
                longitude: userLocation.lng,
                zoom: 18, // Zoom in for "Grandmother-friendly" detail
                pitch: is3DRef.current ? 60 : 0, // respeta el modo 3D/2D elegido
                bearing: 0 // Reset rotation to North
            }));
        } else {
            setViewState(prev => ({ ...prev, zoom: 18, pitch: is3DRef.current ? 60 : 0, bearing: 0 }));
        }
    }, [userLocation, showRoutes]);

    // Fetch transit stops when showTransit is enabled
    useEffect(() => {
        if (showTransit && transportMode === 'transit') {
            const fetchTransit = async () => {
                const [stops, stations] = await Promise.all([
                    getNearbyBusStops(DEFAULT_VIEW.latitude, DEFAULT_VIEW.longitude, 600),
                    getNearbyMetroStations(DEFAULT_VIEW.latitude, DEFAULT_VIEW.longitude, 1000)
                ]);
                setBusStops(stops);
                setMetroStations(stations);
            };
            fetchTransit();
        }
    }, [showTransit, transportMode]);

    // Fetch POIs when showPOIs is enabled (Dynamic loading)
    useEffect(() => {
        if (showPOIs) {
            const timer = setTimeout(async () => {
                // Fetch using current view center, not default
                console.log('Fetching POIs for:', viewState.latitude, viewState.longitude);
                const nearbyPOIs = await getNearbyPOIs(viewState.latitude, viewState.longitude, 1500); // Increased radius to 1.5km
                console.log('Fetched POIs:', nearbyPOIs.length);
                setPois(nearbyPOIs);
            }, 300); // Debounce 300ms

            return () => clearTimeout(timer);
        }
    }, [showPOIs, viewState.latitude, viewState.longitude]); // Depend on view center

    // Rutas visibles: vista 3D inclinada para ver edificios y la ruta en relieve.
    useEffect(() => {
        if (showRoutes && routeGeometry) {
            setViewState(prev => ({ ...prev, pitch: 60, bearing: 0 }));
            setIs3D(true);
        }
    }, [showRoutes, routeGeometry]);

    const handleMarkerClick = useCallback((memberId: string) => {
        // Handle family member marker click
        console.log('Member clicked:', memberId);
        onMemberClick?.(memberId);
    }, [onMemberClick]);

    return (
        <div className={clsx("relative w-full h-full overflow-hidden", className)}>
            <Map
                ref={mapRef}
                {...viewState}
                reuseMaps
                onLoad={evt => { trackMapboxSpend('map_load'); applyStandardLook(evt.target, { buildings3d: is3DRef.current }); }}
                onMove={evt => setViewState(evt.viewState)}
                onMoveStart={evt => { if (evt.originalEvent) setIsTrackingUser(false); }}
                mapStyle={BASE_STYLE_URL}
                mapboxAccessToken={MAPBOX_TOKEN}
                style={{ width: '100%', height: '100%' }}
                attributionControl={false}
                logoPosition="bottom-left"
                scrollZoom={true}
                doubleClickZoom={true}
                touchZoomRotate={true}
                dragRotate={false}
                pitchWithRotate={false}
                dragPan={true}
                touchPitch={false}
            >

                {/* Map UI Cleaned up as requested */}
            
                {/* Custom Native User Location Marker */}
                {userLocation && (
                    <Marker latitude={userLocation.lat} longitude={userLocation.lng} anchor="center" style={{ zIndex: 2 }}>
                        <div className="relative flex items-center justify-center transition-transform duration-300">
                            <div className="absolute w-12 h-12 bg-primary/20 rounded-full animate-ping" />
                            <div
                                className="w-7 h-7 bg-white rounded-full flex items-center justify-center shadow-[0_0_10px_rgba(0,0,0,0.3)] z-10"
                                style={{ transform: `rotate(${deviceHeading === null ? 0 : deviceHeading - viewState.bearing}deg)` }}
                            >
                                {deviceHeading === null ? (
                                    <div className="w-4 h-4 bg-primary rounded-full" />
                                ) : (
                                    <span className="material-symbols-outlined text-primary text-[22px] leading-none">navigation</span>
                                )}
                            </div>
                        </div>
                    </Marker>
                )}

                {/* Incidence Zones Component - Centered Info & Absolute Size */}
                {showIncidenceZones && (
                    <IncidenceZones
                        zoom={viewState.zoom}
                        zones={[
                            ...incidenceZones,
                            ...externalIncidenceZones
                        ].map(z => ({
                            ...z,
                            onClick: onZoneClick
                        }))}
                    />
                )}

                {/* Safe Zones Layer - Green Circles */}
                {safeZones.length > 0 && (
                    <SafeZones zones={safeZones} />
                )}

                {/* Official authority alerts (València sandbox) — badge + violet puntos violeta */}
                <AuthorityAlerts
                    bounds={[
                        viewState.longitude - 0.05, viewState.latitude - 0.05,
                        viewState.longitude + 0.05, viewState.latitude + 0.05
                    ]}
                />

                {/* Transit Layer - Bus Stops & Metro Stations */}
                {showTransit && transportMode === 'transit' && (
                    <TransitLayer
                        busStops={busStops}
                        metroStations={metroStations}
                        showBus={true}
                        showMetro={true}
                    />
                )}

                {/* POI Layer - Points of Interest */}
                {showPOIs && pois.length > 0 && onPOIClick && (
                    <POILayer pois={pois} onPOIClick={onPOIClick} />
                )}

                {/* Negocios destacados — pin dorado. Solo aparecen cuando hay
                    una ruta activa y quedan cerca de su trazado (no permanentes). */}

                {/* Route Lines from Directions API */}
                {showRoutes && routeGeometry && (
                    <>
                        {/* Safe route */}
                        {routeGeometry.safe && (
                            <RouteLine
                                id="route-safe"
                                coordinates={routeGeometry.safe}
                                color={ROUTE_COLORS.safe}
                                isSelected={selectedRoute === 'safe'}
                                offset={0}
                            />
                        )}
                        {/* Fast route */}
                        {routeGeometry.fast && (
                            <RouteLine
                                id="route-fast"
                                coordinates={routeGeometry.fast}
                                color={ROUTE_COLORS.fast}
                                isSelected={selectedRoute === 'fast'}
                                offset={0}
                            />
                        )}
                    </>
                )}

                {/* Removed Custom User Location Marker because Mapbox Handles it via GeolocateControl */}

                {/* Origin Marker */}
                {showRoutes && origin && origin.lat && origin.lng && !userLocation && (
                    <Marker latitude={origin.lat} longitude={origin.lng} anchor="center">
                        <div className="relative">
                            <div className="size-4 bg-primary rounded-full border-2 border-white shadow-lg" />
                            <div className="absolute inset-0 size-4 bg-primary rounded-full animate-ping opacity-50" />
                        </div>
                    </Marker>
                )}

                {/* Destination Marker */}
                {showRoutes && destination && destination.lat && destination.lng && (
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
                )}



                {/* Family Member Markers */}
                {showMarkers && familyMembers.map(member => (
                    <MapMarker
                        key={member.id}
                        member={member}
                        highlighted={member.id === selectedMemberId}
                        onClick={() => handleMarkerClick(member.id)}
                    />
                ))}
            </Map>


            {/* Navigation & Location Controls — alineado bajo el stack de botones
                (campana/alerta/ajustes) con el mismo gap-3. El stack de Home
                arranca en env(safe-area-inset-top)+120px, así que este botón usa
                el MISMO inset (si no, en móviles con notch se solapaba con el de
                ajustar SOS). 3 botones size-14 (56px) + gap-3 (12px) dejan el
                siguiente hueco en 120 + 3×(56+12) = 324px. */}
            <div className={clsx(
                "absolute z-30 pointer-events-auto flex flex-col gap-3",
                compactLocationControl ? "top-3 right-3" : "top-[calc(env(safe-area-inset-top)+324px)] right-4"
            )}>
                <button
                    onClick={recenterToUser}
                    className={clsx(
                        compactLocationControl ? "size-10 rounded-full" : "size-14 rounded-2xl",
                        "border shadow-xl backdrop-blur-md flex items-center justify-center transition-all",
                        isTrackingUser 
                            ? "bg-blue-600/90 text-white border-blue-500 shadow-blue-500/20" 
                            : "bg-zinc-900/90 text-white border-white/10 hover:bg-zinc-800"
                    )}
                    title="Centrar en mi ubicación"
                >
                    <span className="material-symbols-outlined text-2xl">my_location</span>
                </button>
            </div>

            {/* Children Content - High z-index for UI widgets */}
            <div className="absolute inset-0 z-20 w-full h-full pointer-events-none">
                <div className="w-full h-full *:pointer-events-auto">
                    {children}
                </div>
            </div>

            {/* Ficha del negocio al tocar su pin */}
            <BusinessDetailModal business={selectedBusiness} onClose={() => setSelectedBusiness(null)} />
        </div>
    );
};

// Export locations for use in other components
export { LOCATIONS };
