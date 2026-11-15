import { beforeEach,expect,it,vi } from 'vitest';
const mocks=vi.hoisted(()=>({start:vi.fn(),stop:vi.fn(),permission:vi.fn(),gps:vi.fn(),watch:vi.fn(),clear:vi.fn()}));
vi.mock('@capacitor/core',()=>({Capacitor:{isNativePlatform:()=>true}}));
vi.mock('../services/nativeBackgroundLocation',()=>({startNativeTracking:mocks.start}));
vi.mock('../services/consentedGeolocation',()=>({Geolocation:{requestPermissions:mocks.permission,getCurrentPosition:mocks.gps,watchPosition:mocks.watch,clearWatch:mocks.clear}}));
vi.mock('../services/supabaseClient',()=>({supabase:{from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:null})})})})}}));
import { startLocationTracking } from '../services/locationService';
beforeEach(()=>{vi.clearAllMocks();mocks.start.mockResolvedValue({stop:mocks.stop});});
it('starts native uploads without waiting for a foreground GPS fix',async()=>{
 const handle=await startLocationTracking('user');expect(handle.mode).toBe('native');
 expect(mocks.gps).not.toHaveBeenCalled();expect(mocks.watch).not.toHaveBeenCalled();expect(mocks.permission).not.toHaveBeenCalled();
 await handle.stop();expect(mocks.stop).toHaveBeenCalledOnce();
});
it('explicitly labels the fallback as foreground so it can be recovered',async()=>{
 mocks.start.mockResolvedValue(null);mocks.gps.mockRejectedValue(new Error('GPS timeout'));mocks.watch.mockResolvedValue('watch-id');
 const handle=await startLocationTracking('user');expect(handle.mode).toBe('foreground');expect(mocks.watch).toHaveBeenCalledOnce();
 await handle.stop();expect(mocks.clear).toHaveBeenCalledWith({id:'watch-id'});
});
