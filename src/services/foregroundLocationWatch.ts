import { App } from '@capacitor/app';
import { Geolocation } from '@capacitor/geolocation';
import type { PositionOptions, WatchPositionCallback } from '@capacitor/geolocation';

// UI watches must not keep a second GPS session alive behind Transistor.
// Serialize transitions so a watch resolving after background/cleanup is cleared.
export async function foregroundLocationWatch(options: PositionOptions, callback: WatchPositionCallback) {
    let disposed = false;
    let active = false;
    let watchId: string | null = null;
    let queue = Promise.resolve();
    const reconcile = () => {
        queue = queue.then(async () => {
            if ((!active || disposed) && watchId !== null) {
                await Geolocation.clearWatch({ id: watchId });
                watchId = null;
            }
            if (active && !disposed && watchId === null) {
                const id = await Geolocation.watchPosition(options, (position, error) => {
                    if (active && !disposed) callback(position, error);
                });
                if (!active || disposed) await Geolocation.clearWatch({ id });
                else watchId = id;
            }
        }).catch(error => { if (!disposed) callback(null, error); });
        return queue;
    };
    let stateChanged = false;
    const listener = await App.addListener('appStateChange', state => {
        stateChanged = true;
        active = state.isActive;
        void reconcile();
    });
    try {
        const state = await App.getState();
        if (!stateChanged) active = state.isActive;
        await reconcile();
    } catch (error) {
        disposed = true;
        await listener.remove();
        await reconcile();
        throw error;
    }
    return async () => {
        disposed = true;
        await listener.remove();
        await reconcile();
    };
}
