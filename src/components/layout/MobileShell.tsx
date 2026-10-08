import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Map, Settings, BatteryFull, Wifi, Signal, Users, Crown, ShieldAlert } from 'lucide-react';
import clsx from 'clsx';
import { useAuth } from '../../contexts/AuthContext';
import { useSOS } from '../../contexts/SOSContext';

import { Capacitor } from '@capacitor/core';
import { startSOSPreview, stopSOSPreview } from '../../services/sosService';
import { AppLoader } from './AppLoader';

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

const BottomNav = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const { t } = useTranslation();
    const { user } = useAuth();
    const { openSOSModal } = useSOS();
    const [isActivating, setIsActivating] = useState(false);
    const holdFrameRef = useRef<number | null>(null);
    const holdAnimationRef = useRef<Animation | null>(null);
    const holdContentAnimationRef = useRef<Animation | null>(null);
    const hapticTimersRef = useRef<number[]>([]);
    const holdTriggeredRef = useRef(false);
    const activeSOSRef = useRef<Record<string, unknown> | null>(null);
    const cameraPrewarmRef = useRef<Promise<boolean> | null>(null);
    const expansionRef = useRef<HTMLDivElement>(null);
    const holdContentRef = useRef<HTMLDivElement>(null);
    const holdCopyRef = useRef<HTMLParagraphElement>(null);

    const resetSOSHoldVisuals = () => {
        holdAnimationRef.current?.cancel();
        holdAnimationRef.current = null;
        holdContentAnimationRef.current?.cancel();
        holdContentAnimationRef.current = null;
        hapticTimersRef.current.forEach(window.clearTimeout);
        hapticTimersRef.current = [];
        if (expansionRef.current) {
            expansionRef.current.style.transform = 'translate3d(-50%, 0, 0) scale(1)';
        }
        if (holdCopyRef.current) {
            holdCopyRef.current.textContent = 'Mantén pulsado para activar SOS';
        }
        setIsActivating(false);
    };

    const cancelSOSHold = () => {
        // Releasing after the animation completed is NOT a cancellation. The
        // previous delayed reset changed this flag too early, so pointer-up
        // stopped the already-running camera and the native view turned white.
        if (holdTriggeredRef.current) {
            cameraPrewarmRef.current = null;
            resetSOSHoldVisuals();
            return;
        }
        if (holdFrameRef.current !== null) cancelAnimationFrame(holdFrameRef.current);
        holdFrameRef.current = null;
        resetSOSHoldVisuals();
        if (cameraPrewarmRef.current) {
            cameraPrewarmRef.current = null;
            void stopSOSPreview();
        }
    };

    const completeSOSHold = () => {
        if (holdTriggeredRef.current) return;
        holdTriggeredRef.current = true;
        holdFrameRef.current = null;
        if (holdCopyRef.current) holdCopyRef.current.textContent = 'SOS activado';
        if (Capacitor.isNativePlatform()) {
            void import('@capacitor/haptics').then(({ Haptics, NotificationType }) =>
                Haptics.notification({ type: NotificationType.Success })
            ).catch(() => {});
        }
        const activeSOS = activeSOSRef.current;
        if (activeSOS?.alertId) {
            navigate('/emergency-live', { state: activeSOS });
        } else {
            // Open the recording UI immediately. The alert is created from the
            // live page so the user never sees the intermediate SOS screen.
            void (cameraPrewarmRef.current || startSOSPreview({ selfieVisible: false }));
            navigate('/emergency-live', {
                state: {
                    autoStartSOS: true,
                    source: 'bottom-nav-hold',
                    reason: 'security',
                    mode: 'visible',
                },
                replace: true,
            });
        }
        window.setTimeout(() => {
            resetSOSHoldVisuals();
        }, 160);
    };

    const startSOSHold = () => {
        if (isActivating) return;
        // Load the recording screen during the hold so completing the gesture
        // does not reveal a loading/intermediate frame before the camera UI.
        void import('../../pages/SOSActivePage');
        // Camera startup runs behind the hold animation. It is not made visible
        // here; by completion the native plugin has normally received both first
        // frames, making the transition into recording effectively immediate.
        cameraPrewarmRef.current = startSOSPreview({ selfieVisible: false });
        activeSOSRef.current = null;
        try {
            const raw = localStorage.getItem('redcarpet_active_sos');
            const active = raw ? JSON.parse(raw) : null;
            if (active?.alertId) activeSOSRef.current = active;
        } catch {}

        setIsActivating(true);
        holdTriggeredRef.current = false;
        const duration = 1800;
        // Wait until React has mounted the overlay, then hand the whole expansion
        // to Web Animations. WKWebView composites this continuously on the GPU.
        holdFrameRef.current = requestAnimationFrame(() => {
            holdFrameRef.current = requestAnimationFrame(() => {
                const element = expansionRef.current;
                if (!element || holdTriggeredRef.current) return;
                const animation = element.animate([
                    { transform: 'translate3d(-50%, 0, 0) scale(1)' },
                    { transform: 'translate3d(-50%, 0, 0) scale(3.2)', offset: 0.38 },
                    { transform: 'translate3d(-50%, 0, 0) scale(41)' }
                ], {
                    duration,
                    easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
                    fill: 'forwards'
                });
                holdAnimationRef.current = animation;
                animation.onfinish = completeSOSHold;

                if (holdContentRef.current) {
                    holdContentAnimationRef.current = holdContentRef.current.animate([
                        { opacity: 0, transform: 'translate3d(0, 8px, 0) scale(0.96)' },
                        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
                    ], {
                        duration: 320,
                        delay: 90,
                        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                        fill: 'both'
                    });
                }
            });
        });

        if (Capacitor.isNativePlatform()) {
            [260, 540, 800, 1030, 1240, 1420, 1580, 1710].forEach((delay, index) => {
                hapticTimersRef.current.push(window.setTimeout(() => {
                    if (holdAnimationRef.current?.playState !== 'running') return;
                    void import('@capacitor/haptics').then(({ Haptics, ImpactStyle }) =>
                        Haptics.impact({ style: index >= 5 ? ImpactStyle.Heavy : ImpactStyle.Medium })
                    ).catch(() => {});
                }, delay));
            });
        }
    };

    useEffect(() => () => {
        if (holdFrameRef.current !== null) cancelAnimationFrame(holdFrameRef.current);
        holdAnimationRef.current?.cancel();
        holdContentAnimationRef.current?.cancel();
        hapticTimersRef.current.forEach(window.clearTimeout);
    }, []);

    const tabs = [
        { icon: Map, label: t('nav.map'), path: '/' },
        { icon: Users, label: t('nav.contacts'), path: '/contacts' },
        { icon: ShieldAlert, label: t('nav.sos'), path: '/emergency' },
        { icon: Crown, label: t('nav.premium'), path: '/subscription' },
        { icon: Settings, label: t('nav.settings'), path: '/settings' },
    ];

    return (
        <>
        {isActivating && (
            <div className="fixed inset-0 z-[9999] pointer-events-none flex items-center justify-center overflow-hidden">
                <div
                    ref={expansionRef}
                    className="absolute left-1/2 bottom-[46px] size-16 rounded-full bg-[#ff3131]"
                    style={{
                        transform: 'translate3d(-50%, 0, 0) scale(1)',
                        transformOrigin: 'center center',
                        willChange: 'transform',
                        backfaceVisibility: 'hidden'
                    }}
                />
                <div ref={holdContentRef} className="relative z-10 text-center text-white px-8 will-change-transform">
                    <ShieldAlert className="mx-auto mb-4" size={42} />
                    <p ref={holdCopyRef} className="text-xl font-black uppercase tracking-tight">
                        Mantén pulsado para activar SOS
                    </p>
                    <p className="mt-2 text-[10px] font-bold uppercase tracking-[0.25em] text-white/70">
                        Suelta para cancelar
                    </p>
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
                        onPointerDown={isSOS ? startSOSHold : undefined}
                        onPointerUp={isSOS ? cancelSOSHold : undefined}
                        onPointerCancel={isSOS ? cancelSOSHold : undefined}
                        onContextMenu={isSOS ? (event) => event.preventDefault() : undefined}
                        onClick={() => {
                            if (isSOS) {
                                return;
                            }
                            navigate(tab.path);
                        }}
                        className={clsx(
                            "flex flex-col items-center gap-1 transition-all relative",
                            isActive ? "text-primary" : (isSOS ? "text-red-500" : "text-slate-500 hover:text-slate-300"),
                            isSOS && "scale-110 touch-none select-none"
                        )}
                    >
                        <div className={clsx(
                            "flex items-center justify-center transition-all",
                            isSOS ? "size-14 rounded-full bg-primary shadow-[0_0_25px_rgba(255,49,49,0.6)] -mt-10 mb-2 text-white animate-pulse" : "size-10"
                        )}>
                            {isSOS && isActivating ? (
                                <span className="material-symbols-outlined text-[32px] animate-spin text-white">sync</span>
                            ) : (
                                <tab.icon 
                                    size={isSOS ? 32 : 24} 
                                    strokeWidth={isActive || isSOS ? 2.5 : 2} 
                                    fill={(isActive || isSOS) ? "currentColor" : "none"} 
                                    fillOpacity={isSOS ? 1 : 0.2} 
                                />
                            )}
                        </div>
                        <span className={clsx(
                            "text-[10px] font-bold transition-all",
                            isSOS ? "font-black tracking-tighter uppercase text-primary brightness-125" : (isActive ? "translate-y-0" : "opacity-70")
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
