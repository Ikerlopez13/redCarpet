import { Capacitor } from '@capacitor/core';
import { hasLocationDisclosure } from '../services/locationDisclosureService';
import { useEffect } from 'react';
import { App } from '@capacitor/app';
import { useLocation } from 'react-router-dom';
import { ensureLocationTracking, useAuth } from '../contexts/AuthContext';

/** Start only after onboarding. Location services enforce disclosure before any access. */
export function PermissionsPrimer() {
    const { pathname } = useLocation();
    const { user } = useAuth();
    const complete = user?.profile?.onboarding_completed || localStorage.getItem('onboarding_complete') === 'true';
    const excluded = ['/onboarding', '/login', '/privacy', '/terms', '/eula'].includes(pathname)
        || pathname.startsWith('/dashboard') || pathname.startsWith('/llegada');
    useEffect(() => {
        if (!user || !complete || excluded) return;
        let cancelled = false;
        void (async () => {
            // An upgrade may leave the old SDK enabled even before this JS session starts.
            if (Capacitor.isNativePlatform() && !hasLocationDisclosure('background')) {
                const { default: BG } = await import('@transistorsoft/capacitor-background-geolocation');
                await BG.stop();
            }
            if (!cancelled) await ensureLocationTracking(user.id);
        })().catch(error => console.info('[Location] Tracking not started:', error.message));
        // Recover a foreground fallback after connectivity or Settings changes.
        // Never stop tracking merely because the app enters the background.
        const recover = () => {
            if (!cancelled && hasLocationDisclosure('background')) {
                void ensureLocationTracking(user.id, true).catch(() => {});
            }
        };
        window.addEventListener('online', recover);
        const listener = App.addListener('appStateChange', state => { if (state.isActive) recover(); });
        return () => { cancelled = true; window.removeEventListener('online', recover); void listener.then(handle => handle.remove()); };
    }, [user?.id, complete, excluded]);
    return null;
}
