import { describe, it, expect, vi, beforeEach } from 'vitest';

// Zona de peligro sobre el corredor directo; la ruta B la esquiva por el norte.
const mocks = vi.hoisted(() => ({
    invoke: vi.fn(),
    zones: [{ lat: 39.47, lng: -0.365, radius: 100, description: 'Robo - denuncia', authority_alert_id: null }] as any[],
}));
let routesToReturn: any[] = [];

vi.mock('../services/supabaseClient', () => {
    // `mocks` viene de vi.hoisted
    const chain: any = {
        select() { return chain; },
        is() { return chain; },
        or() { return chain; },
        then(resolve: any) { resolve({ data: mocks.zones }); },
    };
    return { supabase: { from: () => chain, functions: { invoke: mocks.invoke } } };
});
vi.mock('../services/mapboxBudget', () => ({ isBlocked: () => false, track: () => {} }));
vi.mock('../services/rateLimiter', () => ({ allow: () => true }));
vi.mock('../services/citySafetyService', () => ({
    loadNeighborhoodScores: async () => [],
    scoreAtPoint: () => null,
    getLiveAuthorityAlerts: async () => [],
    isNightTime: () => false,
}));

import { getAlternativeRoutes } from '../services/directionsService';

const origin = { lat: 39.47, lng: -0.37 };
const destination = { lat: 39.47, lng: -0.36 };

const line = (from: number[], to: number[], n: number) =>
    Array.from({ length: n + 1 }, (_, i) => [from[0] + (to[0] - from[0]) * i / n, from[1] + (to[1] - from[1]) * i / n]);
const apiRoute = (coords: number[][], distance: number, duration: number) => ({
    distance,
    duration,
    geometry: { type: 'LineString', coordinates: coords },
    legs: [{ steps: [
        { distance: distance / 2, duration: duration / 2, name: 'A', maneuver: { type: 'depart', instruction: 'Sal' } },
        { distance: distance / 2, duration: duration / 2, name: 'B', maneuver: { type: 'arrive', instruction: 'Llega' } },
    ] }],
});

describe('getAlternativeRoutes: rápida vs inteligente', () => {
    beforeEach(() => {
        mocks.invoke.mockReset();
        mocks.invoke.mockImplementation(async () => ({ data: { routes: routesToReturn }, error: null }));
    });

    it('la inteligente evita la zona de peligro, es distinta de la rápida y tarda ≤25 % más', async () => {
        const direct = line([origin.lng, origin.lat], [destination.lng, destination.lat], 60)
            .map(([lng, lat]) => [lng, lat]);
        // A: rápida, cruza la zona de peligro (39.47, -0.365)
        const A = apiRoute(direct, 900, 600);
        // B: rodeo por el norte (~550 m), no cruza la zona, +20 % de tiempo
        const north = (t: number) => (t < 0.5 ? t * 2 : (1 - t) * 2) * 0.005;
        const B = apiRoute(Array.from({ length: 61 }, (_, i) => {
            const t = i / 60;
            return [origin.lng + (destination.lng - origin.lng) * t, origin.lat + north(t)];
        }), 1100, 720);
        routesToReturn = [A, B];

        const result = await getAlternativeRoutes(origin, destination, 'walking');

        expect(result.fast).not.toBeNull();
        expect(result.safe).not.toBeNull();
        expect(result.fast!.duration).toBe(600);            // la más rápida
        expect(result.safe!.duration).toBe(720);            // la rodeada
        expect(result.safe!.dangerCount).toBe(0);           // evita la zona
        expect(result.safe!.safeReason).toBe('safer');
        expect(result.fast!.dangerCount).toBe(1);
    });

    it('usa como máximo 1 petición si la rápida no tiene peligro', async () => {
        mocks.zones = []; // sin zonas de peligro: no deben pedirse desvíos
        const straight = line([origin.lng, origin.lat], [destination.lng, destination.lat], 60);
        routesToReturn = [apiRoute(straight, 900, 600)];
        mocks.invoke.mockClear();
        await getAlternativeRoutes({ lat: 39.4705, lng: -0.37 }, { lat: 39.4705, lng: -0.36 }, 'walking');
        expect(mocks.invoke.mock.calls.length).toBeLessThanOrEqual(1);
    });
});
