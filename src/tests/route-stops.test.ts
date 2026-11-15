import { describe, it, expect, vi } from 'vitest';
vi.mock('../services/directionsService', () => ({ getRoute: vi.fn(), getAlternativeRoutes: vi.fn() }));
import { getRoute, getAlternativeRoutes } from '../services/directionsService';
import { calculateRouteWithStops } from '../services/routeStopsService';
import { groupRouteBusinesses } from '../utils/routeBusinesses';
const route = (a: any, b: any) => ({ distance: 100, duration: 10, steps: [], geometry: { type: 'LineString', coordinates: [[a.lng,a.lat],[b.lng,b.lat]] } });
describe('businesses along an active route', () => {
 it('uses the whole polyline, excludes distant businesses and deduplicates', () => {
  const near = { id: '1', name: 'Cafe', lat: 41, lng: 2.05 };
  const pins = groupRouteBusinesses([near, {...near,id:'2'}, {...near,id:'3',name:'Far',lat:41.01}], [[2,41],[2.1,41]],18);
  expect(pins).toHaveLength(1); expect(pins[0].representative.id).toBe('1');
  expect(groupRouteBusinesses([near],[],18)).toEqual([]);
 });
 it('groups nearby businesses and limits independent pins', () => {
  const items=Array.from({length:100},(_,i)=>({id:String(i),name:String(i),lat:41,lng:2+i*.001}));
  expect(groupRouteBusinesses(items,[[2,41],[2.1,41]],22)).toHaveLength(35);
  expect(groupRouteBusinesses(items,[[2,41],[2.1,41]],5).length).toBeLessThan(5);
 });
});
describe('route stops',()=>{
 const origin={lat:41,lng:2}, stop={id:'shop',name:'Shop',lat:41,lng:2.01,kind:'business' as const}, destination={lat:41,lng:2.02};
 it('keeps the original destination and safe mode for every leg',async()=>{
  vi.mocked(getAlternativeRoutes).mockImplementation(async(a,b)=>({safe:route(a,b),fast:route(a,b)}) as any);
  const result=await calculateRouteWithStops(origin,[stop],destination,'walking','safe');
  expect(getAlternativeRoutes).toHaveBeenLastCalledWith(stop,destination,'walking');
  expect(result.geometry.coordinates).toEqual([[2,41],[2.01,41],[2.02,41]]);
  expect(result.distance).toBe(200); expect(result.duration).toBe(20);
 });
 it('rejects a partial reroute instead of silently losing the destination',async()=>{
  vi.mocked(getRoute).mockResolvedValueOnce(route(origin,stop) as any).mockResolvedValueOnce(null);
  await expect(calculateRouteWithStops(origin,[stop],destination,'walking','fast')).rejects.toThrow();
 });
});
