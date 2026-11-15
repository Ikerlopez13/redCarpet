import { supabase } from './supabaseClient';
export interface ProgressBadge { id: string; routesRequired: number; icon: string; unlocked: boolean }
export interface UserProgress { points: number; routes: number; reports: number; contributions: number; badges: ProgressBadge[] }
export interface RouteCompletion extends UserProgress { awarded: number; newCompletion: boolean; newBadges: string[] }
export async function getProgress(): Promise<UserProgress> {
    const { data, error } = await supabase.rpc('get_my_progress');
    if (error) throw error;
    return data as UserProgress;
}
export async function beginRoute(id: string, destination: { lat: number; lng: number }, distance: number) {
    const { error } = await supabase.rpc('begin_route_session', { p_id: id, p_lat: destination.lat, p_lng: destination.lng, p_distance: distance });
    if (error) throw error;
}
export async function completeRoute(id: string): Promise<RouteCompletion> {
    const { data, error } = await supabase.rpc('complete_route_session', { p_id: id });
    if (error) throw error;
    window.dispatchEvent(new Event('redcarpet:progress'));
    return data as RouteCompletion;
}
