import { describe, it, expect, vi } from 'vitest';

vi.mock('../services/supabaseClient', () => ({ supabase: {} }));
vi.mock('../services/mapboxBudget', () => ({ isBlocked: () => false, track: () => {} }));
vi.mock('../services/rateLimiter', () => ({ allow: () => true }));
vi.mock('../services/citySafetyService', () => ({
    loadNeighborhoodScores: async () => [],
    scoreAtPoint: () => null,
    getLiveAuthorityAlerts: async () => [],
    isNightTime: () => false,
}));

import { hasLoop, type RouteResult } from '../services/directionsService';

const route = (coords: number[][]): RouteResult => ({
    distance: 0, duration: 0, steps: [], geometry: { type: 'LineString', coordinates: coords },
});
const line = (from: number[], to: number[], n: number) =>
    Array.from({ length: n + 1 }, (_, i) => [from[0] + (to[0] - from[0]) * i / n, from[1] + (to[1] - from[1]) * i / n]);

describe('hasLoop', () => {
    it('una ruta recta no es un bucle', () => {
        expect(hasLoop(route(line([-0.37, 39.47], [-0.36, 39.47], 200)))).toBe(false);
    });

    it('ida y vuelta por la misma calle es un bucle', () => {
        const ida = line([-0.37, 39.47], [-0.365, 39.47], 100);
        const vuelta = line([-0.365, 39.47], [-0.37, 39.47], 100);
        expect(hasLoop(route([...ida, ...vuelta]))).toBe(true);
    });

    it('dar la vuelta a una manzana entera es un bucle', () => {
        const a = [-0.37, 39.47], b = [-0.368, 39.47], c = [-0.368, 39.472], d = [-0.37, 39.472];
        const manzana = [...line(a, b, 40), ...line(b, c, 40), ...line(c, d, 40), ...line(d, a, 40)];
        expect(hasLoop(route(manzana))).toBe(true);
    });
});
