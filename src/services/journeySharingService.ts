import type { RouteType } from '../config/routeTypes';
import { supabase } from './supabaseClient';

export interface PublicJourney {
  traveler_name: string;
  destination_name: string;
  destination_lat: number;
  destination_lng: number;
  current_lat: number;
  current_lng: number;
  eta: string | null;
  status: 'active' | 'arrived' | 'cancelled' | 'expired';
  started_at: string;
  arrived_at: string | null;
  updated_at: string;
  route_geometry?: [number, number][];
  route_type?: RouteType;
}

export interface ActiveJourneyShare {
  id: string;
  token: string;
  url: string;
}

const PUBLIC_ORIGIN = (import.meta.env.VITE_PUBLIC_APP_URL || 'https://tryredcarpet.com').replace(/\/$/, '');

export async function createJourneyShare(input: {
  userId: string;
  travelerName: string;
  destinationName: string;
  destination: { lat: number; lng: number };
  current: { lat: number; lng: number };
  durationSeconds: number;
  routeGeometry?: [number, number][];
  routeType: RouteType;
}): Promise<ActiveJourneyShare> {
  const eta = new Date(Date.now() + Math.max(0, input.durationSeconds) * 1000).toISOString();
  const { data, error } = await (supabase.from('shared_journeys') as any)
    .insert({
      user_id: input.userId,
      traveler_name: input.travelerName,
      destination_name: input.destinationName,
      destination_lat: input.destination.lat,
      destination_lng: input.destination.lng,
      current_lat: input.current.lat,
      current_lng: input.current.lng,
      eta,
      status: 'active',
      route_geometry: input.routeGeometry || [],
      route_type: input.routeType,
    })
    .select('id, token')
    .single();
  if (error || !data) throw error || new Error('No se pudo compartir el trayecto');
  return { id: data.id, token: data.token, url: `${PUBLIC_ORIGIN}/llegada/${data.token}` };
}

export async function updateJourneyShare(id: string, current: { lat: number; lng: number }, eta?: string) {
  const { error } = await (supabase.from('shared_journeys') as any)
    .update({ current_lat: current.lat, current_lng: current.lng, updated_at: new Date().toISOString(), ...(eta ? { eta } : {}) })
    .eq('id', id);
  if (error) console.warn('[JourneyShare] update failed:', error);
}

export async function finishJourneyShare(id: string, arrived = true) {
  const now = new Date().toISOString();
  await (supabase.from('shared_journeys') as any)
    .update({ status: arrived ? 'arrived' : 'cancelled', arrived_at: arrived ? now : null, updated_at: now })
    .eq('id', id);
}

export async function getPublicJourney(token: string): Promise<PublicJourney | null> {
  const { data, error } = await (supabase.rpc as any)('get_shared_journey', { p_token: token });
  if (error) throw error;
  return (Array.isArray(data) ? data[0] : data) || null;
}
