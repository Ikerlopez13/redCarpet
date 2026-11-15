import { foregroundLocationWatch } from './foregroundLocationWatch';
import { Geolocation as NativeGeolocation } from '@capacitor/geolocation';
import type { GeolocationPlugin, PermissionStatus } from '@capacitor/geolocation';
import { Capacitor } from '@capacitor/core';
import { LocationConsentError, withLocationDisclosure } from './locationDisclosureService';

const foregroundGranted = (status: PermissionStatus) => status.location === 'granted' || status.coarseLocation === 'granted';

async function requestForeground(): Promise<PermissionStatus> {
    return withLocationDisclosure('foreground', async () => {
        if (!Capacitor.isNativePlatform()) return false;
        return !foregroundGranted(await NativeGeolocation.checkPermissions());
    }, async () => {
        if (!Capacitor.isNativePlatform()) return { location: 'granted', coarseLocation: 'granted' };
        const current = await NativeGeolocation.checkPermissions();
        return foregroundGranted(current) ? current : NativeGeolocation.requestPermissions({ permissions: ['location'] });
    });
}

async function requireForeground() {
    const status = await requestForeground();
    if (!foregroundGranted(status)) throw new LocationConsentError('Location permission denied');
}

const foregroundWatches = new Map<string, () => Promise<void>>();
let nextWatchId = 0;

/** All app location access goes through the same disclosure/permission boundary. */
export const Geolocation: GeolocationPlugin = {
    checkPermissions: () => NativeGeolocation.checkPermissions(),
    requestPermissions: () => requestForeground(),
    getCurrentPosition: async options => {
        await requireForeground();
        return NativeGeolocation.getCurrentPosition(options);
    },
    watchPosition: async (options, callback) => {
        await requireForeground();
        if (!Capacitor.isNativePlatform()) return NativeGeolocation.watchPosition(options, callback);
        const stop = await foregroundLocationWatch(options, callback);
        const id = `foreground-${++nextWatchId}`;
        foregroundWatches.set(id, stop);
        return id;
    },
    clearWatch: async options => {
        const stop = foregroundWatches.get(options.id);
        if (stop) { foregroundWatches.delete(options.id); await stop(); }
        else await NativeGeolocation.clearWatch(options);
    },
};
