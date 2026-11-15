import { App } from '@capacitor/app';

/** Fresh fixes while the app is visible, without keeping it awake in background. */
export async function startForegroundLocationRefresh(refresh: () => Promise<unknown>) {
    let active = false;
    let stopped = false;
    let inFlight = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const tick = async () => {
        if (!active || stopped || inFlight) return;
        inFlight = true;
        try { await refresh(); }
        catch (error) { console.warn('[BG] foreground refresh failed', error); }
        finally { inFlight = false; }
    };
    const apply = (isActive: boolean) => {
        active = isActive;
        clearInterval(timer);
        if (active && !stopped) {
            void tick();
            timer = setInterval(() => void tick(), 15_000);
        }
    };
    let changed = false;
    const listener = await App.addListener('appStateChange', state => {
        changed = true;
        apply(state.isActive);
    });
    try {
        const state = await App.getState();
        if (!changed) apply(state.isActive);
    } catch (error) {
        stopped = true;
        clearInterval(timer);
        await listener.remove();
        throw error;
    }
    return async () => {
        stopped = true;
        active = false;
        clearInterval(timer);
        await listener.remove();
    };
}
