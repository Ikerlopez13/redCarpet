import { distanceToPolylineMeters } from './geoProximity';
export interface LocatedBusiness { id: string; name: string; lat: number; lng: number }
export interface BusinessGroup<T> { representative: T; count: number }

/** Filter against the full route, deduplicate, rank, and group nearby pins by zoom. */
export function groupRouteBusinesses<T extends LocatedBusiness>(items: T[], route: [number, number][], zoom: number, radius = 140): BusinessGroup<T>[] {
    if (route.length < 2) return [];
    const seen = new Set<string>();
    const seenIds = new Set<string>();
    const ranked = items.filter(item => {
        if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return false;
        const key = `${item.name.trim().toLowerCase()}:${item.lat.toFixed(5)}:${item.lng.toFixed(5)}`;
        if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng) || seen.has(key) || seenIds.has(item.id)) return false;
        seen.add(key); seenIds.add(item.id); return true;
    }).map(item => ({ item, distance: distanceToPolylineMeters(item, route) }))
      .filter(item => item.distance <= radius).sort((a, b) => a.distance - b.distance);
    const groups = new Map<string, BusinessGroup<T>>();
    const pixels = 48;
    const worldSize = 256 * 2 ** Math.max(0, Math.min(22, zoom));
    for (const { item } of ranked) {
        const latitude = Math.max(-85, Math.min(85, item.lat)) * Math.PI / 180;
        const x = (item.lng + 180) / 360 * worldSize;
        const y = (1 - Math.log(Math.tan(latitude) + 1 / Math.cos(latitude)) / Math.PI) / 2 * worldSize;
        const cell = `${Math.floor(x / pixels)}:${Math.floor(y / pixels)}`;
        const group = groups.get(cell);
        if (group) group.count++;
        else groups.set(cell, { representative: item, count: 1 });
    }
    return Array.from(groups.values()).slice(0, 35);
}
