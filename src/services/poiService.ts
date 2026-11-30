// POI Service — lugares cercanos para el mapa.
//
// SIN COSTE: antes consultaba la API de Geocoding v5 de Mapbox (8 llamadas por
// carga de mapa, facturables). Ahora sale de nuestra propia tabla
// `business_listings` de Supabase. No se hace NINGUNA llamada a Mapbox
// Geocoding desde aquí (ni v5 ni v6): está prohibido por coste.
import { supabase } from './supabaseClient';

// ── POI cache: coarse grid (2 decimal ≈ 1 km) + category, 30-min TTL ──
const _poiCache = new Map<string, { data: POI[]; expiresAt: number }>();
const POI_TTL_MS = 30 * 60 * 1000;

export interface POI {
    id: string;
    name: string;
    category: string;
    categoryIcon: string;
    address: string;
    lat: number;
    lng: number;
    distance?: number; // in meters
}

export type POICategory = 'restaurant' | 'cafe' | 'shop' | 'park' | 'hospital' | 'pharmacy' | 'gym' | 'bar' | 'hotel' | 'university' | 'monument' | 'museum';

const categoryConfig: Record<POICategory, { icon: string; label: string; types: string[] }> = {
    restaurant: { icon: 'restaurant', label: 'Restaurante', types: ['restaurant', 'food'] },
    cafe: { icon: 'local_cafe', label: 'Cafetería', types: ['cafe', 'coffee'] },
    shop: { icon: 'shopping_bag', label: 'Tienda', types: ['shop', 'store', 'supermarket'] },
    park: { icon: 'park', label: 'Parque', types: ['park', 'garden', 'recreation'] },
    hospital: { icon: 'local_hospital', label: 'Hospital', types: ['hospital', 'clinic'] },
    pharmacy: { icon: 'medication', label: 'Farmacia', types: ['pharmacy'] },
    gym: { icon: 'fitness_center', label: 'Gimnasio', types: ['gym', 'fitness'] },
    bar: { icon: 'sports_bar', label: 'Bar', types: ['bar', 'pub'] },
    hotel: { icon: 'hotel', label: 'Hotel', types: ['hotel', 'lodging'] },
    university: { icon: 'school', label: 'Universidad', types: ['university', 'college', 'school'] },
    monument: { icon: 'account_balance', label: 'Monumento', types: ['monument', 'landmark', 'attraction'] },
    museum: { icon: 'museum', label: 'Museo', types: ['museum'] },
};

export type POICategoryExtended = POICategory | 'landmark' | 'monument' | 'museum' | 'attraction';

/** Mapea la categoría libre de un negocio a una categoría de POI conocida. */
function toPOICategory(raw: string | null | undefined): POICategory {
    const c = (raw ?? '').toLowerCase();
    for (const [id, cfg] of Object.entries(categoryConfig) as [POICategory, typeof categoryConfig[POICategory]][]) {
        if (cfg.types.some(t => c.includes(t))) return id;
    }
    return 'shop';
}

/**
 * Lugares cercanos (negocios destacados de RedCarpet dentro del radio).
 * Gratis: solo consulta Supabase.
 */
export async function getNearbyPOIs(
    lat: number,
    lng: number,
    radiusMeters: number = 2000,
    category?: POICategory
): Promise<POI[]> {
    // ── Cache check ───────────────────────────────────────
    const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)},${radiusMeters},${category ?? 'all'}`;
    const cached = _poiCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) return cached.data;

    try {
        const padLat = radiusMeters / 110_540;
        const padLng = radiusMeters / (111_320 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));

        const { data, error } = await supabase
            .from('business_listings')
            .select('id, name, category, address, lat, lng')
            .eq('is_active', true)
            .gte('lat', lat - padLat).lte('lat', lat + padLat)
            .gte('lng', lng - padLng).lte('lng', lng + padLng)
            .limit(200);
        if (error) throw error;

        const result: POI[] = (data ?? [])
            .map((b: any) => {
                const poiCategory = toPOICategory(b.category);
                return {
                    id: `biz-${b.id}`,
                    name: b.name || 'Lugar',
                    category: poiCategory,
                    categoryIcon: categoryConfig[poiCategory].icon,
                    address: b.address || 'Dirección no disponible',
                    lat: b.lat,
                    lng: b.lng,
                    distance: calculateDistance(lat, lng, b.lat, b.lng),
                } as POI;
            })
            .filter((p: POI) => (!category || p.category === category) && p.distance! <= radiusMeters)
            .sort((a: POI, b: POI) => (a.distance || 0) - (b.distance || 0));

        _poiCache.set(cacheKey, { data: result, expiresAt: Date.now() + POI_TTL_MS });
        return result;
    } catch (e) {
        console.error('Error fetching nearby POIs:', e);
        return [];
    }
}

/**
 * Get POI categories with icons
 */
export function getPOICategories(): { id: POICategory; icon: string; label: string }[] {
    return Object.entries(categoryConfig).map(([id, config]) => ({
        id: id as POICategory,
        icon: config.icon,
        label: config.label,
    }));
}

/**
 * Calculate distance between two points in meters (Haversine formula)
 */
export function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371e3; // Earth's radius in meters
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;

    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
        Math.cos(φ1) * Math.cos(φ2) *
        Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c;
}

/**
 * Format distance for display
 */
export function formatPOIDistance(meters: number): string {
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
