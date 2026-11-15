import { useEffect, useMemo, useState } from 'react';
import { Marker } from 'react-map-gl/mapbox';
import { Store } from 'lucide-react';
import { supabase } from '../../services/supabaseClient';
import { groupRouteBusinesses } from '../../utils/routeBusinesses';
import type { BusinessListing } from './BusinessDetailModal';

interface BusinessMarkersProps {
  onBusinessClick?: (biz: BusinessListing) => void;
  onClusterClick?: (point: { lat: number; lng: number }) => void;
  zoom?: number;
  routeCoords?: [number, number][] | null;
  maxDistanceMeters?: number;
}

export function BusinessMarkers({ onBusinessClick, onClusterClick, zoom = 16, routeCoords, maxDistanceMeters = 140 }: BusinessMarkersProps) {
  const [businesses, setBusinesses] = useState<BusinessListing[]>([]);
  useEffect(() => {
    setBusinesses([]);
    if (!routeCoords || routeCoords.length < 2) return;
    let cancelled = false;
    const lngs = routeCoords.map(p => p[0]), lats = routeCoords.map(p => p[1]);
    const padLat = maxDistanceMeters / 110_540;
    const padLng = maxDistanceMeters / (111_320 * Math.max(.05, Math.cos(Math.max(...lats.map(Math.abs)) * Math.PI / 180)));
    const load = async () => {
      const { data, error } = await supabase.from('business_listings')
        .select('id, name, description, category, address, lat, lng, phone, website')
        .eq('is_active', true)
        .gte('lat', Math.min(...lats) - padLat).lte('lat', Math.max(...lats) + padLat)
        .gte('lng', Math.min(...lngs) - padLng).lte('lng', Math.max(...lngs) + padLng)
        .limit(1000);
      if (!cancelled && !error) setBusinesses(data || []);
    };
    void load();
    return () => { cancelled = true; };
  }, [routeCoords, maxDistanceMeters]);
  const groups = useMemo(() => groupRouteBusinesses(businesses, routeCoords || [], zoom, maxDistanceMeters), [businesses, routeCoords, zoom, maxDistanceMeters]);
  return <>{groups.map(({ representative: business, count }) => (
    <Marker key={business.id} latitude={business.lat} longitude={business.lng} anchor="center" style={{ zIndex: 1 }}>
      <button type="button" aria-label={count > 1 ? `${business.name} +${count - 1}` : business.name}
        onClick={event => { event.stopPropagation(); count > 1 && zoom < 19 && onClusterClick ? onClusterClick(business) : onBusinessClick?.(business); }}
        className="flex items-center gap-1 rounded-full border border-amber-200/60 bg-amber-100 px-2 py-2 text-amber-950 shadow-md">
        <Store size={16} />{count > 1 && <span className="text-xs font-bold">{count}</span>}
      </button>
    </Marker>
  ))}</>;
}
