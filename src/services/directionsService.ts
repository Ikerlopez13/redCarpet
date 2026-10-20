// Mapbox Directions API Service for RedCarpet
// Calculates routes between two points with different profiles

import { supabase } from './supabaseClient';
import { isBlocked, track } from './mapboxBudget';
import { allow } from './rateLimiter';
import {
    loadNeighborhoodScores,
    scoreAtPoint,
    getLiveAuthorityAlerts,
    isNightTime,
    type AuthorityAlert
} from './citySafetyService';
import { isPositiveIncident } from '../utils/incidentLabels';

export interface Coordinate {
    lat: number;
    lng: number;
}

export interface RouteManeuver {
    type: string;
    instruction: string;
    modifier?: string;
    bearing_after?: number;
    bearing_before?: number;
    location?: [number, number]; // [lng, lat] del punto de giro (turn-by-turn)
}

export interface RouteStep {
    instruction: string;
    distance: number; // meters
    duration: number; // seconds
    name: string; // street name
    maneuver: RouteManeuver;
}

export interface RouteResult {
    distance: number; // meters
    duration: number; // seconds
    geometry: any; // GeoJSON.LineString;
    steps: RouteStep[];
}

export type TransportMode = 'walking' | 'cycling' | 'driving-traffic';

// Llama a Directions a través del PROXY autenticado (token server-side + rate
// limit + tope global). Reenvía la petición idéntica → geometría/tiempos iguales.
// Devuelve el JSON de Mapbox (o null si falla / la para el backend).
async function fetchDirectionsProxy(
    profile: string,
    coords: string,
    alternatives: boolean
): Promise<any | null> {
    try {
        const { data, error } = await supabase.functions.invoke('mapbox-directions', {
            body: { profile, coords, alternatives, language: 'es' },
        });
        if (error) throw error;
        if (data?.error === 'rate_limited' || data?.error === 'budget_blocked') return null;
        return data;
    } catch (e) {
        console.warn('[directions proxy] error:', e);
        return null;
    }
}

// Map our app's transport modes to Mapbox profiles
const PROFILE_MAP: Record<string, string> = {
    walking: 'walking',
    cycling: 'cycling',
    transit: 'driving-traffic', // Mapbox doesn't have transit, we'll use driving as fallback
    driving: 'driving-traffic'
};

// Un cálculo de alternativas puede probar hasta 13 corredores distintos.
// El antiguo límite de 15/min bloqueaba la ruta directa en el segundo intento.
// 60 deja probar varios destinos seguidos; el cupo mensual de 600 llamadas por
// usuario y el límite global del proxy siguen protegiendo el gasto.
const DIRECTIONS_PER_MINUTE = 60;

/**
 * Get a route from Mapbox Directions API
 */
export async function getRoute(
    origin: Coordinate,
    destination: Coordinate,
    mode: string = 'walking'
): Promise<RouteResult | null> {
    if (isBlocked() || !allow('directions', DIRECTIONS_PER_MINUTE)) return null;

    const profile = PROFILE_MAP[mode] || 'walking';
    const coords = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;

    try {
        track('directions');
        const data = await fetchDirectionsProxy(profile, coords, false);

        if (data && data.routes && data.routes.length > 0) {
            const route = data.routes[0];
            return {
                distance: route.distance,
                duration: route.duration,
                geometry: route.geometry,
                steps: route.legs[0].steps.map((step: any) => ({
                    instruction: step.maneuver.instruction || 'Continúa recto',
                    distance: step.distance,
                    duration: step.duration,
                    name: step.name || 'Sin nombre',
                    maneuver: {
                        type: step.maneuver.type,
                        instruction: step.maneuver.instruction || 'Continúa recto',
                        modifier: step.maneuver.modifier,
                        bearing_after: step.maneuver.bearing_after,
                        bearing_before: step.maneuver.bearing_before,
                        location: step.maneuver.location
                    }
                }))
            };
        }
        return null;
    } catch (error) {
        console.error('Error fetching route:', error);
        return null;
    }
}

/**
 * Attempts to get the Safe Route from our proprietary Supabase PostGIS Engine.
 * If data is missing (DB empty), falls back to null.
 */
export async function getSafeRouteFromSupabase(origin: Coordinate, destination: Coordinate): Promise<RouteResult | null> {
    try {
        const { data, error } = await supabase.rpc('get_safe_route_geojson', {
            start_lon: origin.lng,
            start_lat: origin.lat,
            end_lon: destination.lng,
            end_lat: destination.lat
        });

        if (error || !data || !data.features || data.features.length === 0) {
            console.log('[SafeScore Engine] No route found in proprietary DB. Falling back to Mapbox.');
            return null; 
        }

        console.log('[SafeScore Engine] 🎉 Successfully calculated Safe Route via PostGIS!');
        
        // Convert the GeoJSON returned by our RPC to a Mapbox RouteResult shape
        // Note: For MVP, we mock the steps. In production, we'd reverse geocode steps.
        return {
            distance: 0, // We would calculate this in PostGIS
            duration: 0,
            geometry: data.features[0].geometry,
            steps: [{
                instruction: 'Sigue la ruta segura destacada',
                distance: 0,
                duration: 0,
                name: 'Ruta Segura Red Carpet',
                maneuver: { type: 'depart', instruction: 'Inicia ruta segura' }
            }]
        };
    } catch (err) {
        console.error('[SafeScore Engine] Error:', err);
        return null;
    }
}

function getHaversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371e3;
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(Δφ/2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ/2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Distancia directa (línea recta) del trayecto, en km.
export function directDistanceKm(origin: Coordinate, destination: Coordinate): number {
    return getHaversineDistance(origin.lat, origin.lng, destination.lat, destination.lng) / 1000;
}

// Tope de distancia directa razonable por modo (km). Más allá, ese modo no tiene
// sentido: nadie cruza 544 km a pie, y Mapbox devuelve geometrías absurdas.
export const MODE_MAX_DIRECT_KM: Record<string, number> = {
    walking: 40,
    cycling: 80,
};

/**
 * Dado el modo elegido y la distancia directa del trayecto, devuelve el modo
 * MÁS LIGERO que sigue siendo viable (a pie → bici → coche). Si el modo elegido
 * ya es válido, lo devuelve igual. transit/driving no tienen tope (los resuelve
 * el mapa nativo).
 */
export function viableTransportMode(
    mode: 'walking' | 'cycling' | 'transit' | 'driving',
    directKm: number
): 'walking' | 'cycling' | 'transit' | 'driving' {
    if (mode === 'transit' || mode === 'driving') return mode;
    if (mode === 'walking' && directKm <= MODE_MAX_DIRECT_KM.walking) return 'walking';
    if (directKm <= MODE_MAX_DIRECT_KM.cycling) return 'cycling';
    return 'driving';
}

// Un tramo recto de la geometría más largo que esto delata un salto imposible
// a pie/bici: líneas rectas de decenas/cientos de km sobre el mar (p. ej. la
// "ruta" peatonal Barcelona→Elda que Mapbox resuelve pasando por las Baleares
// con un salto de 255 km). Las rutas peatonales/ciclistas reales tienen puntos
// a pocos metros; un hueco de >15 km nunca es un camino andable.
const MAX_SEGMENT_JUMP_M = 15000;

function hasImpossibleJump(route: RouteResult): boolean {
    const coords = route.geometry?.coordinates;
    if (!coords || coords.length < 2) return false;
    for (let i = 0; i < coords.length - 1; i++) {
        if (getHaversineDistance(coords[i][1], coords[i][0], coords[i + 1][1], coords[i + 1][0]) > MAX_SEGMENT_JUMP_M) {
            return true;
        }
    }
    return false;
}

function isValidRoute(route: RouteResult, origin: Coordinate, destination: Coordinate): boolean {
    if (!route.geometry?.coordinates || route.geometry.coordinates.length < 4) return false;
    if (!route.steps || route.steps.length < 2) return false;
    // Rechaza rutas con saltos rectos imposibles (cruces de mar / ferry colado
    // en un perfil peatonal). Esto, por sí solo, mata la "ruta a pie por el mar".
    if (hasImpossibleJump(route)) return false;
    const directDist = getHaversineDistance(origin.lat, origin.lng, destination.lat, destination.lng);
    if (directDist > 0 && route.distance < directDist * 0.7) return false;
    // Tighter cap: reject routes >2.5x the direct distance (was 3.5x — produced knots)
    if (directDist > 0 && route.distance > directDist * 2.5) return false;
    const last = route.geometry.coordinates[route.geometry.coordinates.length - 1];
    if (getHaversineDistance(last[1], last[0], destination.lat, destination.lng) > 300) return false;
    if (hasSignificantBacktracking(route, destination)) return false;
    return true;
}

/**
 * Detects routes that move significantly away from the destination after reaching a near point.
 * This catches the "loop/knot" patterns where the route backtracks nonsensically.
 */
function hasSignificantBacktracking(route: RouteResult, destination: Coordinate): boolean {
    const coords = route.geometry.coordinates;
    if (coords.length < 6) return false;
    let minDistToDest = Infinity;
    let minDistIdx = 0;
    for (let i = 0; i < coords.length; i++) {
        const d = getHaversineDistance(coords[i][1], coords[i][0], destination.lat, destination.lng);
        if (d < minDistToDest) { minDistToDest = d; minDistIdx = i; }
    }
    // If the closest point to destination is NOT in the last 30% of the route, route backtracks
    if (minDistIdx < coords.length * 0.7) return true;
    // Also reject if route wanders >400m away from destination after getting within 200m of it
    let reachedClose = false;
    for (let i = 0; i < coords.length; i++) {
        const d = getHaversineDistance(coords[i][1], coords[i][0], destination.lat, destination.lng);
        if (d < 200) reachedClose = true;
        if (reachedClose && d > 400) return true;
    }
    return false;
}

// ---- València sandbox: authority alerts + barrio scores in routing ----

const CLOSURE_HIT_DISTANCE_M = 30;   // route passes this close to a closed segment → blocked
const VIOLETA_BONUS_RADIUS_M = 150;  // puntos violeta attract the Safest route within this radius
const ROUTE_SAMPLE_STEP = 4;         // score every Nth coordinate (perf; ~10-25 samples/route)

const ALERT_SEVERITY_PENALTY: Record<string, number> = { low: 1, medium: 2.5, high: 5 };

export interface RouteSafetyMetrics {
    blockedByClosure: boolean;
    authorityPenalty: number;   // danger-type authority alerts crossed, severity-weighted
    barrioExposure: number;     // mean barrio danger score (0-100) along the route
    violetaCount: number;       // distinct puntos violeta within bonus radius
}

// Distance in meters from a point to a line segment, using a local
// equirectangular projection (accurate at street scale).
function pointToSegmentMeters(p: number[], a: number[], b: number[]): number {
    const mPerDegLat = 111320;
    const mPerDegLng = 111320 * Math.cos((p[1] * Math.PI) / 180);
    const px = (p[0] - a[0]) * mPerDegLng, py = (p[1] - a[1]) * mPerDegLat;
    const bx = (b[0] - a[0]) * mPerDegLng, by = (b[1] - a[1]) * mPerDegLat;
    const lenSq = bx * bx + by * by;
    const t = lenSq > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / lenSq)) : 0;
    const dx = px - t * bx, dy = py - t * by;
    return Math.sqrt(dx * dx + dy * dy);
}

function minDistanceToLine(coords: number[][], line: GeoJSON.LineString): number {
    let min = Infinity;
    const seg = line.coordinates;
    for (const c of coords) {
        for (let i = 0; i < seg.length - 1; i++) {
            const d = pointToSegmentMeters(c, seg[i], seg[i + 1]);
            if (d < min) min = d;
        }
    }
    return min;
}

export function computeRouteSafetyMetrics(
    route: RouteResult,
    alerts: AuthorityAlert[],
    scoreFeatures: Awaited<ReturnType<typeof loadNeighborhoodScores>>
): RouteSafetyMetrics {
    const coords: number[][] = route.geometry.coordinates;
    let blockedByClosure = false;
    let authorityPenalty = 0;
    let violetaCount = 0;

    for (const alert of alerts) {
        let hit = false;
        if (alert.lat != null && alert.lng != null) {
            const radius = alert.type === 'punto_violeta'
                ? VIOLETA_BONUS_RADIUS_M
                : (alert.radius_m || 100);
            hit = coords.some((c) => getHaversineDistance(c[1], c[0], alert.lat!, alert.lng!) < radius);
        } else if (alert.segment_geojson) {
            hit = minDistanceToLine(coords, alert.segment_geojson) < CLOSURE_HIT_DISTANCE_M;
        }
        if (!hit) continue;

        if (alert.type === 'street_closed') {
            blockedByClosure = true;
        } else if (alert.type === 'punto_violeta') {
            violetaCount++;
        } else {
            authorityPenalty += ALERT_SEVERITY_PENALTY[alert.severity] ?? 2.5;
        }
    }

    let scoreSum = 0;
    let scoreSamples = 0;
    for (let i = 0; i < coords.length; i += ROUTE_SAMPLE_STEP) {
        const s = scoreAtPoint(coords[i][0], coords[i][1], scoreFeatures);
        if (s !== null) { scoreSum += s; scoreSamples++; }
    }

    return {
        blockedByClosure,
        authorityPenalty,
        barrioExposure: scoreSamples > 0 ? scoreSum / scoreSamples : 0,
        violetaCount
    };
}

/**
 * Builds detour waypoints that force the route to go AROUND danger zones sitting
 * on the direct corridor. For each blocking zone we drop a waypoint just past its
 * edge, on the far side from where the zone leans, so Mapbox routes around it.
 * Capped to the 2 worst blockers to bound the number of proxy calls.
 */
function avoidanceWaypointVariants(
    origin: Coordinate,
    destination: Coordinate,
    zones: Array<{ lat: number; lng: number; radius: number }>
): Coordinate[][] {
    const mPerDegLat = 111320;
    const latRef = (origin.lat + destination.lat) / 2;
    const mPerDegLng = 111320 * Math.cos((latRef * Math.PI) / 180);
    const toXY = (p: Coordinate) => ({ x: p.lng * mPerDegLng, y: p.lat * mPerDegLat });
    const toLatLng = (x: number, y: number): Coordinate => ({ lat: y / mPerDegLat, lng: x / mPerDegLng });

    const O = toXY(origin), D = toXY(destination);
    const dx = D.x - O.x, dy = D.y - O.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 1) return [];
    const ux = dx / segLen, uy = dy / segLen;   // unit vector along the route
    const nx = -uy, ny = ux;                     // unit perpendicular (left of travel)

    const blocking: Array<{ left: Coordinate; right: Coordinate; block: number }> = [];
    for (const z of zones) {
        const Z = toXY({ lat: z.lat, lng: z.lng });
        const t = (Z.x - O.x) * ux + (Z.y - O.y) * uy;   // projection along the route
        if (t < 0 || t > segLen) continue;                // zone is not between O and D
        const perp = (Z.x - O.x) * nx + (Z.y - O.y) * ny; // signed perpendicular distance
        const clearance = Math.max((z.radius || 100) + 120, 250);
        if (Math.abs(perp) > clearance) continue;          // corridor already skirts it
        blocking.push({
            // We do not guess which side is walkable (coast, railway, river...).
            // Ask Mapbox for both and let the safety score choose the valid one.
            left: toLatLng(Z.x + nx * clearance, Z.y + ny * clearance),
            right: toLatLng(Z.x - nx * clearance, Z.y - ny * clearance),
            block: clearance - Math.abs(perp)   // deeper intrusion → higher priority
        });
    }
    return blocking
        .sort((a, b) => b.block - a.block)
        .slice(0, 2)
        .flatMap(b => [[b.left], [b.right]]);
}

// Fuerza una ruta paralela DISTINTA con un offset perpendicular MODERADO
// (~300-700m → calle/avenida paralela, limpia). A diferencia de los antiguos
// offsets de hasta 3 km (que hacían "nudos"), esto empuja la ruta un par de
// manzanas y Mapbox la reengancha por un corredor paralelo real. Se usa solo
// como respaldo cuando Mapbox no devuelve ninguna alternativa distinta, para
// garantizar que Inteligente y Rápida nunca sean idénticas.
function forcedParallelVariants(origin: Coordinate, destination: Coordinate): Coordinate[][] {
    const mPerDegLat = 111320;
    const latRef = (origin.lat + destination.lat) / 2;
    const mPerDegLng = 111320 * Math.cos((latRef * Math.PI) / 180);
    const ox = origin.lng * mPerDegLng, oy = origin.lat * mPerDegLat;
    const dx = destination.lng * mPerDegLng - ox;
    const dy = destination.lat * mPerDegLat - oy;
    const length = Math.hypot(dx, dy);
    if (length < 1) return [];
    const nx = -dy / length, ny = dx / length;
    const point = (fraction: number, offset: number): Coordinate => ({
        lng: (ox + dx * fraction + nx * offset) / mPerDegLng,
        lat: (oy + dy * fraction + ny * offset) / mPerDegLat,
    });
    const off = Math.max(300, Math.min(700, length * 0.14));
    return [
        [point(0.5, off)],
        [point(0.5, -off)],
        [point(0.4, off), point(0.6, off)],
        [point(0.4, -off), point(0.6, -off)],
    ];
}

function routesAreEquivalent(a: RouteResult, b: RouteResult): boolean {
    const ac: number[][] = a.geometry.coordinates;
    const bc: number[][] = b.geometry.coordinates;
    if (ac.length < 2 || bc.length < 2) return false;

    // Comparing the same array indexes is unreliable because Mapbox inserts a
    // different number of geometry points in otherwise identical roads. Measure
    // instead how much of each polyline lies within one street-width of the other.
    const overlapRatio = (source: number[][], target: number[][]) => {
        const sampleCount = Math.min(18, source.length);
        let overlapping = 0;
        for (let i = 0; i < sampleCount; i++) {
            const index = Math.round((source.length - 1) * i / Math.max(sampleCount - 1, 1));
            const point = source[index];
            let nearest = Infinity;
            for (let j = 0; j < target.length - 1; j++) {
                nearest = Math.min(nearest, pointToSegmentMeters(point, target[j], target[j + 1]));
            }
            if (nearest < 35) overlapping++;
        }
        return overlapping / sampleCount;
    };

    return overlapRatio(ac, bc) >= 0.8 && overlapRatio(bc, ac) >= 0.8;
}

export async function getAlternativeRoutes(
    origin: Coordinate,
    destination: Coordinate,
    baseMode: string = 'walking'
): Promise<{
    safe: (RouteResult & { dangerCount: number }) | null;
    fast: (RouteResult & { dangerCount: number }) | null;
}> {
    const profile = PROFILE_MAP[baseMode] || 'walking';

    const fetchWithWaypoints = async (waypoints: Coordinate[]): Promise<RouteResult[]> => {
        if (isBlocked() || !allow('directions', DIRECTIONS_PER_MINUTE)) return [];
        const coords = [origin, ...waypoints, destination]
            .map(p => `${p.lng},${p.lat}`)
            .join(';');

        try {
            track('directions');
            const data = await fetchDirectionsProxy(profile, coords, true);
            if (!data || !data.routes || data.routes.length === 0) return [];
            return data.routes.map((route: any) => ({
                distance: route.distance,
                duration: route.duration,
                geometry: route.geometry,
                steps: route.legs.flatMap((leg: any) => leg.steps.map((step: any) => ({
                    instruction: step.maneuver.instruction || 'Continúa',
                    distance: step.distance,
                    duration: step.duration,
                    name: step.name || '',
                    maneuver: step.maneuver
                })))
            }));
        } catch {
            return [];
        }
    };

    try {
        const isWalking = baseMode === 'walking';

        // bbox around the trip, padded ~1km, to fetch authority alerts once
        const pad = 0.01;
        const bbox = {
            minLng: Math.min(origin.lng, destination.lng) - pad,
            minLat: Math.min(origin.lat, destination.lat) - pad,
            maxLng: Math.max(origin.lng, destination.lng) + pad,
            maxLat: Math.max(origin.lat, destination.lat) + pad
        };

        // STEP 1 — fetch the safety data FIRST so we can build waypoints that
        // actively route AROUND the danger zones on the direct corridor.
        const [
            { data: dangerZones },
            authorityAlerts,
            scoreFeatures,
        ] = await Promise.all([
            // mirrored authority alerts (authority_alert_id set) are already
            // penalised via authorityPenalty — exclude them here to avoid
            // counting the same alert twice
            isWalking ? supabase.from('danger_zones').select('*').is('authority_alert_id', null).or(`expires_at.gte.${new Date().toISOString()},expires_at.is.null`) : Promise.resolve({ data: [] }),
            isWalking ? getLiveAuthorityAlerts(bbox.minLng, bbox.minLat, bbox.maxLng, bbox.maxLat) : Promise.resolve([]),
            isWalking ? loadNeighborhoodScores() : Promise.resolve([]),
        ]);

        // STEP 2 — targeted detours around blocking danger zones (walking only).
        // Solo rodeamos alertas MALAS; las buenas (acceso seguro, zona inclusiva,
        // autoridades) no se esquivan.
        const avoidanceVariants = (isWalking && dangerZones)
            ? avoidanceWaypointVariants(
                origin,
                destination,
                (dangerZones as any[])
                    .filter(z => !isPositiveIncident(z.description))
                    .map(z => ({ lat: z.lat, lng: z.lng, radius: z.radius || 100 }))
            )
            : [];
        // Los desvíos laterales artificiales eran la causa principal de los "nudos"
        // (zig-zags): forzaban a Mapbox a salirse de la ruta lógica para tocar un
        // punto perpendicular. Ahora SOLO desviamos para rodear una zona de peligro
        // real; si no hay peligro, nos fiamos de la ruta directa + las alternativas
        // REALES de Mapbox (alternatives:true), que siguen calles de verdad.
        const waypointVariants = avoidanceVariants;

        // STEP 3 — fetch the direct route + every waypoint variant in parallel.
        const [directRoutes, ...waypointRouteSets] = await Promise.all([
            fetchWithWaypoints([]),
            ...waypointVariants.map(wps => fetchWithWaypoints(wps))
        ]);

        const allRawRoutes = [directRoutes, ...waypointRouteSets].flat();
        // Descartar rodeos excesivos: un waypoint lateral que obliga a un bucle
        // ("nudos"/cruces raros) genera una ruta mucho más larga que la directa.
        // Cualquier ruta >1,8× la directa se descarta (la directa siempre pasa).
        const directDistance = directRoutes.reduce(
            (min, r) => Math.min(min, r.distance),
            Infinity
        );
        const maxDetour = Number.isFinite(directDistance) ? directDistance * 1.4 : Infinity;
        const allRoutes = allRawRoutes.filter(
            r => isValidRoute(r, origin, destination) && r.distance <= maxDetour
        );

        // Cuenta zonas cruzadas separando MALAS (a evitar) de BUENAS (a preferir).
        // La ruta segura solo esquiva las malas; las buenas (acceso seguro, zona
        // inclusiva, autoridades presentes) suman un pequeño bonus, no penalizan.
        const countZoneIntersections = (route: RouteResult) => {
            const result = { bad: 0, good: 0 };
            if (!route.geometry || !dangerZones) return result;
            const coords = route.geometry.coordinates;
            dangerZones.forEach((zone: any) => {
                const hit = coords.some((c: any) =>
                    getHaversineDistance(c[1], c[0], zone.lat, zone.lng) < (zone.radius || 100)
                );
                if (!hit) return;
                if (isPositiveIncident(zone.description)) result.good++;
                else result.bad++;
            });
            return result;
        };

        // Deduplicate using several points along the geometry. Comparing only
        // the midpoint collapsed genuinely different long routes.
        type ScoredRoute = RouteResult & { dangerCount: number; goodCount: number; safety: RouteSafetyMetrics };
        const uniqueRoutes: ScoredRoute[] = [];
        for (const route of allRoutes) {
            const isDuplicate = uniqueRoutes.some(u => routesAreEquivalent(route, u));
            if (!isDuplicate) {
                const zc = countZoneIntersections(route);
                uniqueRoutes.push({
                    ...route,
                    dangerCount: zc.bad,
                    goodCount: zc.good,
                    safety: computeRouteSafetyMetrics(route, authorityAlerts, scoreFeatures)
                });
            }
        }

        if (uniqueRoutes.length === 0) {
            return { safe: null, fast: null };
        }

        // Active street closures are impassable: drop blocked routes when an
        // open alternative exists (never leave the user without a route).
        const openRoutes = uniqueRoutes.filter(r => !r.safety.blockedByClosure);
        const candidates = openRoutes.length > 0 ? openRoutes : uniqueRoutes;
        type ScoredR = typeof candidates[number];
        if (openRoutes.length === 0 && uniqueRoutes.some(r => r.safety.blockedByClosure)) {
            console.warn('[Routing] All routes cross an active closure — returning best effort.');
        }

        const violetaWeight = isNightTime() ? 4 : 2;

        // "Peligro real" = SOLO señales explícitas y fiables: zonas de peligro
        // reportadas + alertas de autoridad, menos los bonus de puntos violeta y
        // zonas buenas. El score de BARRIO se EXCLUYE aquí a propósito: es escaso y
        // ruidoso fuera de las ciudades sembradas (p. ej. Barcelona) y NUNCA debe,
        // por sí solo, justificar un rodeo — eso era lo que hacía que la ruta
        // "inteligente" fuera en realidad más larga y peor.
        const hardDanger = (r: ScoredRoute) =>
            r.dangerCount * 5
            + r.safety.authorityPenalty
            - r.safety.violetaCount * violetaWeight
            - r.goodCount * 2;

        // Composite = peligro real + exposición de barrio (solo como desempate
        // entre rutas que YA empatan en peligro real).
        const compositeDanger = (r: ScoredRoute) =>
            hardDanger(r) + r.safety.barrioExposure / 10;

        const byDuration = [...candidates].sort((a, b) => a.duration - b.duration);
        const fastestRoute = byDuration[0];

        // GARANTÍA de dos rutas distintas — con matices para no arruinar la
        // Inteligente: si NINGÚN candidato difiere de la más rápida, forzamos una
        // alternativa paralela SOLO en trayectos de ≥10 min. En trayectos cortos
        // un rodeo forzado se enreda y "deja de ser inteligente", así que ahí se
        // permite que se solapen. Además solo aceptamos la forzada si NO se alarga
        // demasiado (≤1,3× la rápida); si el único paralelo es un lío, no se añade.
        const pool: ScoredR[] = [...candidates];
        const hasDistinct = pool.some(r => r !== fastestRoute && !routesAreEquivalent(r, fastestRoute));
        const LONG_ENOUGH_TO_FORCE = 600; // segundos (10 min)
        if (!hasDistinct && fastestRoute.duration >= LONG_ENOUGH_TO_FORCE) {
            const forcedSets = await Promise.all(
                forcedParallelVariants(origin, destination).map(wps => fetchWithWaypoints(wps))
            );
            for (const route of forcedSets.flat()) {
                if (!isValidRoute(route, origin, destination)) continue;
                // Rechazar rodeos que se enredan: la Inteligente no puede ser mucho
                // más larga que la rápida solo por ser "distinta".
                if (route.duration > fastestRoute.duration * 1.3) continue;
                if (Number.isFinite(directDistance) && route.distance > directDistance * 1.35) continue;
                if (pool.some(u => routesAreEquivalent(route, u))) continue;
                const zc = countZoneIntersections(route);
                pool.push({
                    ...route,
                    dangerCount: zc.bad,
                    goodCount: zc.good,
                    safety: computeRouteSafetyMetrics(route, authorityAlerts, scoreFeatures),
                });
            }
        }

        const byDanger = [...pool].sort((a, b) => {
            const h = hardDanger(a) - hardDanger(b);
            if (Math.abs(h) > 0.01) return h;           // evitar peligro real manda
            const c = compositeDanger(a) - compositeDanger(b);
            if (Math.abs(c) > 0.01) return c;           // luego barrio
            return a.duration - b.duration;             // luego la más rápida
        });
        const safestCandidate = byDanger[0];

        // Un rodeo SOLO se muestra como "Inteligente" cuando reduce el peligro REAL
        // de forma apreciable respecto a la más rápida. Si no hay nada que evitar,
        // no inventamos un camino más largo/retorcido: la ruta más lista ES la
        // directa. Esto elimina los nudos inútiles y que la "inteligente" sea peor.
        const MEANINGFUL_GAIN = 3;        // ~ una alerta/zona de peligro evitada
        const MAX_SMART_DETOUR = 1.35;    // nunca >35% más lenta que la rápida
        const reducesRealDanger =
            hardDanger(safestCandidate) <= hardDanger(fastestRoute) - MEANINGFUL_GAIN
            && !routesAreEquivalent(safestCandidate, fastestRoute)
            && safestCandidate.duration <= fastestRoute.duration * MAX_SMART_DETOUR;

        let safeRoute: ScoredRoute;
        if (reducesRealDanger) {
            safeRoute = safestCandidate;   // el rodeo compensa: evita peligro real
        } else {
            // Nada relevante que evitar, pero SIEMPRE ofrecemos dos rutas distintas
            // cuando es posible: cogemos la mejor alternativa REAL de Mapbox (sigue
            // calles, nunca zig-zag), priorizando la más segura y luego la más
            // corta. Ya están acotadas a ≤1,4× la directa, así que no hay rodeos
            // absurdos. Solo si Mapbox no devolvió NINGUNA alternativa distinta,
            // Inteligente = la más rápida (idénticas, inevitable).
            const distinctAlts = pool
                .filter(r => r !== fastestRoute && !routesAreEquivalent(r, fastestRoute))
                .sort((a, b) => {
                    const h = hardDanger(a) - hardDanger(b);
                    if (Math.abs(h) > 0.01) return h;           // más segura primero
                    const c = compositeDanger(a) - compositeDanger(b);
                    if (Math.abs(c) > 0.01) return c;           // luego mejor barrio
                    return a.duration - b.duration;             // luego más corta
                });
            // La Inteligente NO debe enredarse: si la mejor alternativa distinta es
            // bastante más larga que la rápida (y no evita peligro real), es mejor
            // que se solapen que mostrar un rodeo que "deja de ser inteligente".
            const alt = distinctAlts[0];
            safeRoute = (alt && alt.duration <= fastestRoute.duration * 1.35)
                ? alt
                : fastestRoute;
        }

        // Modalidades: Segura (safe) y Rápida (fast), dentro de Rutas Inteligentes.
        return {
            fast: fastestRoute,
            safe: safeRoute
        };

    } catch (error) {
        console.error('Error fetching alternative routes:', error);
        return { safe: null, fast: null };
    }
}

/**
 * Format duration from seconds to human readable string
 */
export function formatDuration(seconds: number): string {
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) {
        return `${minutes} min`;
    }
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    return `${hours}h ${remainingMinutes}min`;
}

/**
 * Format distance from meters to human readable string
 */
export function formatDistance(meters: number): string {
    const useMiles = localStorage.getItem('use_miles') === 'true';
    if (useMiles) {
        const miles = meters * 0.000621371;
        if (miles < 0.1) {
            const feet = Math.round(meters * 3.28084);
            return `${feet} ft`;
        }
        return `${miles.toFixed(1)} mi`;
    } else {
        if (meters < 1000) {
            return `${Math.round(meters)} m`;
        }
        return `${(meters / 1000).toFixed(1)} km`;
    }
}

// Barcelona locations - Felipe II 229 area
export const LOCATIONS = {
    HOME: { lat: 41.4088, lng: 2.1890, name: 'Casa (Felipe II)' },
    CENTRAL_PARK: { lat: 41.4120, lng: 2.1850, name: 'Parc del Clot' },
    WORK: { lat: 41.4030, lng: 2.1740, name: 'Oficina' },
    GYM: { lat: 41.4050, lng: 2.1920, name: 'Gimnasio' },
    UNIVERSITY: { lat: 41.3880, lng: 2.1130, name: 'Universidad' }
};
