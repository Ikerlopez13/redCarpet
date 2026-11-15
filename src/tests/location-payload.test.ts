import { describe,it,expect } from 'vitest';
import { normalizeNativeLocation } from '../../supabase/functions/ingest-location/locationPayload';
const now=Date.parse('2026-09-30T10:00:00Z');
const fix={coords:{latitude:41,longitude:2,accuracy:10},timestamp:'2026-09-30T09:00:00Z',battery:{level:.75}};
describe('native queued locations',()=>{
 it('preserves capture time when an offline device reconnects',()=>{
  const row=normalizeNativeLocation(fix,'user',now);
  expect(row?.created_at).toBe('2026-09-30T09:00:00.000Z'); expect(row?.battery_level).toBe(75);
 });
 it('does not reject a position when native battery is unknown',()=>{
  expect(normalizeNativeLocation({...fix,battery:{level:-1}},'user',now)?.battery_level).toBeNull();
  expect(normalizeNativeLocation({...fix,battery:{level:2}},'user',now)?.battery_level).toBeNull();
 });
 it('rejects missing or invented future dates and invalid coordinates',()=>{
  expect(normalizeNativeLocation({...fix,timestamp:undefined},'user',now)).toBeNull();
  expect(normalizeNativeLocation({...fix,timestamp:'2027-01-01'},'user',now)).toBeNull();
  expect(normalizeNativeLocation({...fix,coords:{latitude:NaN,longitude:2}},'user',now)).toBeNull();
 });
});
