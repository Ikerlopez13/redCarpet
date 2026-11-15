/** Add future route modes here only when their calculation and UI are implemented. */
export const ROUTE_TYPES = {
    safe: { labelKey: 'route.safe_route', color: '#22C55E', icon: 'shield' },
    fast: { labelKey: 'route.fast_route', color: '#FF3131', icon: 'bolt' },
} as const;
export type RouteType = keyof typeof ROUTE_TYPES;
export const ROUTE_TYPE_IDS = Object.keys(ROUTE_TYPES) as RouteType[];
export type RouteOptions<T> = Record<RouteType, T>;
export function isRouteType(value: unknown): value is RouteType {
    return typeof value === 'string' && Object.hasOwn(ROUTE_TYPES, value);
}
