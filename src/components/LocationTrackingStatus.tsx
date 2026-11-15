import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { useTranslation } from 'react-i18next';
import { getNativeTrackingStatus } from '../services/nativeBackgroundLocation';
export function LocationTrackingStatus() {
    const { t } = useTranslation();
    const [status, setStatus] = useState<Awaited<ReturnType<typeof getNativeTrackingStatus>> | null>(null);
    const [error, setError] = useState(false);
    useEffect(() => {
        if (Capacitor.getPlatform() !== 'ios') return;
        let cancelled = false;
        const refresh = async () => {
            if (document.visibilityState === 'hidden') return;
            try { const value = await getNativeTrackingStatus(); if (!cancelled) { setStatus(value); setError(false); } }
            catch { if (!cancelled) setError(true); }
        };
        void refresh();
        const timer = setInterval(refresh, 10_000);
        const listener = App.addListener('appStateChange', state => { if (state.isActive) void refresh(); });
        return () => { cancelled = true; clearInterval(timer); void listener.then(handle => handle.remove()); };
    }, []);
    if (Capacitor.getPlatform() !== 'ios') return null;
    const ready = status?.enabled && status.locationEnabled && status.permission === 'always';
    return <section className="mx-5 mb-6 rounded-2xl border border-white/10 bg-white/5 p-4 text-white" aria-live="polite">
        <h2 className="font-bold">{t('tracking.title')}</h2>
        <p className={`mt-2 text-sm ${ready ? 'text-emerald-300' : 'text-amber-300'}`}>{t(error ? 'tracking.unavailable' : !status ? 'tracking.checking' : ready ? 'tracking.ready' : 'tracking.limited')}</p>
        {status && <><p className="mt-2 text-xs text-white/60">{t('tracking.permission')}: {t(status.permission === 'always' ? 'tracking.always' : 'tracking.not_always')}</p>
        {(!ready || status.precise === false) && <p className="mt-2 text-xs leading-relaxed text-white/70">{t('tracking.instructions')}</p>}
        {status.pending > 0 && <p className="mt-2 text-xs">{t('tracking.pending', { count: status.pending })}</p>}
        {status.lastUploadAt && <p className="mt-2 text-xs text-white/60">{t('tracking.upload', { time: new Date(status.lastUploadAt).toLocaleTimeString() })}</p>}
        {status.lastHttpStatus !== null && status.lastHttpStatus >= 400 && <p className="mt-2 text-xs text-amber-300">{t('tracking.upload_error')}</p>}</>}
    </section>;
}
