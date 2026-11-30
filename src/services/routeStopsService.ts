import { getAlternativeRoutes, getRouteThrough, type Coordinate, type RouteResult } from './directionsService';
import type { RouteType } from '../config/routeTypes';
export interface RouteStop extends Coordinate { id: string; name: string; kind: 'business' | 'poi' }

export function joinRouteLegs(legs: RouteResult[]): RouteResult {
    if (!legs.length) throw new Error('No route legs');
    return {
        distance: legs.reduce((sum, leg) => sum + leg.distance, 0),
        duration: legs.reduce((sum, leg) => sum + leg.duration, 0),
        geometry: { type: 'LineString', coordinates: legs.flatMap((leg, index) => index ? leg.geometry.coordinates.slice(1) : leg.geometry.coordinates) },
        steps: legs.flatMap(leg => leg.steps),
    };
}

/** Keep the original destination and preserve the selected route mode on every leg. */
export async function calculateRouteWithStops(origin: Coordinate, stops: RouteStop[], destination: Coordinate, transport: string, type: RouteType): Promise<RouteResult> {
    if (stops.length > 5) throw new Error('Maximum five pending stops');
    const points = [origin, ...stops, destination];

    // Ruta rápida con paradas: UNA sola petición a Directions (antes eran N
    // peticiones, una por tramo, todas facturables).
    if (type !== 'safe') {
        const route = await getRouteThrough(points, transport);
        if (!route) throw new Error('Could not calculate route');
        return route;
    }

    // Ruta segura: se mantiene tramo a tramo porque cada tramo esquiva zonas de riesgo.
    const legs: RouteResult[] = [];
    for (let i = 0; i < points.length - 1; i++) {
        const leg = (await getAlternativeRoutes(points[i], points[i + 1], transport)).safe;
        if (!leg) throw new Error('Could not calculate all route legs');
        legs.push(leg);
    }
    return joinRouteLegs(legs);
}
