import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../contexts/AuthContext';
import { registerLocationDisclosure, type LocationScope } from '../services/locationDisclosureService';

export function LocationDisclosure() {
    const { user } = useAuth();
    const { pathname } = useLocation();
    const { t } = useTranslation();
    const [scope, setScope] = useState<LocationScope | null>(null);
    const pending = useRef<((accepted: boolean) => void) | null>(null);
    const excluded = ['/login', '/privacy', '/terms', '/eula'].includes(pathname)
        || pathname.startsWith('/dashboard') || pathname.startsWith('/llegada');

    const answer = (accepted: boolean) => {
        const resolve = pending.current;
        pending.current = null;
        setScope(null);
        resolve?.(accepted);
    };

    // Runs before map/primer effects. Missing UI always fails closed.
    useLayoutEffect(() => {
        if (!user || excluded) return;
        const unregister = registerLocationDisclosure(user.id, requested => new Promise(resolve => {
            pending.current = resolve;
            setScope(requested);
        }));
        return () => {
            unregister();
            pending.current?.(false);
            pending.current = null;
            setScope(null);
        };
    }, [user?.id, excluded, pathname]);

    useLayoutEffect(() => {
        if (!scope) return;
        const onEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') { event.preventDefault(); answer(false); }
        };
        window.addEventListener('keydown', onEscape);
        let disposed = false;
        let remove: (() => void) | undefined;
        if (Capacitor.getPlatform() === 'android') {
            void import('@capacitor/app').then(async ({ App }) => {
                const listener = await App.addListener('backButton', () => answer(false));
                if (disposed) void listener.remove();
                else remove = () => { void listener.remove(); };
            });
        }
        return () => { disposed = true; remove?.(); window.removeEventListener('keydown', onEscape); };
    }, [scope]);

    if (!scope) return null;
    return createPortal(
        <div className="fixed inset-0 z-[100000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-5"
            role="dialog" aria-modal="true" aria-labelledby="location-disclosure-title" aria-describedby="location-disclosure-body">
            <section className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl border border-primary/25 bg-card-dark p-6 text-white shadow-2xl shadow-primary/10">
                <div className="mb-5 flex items-center gap-3">
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                        <MapPin className="h-6 w-6" aria-hidden="true" />
                    </span>
                    <h2 id="location-disclosure-title" className="text-2xl font-bold leading-tight">{t(`location_disclosure.${scope}_title`)}</h2>
                </div>
                <div id="location-disclosure-body" className="space-y-4 text-base leading-relaxed text-zinc-300">
                    <p>{t(`location_disclosure.${scope}_body`)}</p>
                    <p>{t(`location_disclosure.${scope}_control`)}</p>
                </div>
                <button autoFocus type="button" onClick={() => answer(true)} className="mt-6 w-full rounded-xl bg-primary px-4 py-4 font-bold text-white transition-colors hover:bg-primary/90 active:bg-primary/80">
                    {t('location_disclosure.accept')}
                </button>
                <button type="button" onClick={() => answer(false)} className="mt-3 w-full rounded-xl border border-white/15 px-4 py-3 font-medium text-white/70 transition-colors hover:bg-white/5">
                    {t('location_disclosure.decline')}
                </button>
            </section>
        </div>, document.body,
    );
}
