import { getAlternativeRoutes, getRoute, type Coordinate, type RouteResult } from './directionsService';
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
    const legs: RouteResult[] = [];
    for (let i = 0; i < points.length - 1; i++) {
        const leg = type === 'safe'
            ? (await getAlternativeRoutes(points[i], points[i + 1], transport)).safe
            : await getRoute(points[i], points[i + 1], transport);
        if (!leg) throw new Error('Could not calculate all route legs');
        legs.push(leg);
    }
    return joinRouteLegs(legs);
}
