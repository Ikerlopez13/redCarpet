import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Map, Settings, BatteryFull, Wifi, Signal, Users, Crown, ShieldAlert } from 'lucide-react';
import clsx from 'clsx';
import { useAuth } from '../../contexts/AuthContext';

import { Capacitor } from '@capacitor/core';
import { startSOSPreview, stopSOSPreview } from '../../services/sosService';
import { AppLoader } from './AppLoader';
import { useHoldToTrigger } from '../../hooks/useHoldToTrigger';
import { SOS_HOLD_DURATION_MS } from '../../hooks/holdController';

// Simple Error Boundary for Native Debugging
class ErrorBoundary extends React.Component<{ children: React.ReactNode, t?: any }, { hasError: boolean, error: any }> {
    constructor(props: any) {
        super(props);
        this.state = { hasError: false, error: null };
    }
    static getDerivedStateFromError(error: any) {
        return { hasError: true, error };
    }
    componentDidCatch(error: any, errorInfo: any) {
        console.error("🚨 REACT CRASH:", error, errorInfo);
    }
    render() {
        if (this.state.hasError) {
            const t = this.props.t || ((key: string) => key);
            return (
                <div className="p-8 bg-red-900 text-white h-full flex flex-col items-center justify-center text-center">
                    <h1 className="text-2xl font-bold mb-4">{t('shell.error_title')}</h1>
                    <pre className="text-[10px] text-red-200 bg-black/50 p-4 rounded-lg overflow-auto max-w-full">
                        {this.state.error?.toString()}
                    </pre>
                    <button 
                        onClick={() => window.location.reload()}
                        className="mt-6 px-6 py-2 bg-white text-red-900 rounded-full font-bold"
                    >
                        {t('shell.restart_app')}
                    </button>
                </div>
            );
        }
        return this.props.children;
    }
}

export const MobileShell: React.FC = () => {
    const { t } = useTranslation();
    const { isLoading: isAuthLoading } = useAuth();
    const location = useLocation();
    const isNative = Capacitor.isNativePlatform();
    const isFullScreenRoute = ['/navigate', '/transit-navigate'].includes(location.pathname);

    // Do not mount the shell or bottom-nav at all while authentication restores.
    // This removes the one-frame flash of its text beneath the startup loader.
    if (isAuthLoading) return <AppLoader />;

    // If native (iOS/Android), disable the mock shell and render full screen
    if (isNative) {
        const isEmergencyLive = location.pathname === '/emergency-live';
        
        return (
            <div className={clsx(
                "h-[100dvh] w-screen overflow-hidden flex flex-col relative",
                isEmergencyLive ? "bg-transparent" : "bg-background-dark"
            )}>
                {/* Content Area */}
                <div className={clsx(
                    "flex-1 overflow-y-auto no-scrollbar relative flex flex-col",
                    // El mapa ('/') se extiende bajo la isla/Dynamic Island (más mapa visible).
                    // Su buscador y controles ya compensan la safe-area por su cuenta.
                    !isFullScreenRoute && location.pathname !== '/' && "pt-safe-top",
                    isEmergencyLive ? "bg-transparent" : "bg-background-dark",
                    !['/login', '/onboarding'].includes(location.pathname) && !isFullScreenRoute && "pb-[84px] pb-safe-bottom"
                )}>
                    <ErrorBoundary t={t}>
                        <Outlet />
                    </ErrorBoundary>
                </div>

                {/* Bottom Navigation */}
                {!['/login', '/onboarding'].includes(location.pathname) && !isFullScreenRoute && <BottomNav />}
            </div>
        );
    }

    return (
        // Main Container - Black Background
        <div className="h-[100dvh] w-full bg-[#050505] flex items-center justify-center p-4 md:p-8 font-sans overflow-hidden relative selection:bg-primary selection:text-white">
            {/* Ambient Background Effects - Cleaned for Production */}
            <div className="fixed inset-0 pointer-events-none overflow-hidden">
                <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] bg-slate-900/20 rounded-full blur-[100px]"></div>
            </div>

            <div className="relative z-10 flex flex-col md:flex-row items-center gap-12 md:gap-24">

                {/* External Logo (Desktop/Presentation view) */}
                <div className="hidden md:flex flex-col items-center md:items-start gap-4">
                    <img
                        src="/logo.png"
                        alt="Urban Guide Logo"
                        className="w-32 h-auto drop-shadow-2xl"
                    />
                </div>

                {/* iPhone Frame Container */}
                <div className="relative mx-auto border-gray-900 dark:border-gray-900 bg-gray-900 border-[14px] rounded-[3rem] shadow-xl md:h-[932px] md:w-[430px] h-full w-full max-w-[430px] shrink-0 transform transition-transform duration-700 hover:scale-[1.01]">

                    {/* Inner Screen Container */}
                    <div className="h-full w-full overflow-hidden rounded-[2rem] bg-background-dark relative z-20 flex flex-col">

                        {/* Splash Screen Removed */}

                        {/* Dynamic Island / Notch */}
                        <div className="absolute top-0 left-1/2 transform -translate-x-1/2 h-[35px] w-[120px] bg-black rounded-b-[18px] z-50 pointer-events-none mt-[11px] flex items-center justify-center">
                            <div className="w-[80px] h-[35px] relative">
                                <div className="absolute top-[8px] right-[10px] w-3 h-3 bg-[#1a1a1a] rounded-full opacity-60"></div>
                            </div>
                        </div>

                        {/* Status Bar */}
                        <div className="absolute top-0 left-0 w-full h-12 px-6 flex justify-between items-center z-40 pointer-events-none text-white mix-blend-difference">
                            <div className="flex items-center gap-1.5 pl-4">
                                <span className="text-sm font-semibold">9:41</span>
                                <span className="material-symbols-outlined text-[14px] animate-pulse" title={t('shell.location_monitored')}>near_me</span>
                            </div>
                            <div className="flex gap-1.5 items-center pr-4">
                                <Signal size={16} fill="currentColor" />
                                <Wifi size={16} />
                                <BatteryFull size={20} fill="currentColor" />
                            </div>
                        </div>

                        {/* Content Area */}
                        <div className={clsx(
                            "flex-1 overflow-y-auto no-scrollbar relative flex flex-col bg-background-dark",
                            !isFullScreenRoute && "pt-8",
                            !['/login', '/onboarding'].includes(location.pathname) && !isFullScreenRoute && "pb-[84px]"
                        )}>
                            <ErrorBoundary t={t}>
                                <Outlet />
                            </ErrorBoundary>
                        </div>

                        {/* Bottom Navigation */}
                        {!['/login', '/onboarding'].includes(location.pathname) && !isFullScreenRoute && <BottomNav />}
                    </div>

                    {/* Hardware Buttons */}
                    <div className="h-[32px] w-[3px] bg-gray-800 absolute -left-[17px] top-[115px] rounded-l-lg border border-gray-700"></div>
                    <div className="h-[46px] w-[3px] bg-gray-800 absolute -left-[17px] top-[170px] rounded-l-lg border border-gray-700"></div>
                    <div className="h-[46px] w-[3px] bg-gray-800 absolute -left-[17px] top-[225px] rounded-l-lg border border-gray-700"></div>
                    <div className="h-[64px] w-[3px] bg-gray-800 absolute -right-[17px] top-[200px] rounded-r-lg border border-gray-700"></div>

                    {/* Screen Glare */}
                    <div className="absolute top-0 right-0 bottom-0 left-0 rounded-[3rem] pointer-events-none shadow-[inset_0_0_2px_2px_rgba(255,255,255,0.1)] z-40"></div>
                </div>

                {/* Mobile-only logo (optional) */}
                <div className="md:hidden absolute top-4 left-4">
                    <img
                        src="/logo.png"
                        alt="Urban Guide Logo"
                        className="w-12 h-auto opacity-80"
                    />
                </div>
            </div>
        </div>
    );
};

/** Un toque más corto que esto se trata como "tap", no como intento de mantener. */
const SOS_TAP_MAX_MS = 600;
/** Háptica creciente durante la pulsación (fracciones de la duración total). */
const SOS_HAPTIC_STEPS = [0.14, 0.3, 0.44, 0.57, 0.69, 0.79, 0.88, 0.95];

const BottomNav = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const { t } = useTranslation();
    const [overlay, setOverlay] = useState<'hidden' | 'holding' | 'triggered'>('hidden');
    const [showTapConfirm, setShowTapConfirm] = useState(false);
    const hapticTimersRef = useRef<number[]>([]);
    const overlayTimerRef = useRef<number | null>(null);
    const pressStartedAtRef = useRef(0);
    const pointerUpAtRef = useRef(0);
    const triggeredThisPressRef = useRef(false);
    const cameraGrantedRef = useRef(false);
    const cameraPrewarmedRef = useRef(false);
    const expansionRef = useRef<HTMLDivElement>(null);
    const progressRef = useRef<HTMLDivElement>(null);
    const holdContentRef = useRef<HTMLDivElement>(null);

    const clearHaptics = () => {
        hapticTimersRef.current.forEach(id => window.clearTimeout(id));
        hapticTimersRef.current = [];
    };

    // El permiso de cámara se consulta FUERA del gesto. Si aún no está concedido,
    // la cámara no se toca durante la pulsación: el diálogo del sistema cancelaba
    // el toque y el primer intento de SOS "no hacía nada".
    const refreshCameraPermission = () => {
        if (!Capacitor.isNativePlatform()) return;
        void import('@capacitor/camera')
            .then(({ Camera }) => Camera.checkPermissions())
            .then(status => { cameraGrantedRef.current = status.camera === 'granted'; })
            .catch(() => { cameraGrantedRef.current = false; });
    };

    useEffect(() => {
        refreshCameraPermission();
        // Precarga de la pantalla de SOS: así completar el gesto nunca espera a
        // descargar/parsear el chunk.
        void import('../../pages/SOSActivePage').catch(() => {});
    }, []);

    /** Activa el SOS. Único punto de entrada: gesto de 3 s y botón de confirmación. */
    const fireSOS = (source: 'bottom-nav-hold' | 'bottom-nav-confirm') => {
        if (Capacitor.isNativePlatform()) {
            void import('@capacitor/haptics').then(({ Haptics, NotificationType }) =>
                Haptics.notification({ type: NotificationType.Success })
            ).catch(() => {});
        }
        let activeSOS: Record<string, unknown> | null = null;
        try {
            const raw = localStorage.getItem('redcarpet_active_sos');
            const parsed = raw ? JSON.parse(raw) : null;
            if (parsed?.alertId) activeSOS = parsed;
        } catch { /* sesión corrupta → se trata como SOS nuevo */ }

        if (activeSOS) {
            // Ya hay un SOS en curso: volver a su pantalla, sin crear otro aviso.
            navigate('/emergency-live', { state: { ...activeSOS, resumed: true } });
            return;
        }
        // La pantalla de SOS crea el aviso y arranca la cámara EN PARALELO; aquí
        // no se espera a nada (ni red, ni cámara, ni ubicación).
        navigate('/emergency-live', {
            state: {
                autoStartSOS: true,
                source,
                reason: 'security',
                mode: 'visible',
                triggeredAt: Date.now(),
            },
            replace: true,
        });
    };

    const hold = useHoldToTrigger({
        durationMs: SOS_HOLD_DURATION_MS,
        onHoldStart: () => {
            if (overlayTimerRef.current !== null) window.clearTimeout(overlayTimerRef.current);
            setOverlay('holding');
            cameraPrewarmedRef.current = false;
            if (cameraGrantedRef.current) {
                // Solo con permiso ya concedido: calentar la cámara detrás de la
                // animación para que la transición a la grabación sea inmediata.
                cameraPrewarmedRef.current = true;
                void startSOSPreview({ selfieVisible: false });
            }
            if (Capacitor.isNativePlatform()) {
                void import('@capacitor/haptics').then(({ Haptics, ImpactStyle }) =>
                    Haptics.impact({ style: ImpactStyle.Light })
                ).catch(() => {});
                clearHaptics();
                SOS_HAPTIC_STEPS.forEach((fraction, index) => {
                    hapticTimersRef.current.push(window.setTimeout(() => {
                        void import('@capacitor/haptics').then(({ Haptics, ImpactStyle }) =>
                            Haptics.impact({ style: index >= 5 ? ImpactStyle.Heavy : ImpactStyle.Medium })
                        ).catch(() => {});
                    }, Math.round(SOS_HOLD_DURATION_MS * fraction)));
                });
            }
        },
        onHoldCancel: () => {
            clearHaptics();
            setOverlay('hidden');
            if (cameraPrewarmedRef.current) {
                cameraPrewarmedRef.current = false;
                void stopSOSPreview();
            }
            refreshCameraPermission();
        },
        onTrigger: () => {
            clearHaptics();
            triggeredThisPressRef.current = true;
            setOverlay('triggered');
            fireSOS('bottom-nav-hold');
            // El rojo a pantalla completa tapa el cambio de pantalla un instante.
            overlayTimerRef.current = window.setTimeout(() => {
                overlayTimerRef.current = null;
                setOverlay('hidden');
            }, 220);
        },
    });

    // Las animaciones son SOLO feedback visual: el disparo lo decide el
    // temporizador del controlador. Se lanzan cuando el overlay ya está montado
    // (useLayoutEffect), no con requestAnimationFrame encadenados.
    useLayoutEffect(() => {
        if (overlay !== 'holding') return;
        const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const animations: Animation[] = [];
        const expansion = expansionRef.current;
        if (expansion?.animate && !reduceMotion) {
            animations.push(expansion.animate([
                { transform: 'translate3d(-50%, 0, 0) scale(1)' },
                { transform: 'translate3d(-50%, 0, 0) scale(3.2)', offset: 0.38 },
                { transform: 'translate3d(-50%, 0, 0) scale(41)' },
            ], { duration: SOS_HOLD_DURATION_MS, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }));
        }
        const progress = progressRef.current;
        if (progress?.animate) {
            animations.push(progress.animate(
                [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
                { duration: SOS_HOLD_DURATION_MS, easing: 'linear', fill: 'forwards' },
            ));
        }
        const content = holdContentRef.current;
        if (content?.animate && !reduceMotion) {
            animations.push(content.animate([
                { opacity: 0, transform: 'translate3d(0, 8px, 0) scale(0.96)' },
                { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ], { duration: 320, delay: 90, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' }));
        }
        return () => animations.forEach(animation => animation.cancel());
    }, [overlay]);

    // Red de seguridad: si el `pointerup` no llega al botón (el sistema cancela
    // el toque, la app pasa a segundo plano, aparece un diálogo nativo...), la
    // pulsación se cancela igualmente. Nunca queda un disparo "fantasma".
    const holdRelease = hold.release;
    const isHolding = hold.state === 'holding';
    useEffect(() => {
        if (!isHolding) return;
        const release = () => holdRelease();
        const onVisibility = () => { if (document.hidden) holdRelease(); };
        window.addEventListener('pointerup', release, true);
        window.addEventListener('pointercancel', release, true);
        window.addEventListener('blur', release);
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            window.removeEventListener('pointerup', release, true);
            window.removeEventListener('pointercancel', release, true);
            window.removeEventListener('blur', release);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [isHolding, holdRelease]);

    useEffect(() => () => {
        clearHaptics();
        if (overlayTimerRef.current !== null) window.clearTimeout(overlayTimerRef.current);
    }, []);

    const handleSOSClick = (now: number) => {
        if (hold.state === 'holding' || hold.state === 'triggered') return;
        // ¿Este `click` es el final de un toque (llega pegado al `pointerup`)?
        const fromPointer = now - pointerUpAtRef.current < 400;
        if (fromPointer) {
            // El click que sigue a un disparo no es un tap nuevo.
            if (triggeredThisPressRef.current) return;
            // Si el usuario mantuvo un rato y soltó, ya vio "suelta para cancelar".
            if (pointerUpAtRef.current - pressStartedAtRef.current >= SOS_TAP_MAX_MS) return;
        }
        // Tap corto, teclado o lector de pantalla (VoiceOver/TalkBack, donde
        // mantener 3 s es difícil): activación alternativa CON confirmación.
        setShowTapConfirm(true);
    };

    const tabs = [
        { icon: Map, label: t('nav.map'), path: '/' },
        { icon: Users, label: t('nav.contacts'), path: '/contacts' },
        { icon: ShieldAlert, label: t('nav.sos'), path: '/emergency' },
        { icon: Crown, label: t('nav.premium'), path: '/subscription' },
        { icon: Settings, label: t('nav.settings'), path: '/settings' },
    ];

    return (
        <>
        {overlay !== 'hidden' && (
            <div className="fixed inset-0 z-[9999] pointer-events-none flex items-center justify-center overflow-hidden">
                <div
                    ref={expansionRef}
                    className="absolute left-1/2 bottom-[46px] size-16 rounded-full bg-[#ff3131]"
                    style={{
                        transform: overlay === 'triggered'
                            ? 'translate3d(-50%, 0, 0) scale(41)'
                            : 'translate3d(-50%, 0, 0) scale(1)',
                        transformOrigin: 'center center',
                        willChange: 'transform',
                        backfaceVisibility: 'hidden'
                    }}
                />
                <div ref={holdContentRef} className="relative z-10 text-center text-white px-8 will-change-transform" role="status" aria-live="assertive">
                    <ShieldAlert className="mx-auto mb-4" size={42} aria-hidden="true" />
                    <p className="text-xl font-black uppercase tracking-tight">
                        {overlay === 'triggered' ? t('sos_hold.activated') : t('sos_hold.hold_title')}
                    </p>
                    {overlay === 'holding' && (
                        <>
                            <div className="mx-auto mt-5 h-1.5 w-48 overflow-hidden rounded-full bg-white/25" aria-hidden="true">
                                <div
                                    ref={progressRef}
                                    className="h-full w-full rounded-full bg-white"
                                    style={{ transform: 'scaleX(0)', transformOrigin: 'left center', willChange: 'transform' }}
                                />
                            </div>
                            <p className="mt-3 text-[10px] font-bold uppercase tracking-[0.25em] text-white/80">
                                {t('sos_hold.release_to_cancel')}
                            </p>
                        </>
                    )}
                </div>
            </div>
        )}
        {showTapConfirm && (
            <div
                className="fixed inset-0 z-[9998] flex items-center justify-center p-6 bg-black/80 backdrop-blur-md"
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="sos-tap-confirm-title"
                aria-describedby="sos-tap-confirm-body"
            >
                <div className="w-full max-w-[340px] bg-[#141414] border border-white/10 rounded-3xl p-7 text-center shadow-2xl">
                    <div className="size-16 rounded-2xl bg-red-600/20 border border-red-500/30 flex items-center justify-center mx-auto mb-5">
                        <ShieldAlert size={30} className="text-red-500" aria-hidden="true" />
                    </div>
                    <h2 id="sos-tap-confirm-title" className="text-2xl font-black text-white mb-2">{t('sos_hold.confirm_title')}</h2>
                    <p id="sos-tap-confirm-body" className="text-white/60 text-sm mb-7">{t('sos_hold.confirm_body')}</p>
                    <div className="flex gap-3">
                        <button
                            autoFocus
                            onClick={() => setShowTapConfirm(false)}
                            className="flex-1 h-14 rounded-2xl bg-white/10 text-white font-black uppercase tracking-widest text-sm active:scale-95 transition-transform focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                        >
                            {t('sos_hold.confirm_cancel')}
                        </button>
                        <button
                            onClick={() => { setShowTapConfirm(false); fireSOS('bottom-nav-confirm'); }}
                            className="flex-1 h-14 rounded-2xl bg-red-600 text-white font-black uppercase tracking-widest text-sm active:scale-95 transition-transform focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                        >
                            {t('sos_hold.confirm_activate')}
                        </button>
                    </div>
                </div>
            </div>
        )}
        <div className="redcarpet-bottom-nav h-[84px] w-full bg-background-dark/80 backdrop-blur-xl border-t border-white/5 grid grid-cols-5 items-center px-2 pb-4 pt-2 z-40 absolute bottom-0 shadow-[0_-10px_20px_rgba(0,0,0,0.4)]">
            {tabs.map((tab) => {
                const isSOS = tab.path === '/emergency';
                const isActive = location.pathname === tab.path || (isSOS && location.pathname === '/emergency-live');

                return (
                    <button
                        key={tab.path}
                        type="button"
                        aria-label={isSOS ? t('sos_hold.aria_label') : undefined}
                        onPointerDown={isSOS ? (event) => {
                            if (event.pointerType === 'mouse' && event.button !== 0) return;
                            // Capturar el puntero en el propio botón: el `pointerup`
                            // llega aquí aunque el dedo se mueva o cambie el DOM.
                            try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* no soportado */ }
                            pressStartedAtRef.current = Date.now();
                            triggeredThisPressRef.current = false;
                            hold.press();
                        } : undefined}
                        onPointerUp={isSOS ? () => { pointerUpAtRef.current = Date.now(); hold.release(); } : undefined}
                        onPointerCancel={isSOS ? () => hold.release() : undefined}
                        onContextMenu={isSOS ? (event) => event.preventDefault() : undefined}
                        onClick={() => {
                            if (isSOS) {
                                handleSOSClick(Date.now());
                                return;
                            }
                            navigate(tab.path);
                        }}
                        style={isSOS ? { WebkitTouchCallout: 'none', WebkitUserSelect: 'none' } : undefined}
                        className={clsx(
                            "flex flex-col items-center gap-1 transition-all relative",
                            isActive ? "text-primary" : (isSOS ? "text-red-500" : "text-slate-500 hover:text-slate-300"),
                            isSOS && "scale-110 touch-none select-none"
                        )}
                    >
                        {/* El contenido del botón SOS NO cambia durante la pulsación:
                            sustituir el nodo que se está tocando hacía que iOS
                            perdiera el final del gesto. */}
                        <div className={clsx(
                            "flex items-center justify-center transition-all",
                            isSOS ? "size-14 rounded-full bg-primary shadow-[0_0_25px_rgba(255,49,49,0.6)] -mt-10 mb-2 text-white animate-pulse pointer-events-none" : "size-10"
                        )}>
                            <tab.icon
                                size={isSOS ? 32 : 24}
                                strokeWidth={isActive || isSOS ? 2.5 : 2}
                                fill={(isActive || isSOS) ? "currentColor" : "none"}
                                fillOpacity={isSOS ? 1 : 0.2}
                                aria-hidden="true"
                            />
                        </div>
                        <span className={clsx(
                            "text-[10px] font-bold transition-all",
                            isSOS ? "font-black tracking-tighter uppercase text-primary brightness-125 pointer-events-none" : (isActive ? "translate-y-0" : "opacity-70")
                        )}>
                            {tab.label}
                        </span>
                    </button>
                );
            })}
        </div>
        </>
    );
};
