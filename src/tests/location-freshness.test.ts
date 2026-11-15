import { expect,it } from 'vitest';
import { keepNewerLocation } from '../utils/locationFreshness';
const old={name:'Old name',lat:1,lng:2,lastLocationAt:'2026-10-01T10:00:00Z',lastUpdate:'10:00',battery:50,speed:null,status:'stationary'};
it('keeps realtime coordinates while applying updated profile data from a slower snapshot',()=>{
 const current={...old,lat:3,lastLocationAt:'2026-10-01T10:01:00Z'};
 const result=keepNewerLocation({...old,name:'New name'},current);
 expect(result.lat).toBe(3);expect(result.name).toBe('New name');expect(result.lastLocationAt).toBe(current.lastLocationAt);
});
it('accepts a newer database snapshot',()=>{
 const next={...old,lat:4,lastLocationAt:'2026-10-01T10:02:00Z'};expect(keepNewerLocation(next,old)).toBe(next);
});
