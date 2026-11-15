vi.mock('../services/foregroundLocationRefresh', () => ({ startForegroundLocationRefresh: vi.fn(async refresh => { await refresh(); return async () => {}; }) }));
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({platform:'android',permission:'always',rpc:vi.fn(),heartbeat:null as null|(()=>Promise<void>),remove:vi.fn(),bg:{destroyLocations:vi.fn(),onHttp:vi.fn(),requestPermission:vi.fn(),onLocation:vi.fn(),onHeartbeat:vi.fn(),ready:vi.fn(),start:vi.fn(),stop:vi.fn(),removeListeners:vi.fn(),getCurrentPosition:vi.fn(),getState:vi.fn(),setConfig:vi.fn(),DESIRED_ACCURACY_HIGH:-1,ACTIVITY_TYPE_OTHER_NAVIGATION:12,LOG_LEVEL_OFF:0}}));
vi.mock('@capacitor/core',()=>({Capacitor:{getPlatform:()=>mocks.platform,isNativePlatform:()=>true}}));
vi.mock('@transistorsoft/capacitor-background-geolocation',()=>({default:mocks.bg}));
vi.mock('../services/supabaseClient',()=>({supabase:{rpc:mocks.rpc}}));
vi.mock('../services/locationPermissionService',()=>({getLocationLevel:async()=>mocks.permission}));
vi.mock('../services/locationDisclosureService',()=>({withLocationDisclosure:async(_scope:any,_check:any,start:any)=>start()}));
vi.mock('../i18n',()=>({default:{t:(key:string)=>key}}));
import { startNativeTracking,setNativeNavigationTracking } from '../services/nativeBackgroundLocation';
beforeEach(async()=>{
 vi.clearAllMocks(); mocks.platform='android';mocks.permission='always';mocks.rpc.mockResolvedValue({data:'test-device-token',error:null});mocks.bg.onHttp.mockReturnValue({remove:mocks.remove}); mocks.bg.ready.mockResolvedValue({enabled:false});mocks.bg.getState.mockResolvedValue({enabled:false});
 mocks.bg.onLocation.mockReturnValue({remove:mocks.remove}); mocks.bg.onHeartbeat.mockImplementation(callback=>{mocks.heartbeat=callback;return {remove:mocks.remove}});
 mocks.bg.getCurrentPosition.mockResolvedValue({}); mocks.bg.stop.mockResolvedValue(undefined); mocks.bg.removeListeners.mockResolvedValue(undefined);
 await setNativeNavigationTracking(false);
});
describe('native location tracking',()=>{
 it('uses motion tracking without periodic GPS polling',async()=>{
  const tracker=await startNativeTracking('user');
  expect(mocks.bg.ready).toHaveBeenCalledWith(expect.objectContaining({distanceFilter:25,pausesLocationUpdatesAutomatically:true,disableStopDetection:false,disableMotionActivityUpdates:false,autoSync:true}));
  expect(mocks.bg.onHeartbeat).not.toHaveBeenCalled();
  expect(mocks.bg.getCurrentPosition).toHaveBeenCalledWith(expect.objectContaining({persist:true,maximumAge:0}));
  await tracker?.stop(); expect(mocks.remove).toHaveBeenCalledTimes(2);
  await mocks.heartbeat?.(); expect(mocks.bg.getCurrentPosition).toHaveBeenCalledTimes(1);
 });
 it('requests Always even when the SDK was already enabled',async()=>{
  mocks.permission='foreground';mocks.bg.ready.mockResolvedValue({enabled:true});
  await startNativeTracking('user');expect(mocks.bg.requestPermission).toHaveBeenCalledTimes(1);
  expect(mocks.bg.start).not.toHaveBeenCalled();
 });
 it('reuses only the current account native credential when reopening offline',async()=>{
  mocks.bg.getState.mockResolvedValue({enabled:true,url:`${import.meta.env.VITE_SUPABASE_URL || ''}/functions/v1/ingest-location`,extras:{rcUserId:'user'},headers:{'x-rc-device-token':'cached'}});
  await startNativeTracking('user');expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.bg.ready).toHaveBeenCalledWith(expect.objectContaining({headers:expect.objectContaining({'x-rc-device-token':'cached'})}));
 });
 it('never reuses another account credential',async()=>{
  mocks.bg.getState.mockResolvedValue({enabled:true,extras:{rcUserId:'another-user'},headers:{'x-rc-device-token':'other-token'}});
  mocks.rpc.mockResolvedValue({data:null,error:{message:'offline'}});
  expect(await startNativeTracking('user')).toBeNull();expect(mocks.bg.destroyLocations).toHaveBeenCalled();expect(mocks.bg.stop).toHaveBeenCalled();expect(mocks.bg.ready).not.toHaveBeenCalled();
 });
 it('never prevents iOS suspension, including navigation',async()=>{
  mocks.platform='ios';await setNativeNavigationTracking(true);await startNativeTracking('user');
  expect(mocks.bg.ready).toHaveBeenCalledWith(expect.objectContaining({distanceFilter:25,preventSuspend:false}));
  mocks.bg.getState.mockResolvedValue({enabled:true});await setNativeNavigationTracking(false);
  expect(mocks.bg.setConfig).toHaveBeenLastCalledWith({preventSuspend:false,distanceFilter:25});
 });
});
