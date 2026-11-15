import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ShieldAlert, X, Delete, Loader2, Phone, Mic, Video } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Preferences } from '@capacitor/preferences';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';

import {
    startSOSPreview,
    stopSOSPreview,
    startChunkedRecording,
    stopChunkedRecording,
    resolveSOS,
    saveActiveSOSSession,
    getActiveSOSSession,
    clearActiveSOSSession,
    isChunkedRecordingActive,
    executeSOSProtocol,
    setSOSSelfieVisible,
} from '../services/sosService';
import { useAuth } from '../contexts/AuthContext';
import { useSOS } from '../contexts/SOSContext.base';
import { dialEmergency, EMERGENCY_NUMBER } from '../services/emergencyCall';

/** Reintentos automáticos de la creación del aviso antes de pedir ayuda al usuario. */
const SOS_ACTIVATION_ATTEMPTS = 3;
const SOS_ACTIVATION_RETRY_MS = 1500;
/** Última activación a la que ya se le propuso llamar al 112 (una vez por SOS). */
let last112PromptKey: string | null = null;

export const SOSActivePage: React.FC = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const { user, isPremium } = useAuth();
    const { familyGroup } = useSOS();
    const { t } = useTranslation();

    // SOS State from Navigation
    const sosState = location.state as {
        alertId?: string;
        reason?: string;
        mode?: 'visible' | 'discrete';
        autoStartSOS?: boolean;
        source?: string;
        /** Vuelta a un SOS ya en curso (no es una activación nueva). */
        resumed?: boolean;
        triggeredAt?: number;
    } | null;

    const persistedSOS = getActiveSOSSession();
    const initialAlertId = sosState?.alertId || persistedSOS?.alertId || null;
    const [alertId, setAlertId] = useState<string | null>(initialAlertId);
    const sosMode = sosState?.mode || persistedSOS?.mode || 'visible';

    const [isCameraStarted, setIsCameraStarted] = useState(false);
    const isCameraStartingRef = useRef(false);
    const isCameraStoppingRef = useRef(false);
    const cameraRestartTimerRef = useRef<NodeJS.Timeout | null>(null);
    const [step, setStep] = useState<'active' | 'pin'>('active');
    
    // PIN State
    const [pinInput, setPinInput] = useState('');
    const [pinError, setPinError] = useState(false);
    const [correctPin, setCorrectPin] = useState('0000');
    const [show112Dialog, setShow112Dialog] = useState(false);

    const [manual112, setManual112] = useState<null | 'failed' | 'simulated'>(null);
    const [activationStatus, setActivationStatus] = useState<'idle' | 'activating' | 'failed'>('idle');
    const mountedRef = useRef(true);
    const cameraReadyRef = useRef<Promise<void> | null>(null);

    // Propuesta de llamada al 112: diálogo Sí/No NADA MÁS activarse el SOS (antes
    // aparecía a los 10 s, y por eso "no llamaba al 112"). Solo se propone una
    // vez por activación, no al volver a un SOS en curso. Respeta la preferencia
    // autoCall112. El aviso a contactos corre aparte y no depende de esto.
    useEffect(() => {
        if (!sosState || sosState.resumed) return;
        const promptKey = String(sosState.triggeredAt ?? sosState.alertId ?? location.key);
        if (last112PromptKey === promptKey) return;
        last112PromptKey = promptKey;
        let cancelled = false;
        (async () => {
            try {
                const { value } = await Preferences.get({ key: 'sos_config' });
                if (value && JSON.parse(value).autoCall112 === false) return;
            } catch { /* sin config → se propone por defecto */ }
            if (!cancelled) setShow112Dialog(true);
        })();
        return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleCall112 = () => {
        setShow112Dialog(false);
        const result = dialEmergency();
        // Si el marcador no se abre (o es un build de pruebas), el número se
        // enseña en grande al instante para marcarlo a mano.
        if (result !== 'dialed') setManual112(result);
    };

    /**
     * Crea el aviso (contactos + ubicación). Reintenta sola y, si aun así falla,
     * lo dice en pantalla con un botón de reintento: antes fallaba en silencio y
     * el usuario veía la pantalla de SOS sin que nadie hubiera sido avisado.
     */
    const createAlertWithRetry = async (): Promise<string | null> => {
        if (!user) {
            if (mountedRef.current) setActivationStatus('failed');
            return null;
        }
        if (mountedRef.current) setActivationStatus('activating');
        for (let attempt = 1; attempt <= SOS_ACTIVATION_ATTEMPTS; attempt++) {
            try {
                const { getFamilyGroup, createFamilyGroup } = await import('../services/familyService');
                let group = familyGroup || await getFamilyGroup(user.id);
                if (!group) {
                    const created = await createFamilyGroup('Mi Círculo', 'parental', user.id);
                    if (created.error || !created.group) throw new Error(created.error || 'No se pudo crear el círculo');
                    group = created.group;
                }
                const result = await executeSOSProtocol(user.id, group.id, 'security');
                if (result.error || !result.alert) throw new Error(result.error || 'No se pudo activar el SOS');
                const newAlertId = result.alert.id as string;
                saveActiveSOSSession({ alertId: newAlertId, reason: 'security', mode: sosMode });
                if (mountedRef.current) {
                    setAlertId(newAlertId);
                    setActivationStatus('idle');
                }
                return newAlertId;
            } catch (activationError) {
                console.error(`[SOS-Active-Page] Activation attempt ${attempt}/${SOS_ACTIVATION_ATTEMPTS} failed:`, activationError);
                if (attempt < SOS_ACTIVATION_ATTEMPTS) {
                    await new Promise(resolve => setTimeout(resolve, SOS_ACTIVATION_RETRY_MS));
                }
            }
        }
        if (mountedRef.current) setActivationStatus('failed');
        return null;
    };

    const handleRetryActivation = async () => {
        if (activationStatus === 'activating') return;
        const newAlertId = await createAlertWithRetry();
        if (!newAlertId || !user) return;
        await cameraReadyRef.current?.catch(() => {});
        startChunkedRecording(user.id, newAlertId, isPremium).catch(console.error);
    };

    useEffect(() => {
        // The selfie is a native overlay above WKWebView; hide it completely
        // while the PIN keypad is displayed.
        void setSOSSelfieVisible(step === 'active' && sosMode === 'visible');
    }, [step, sosMode]);

    useEffect(() => {
        const loadConfig = async () => {
            const { value: localPin } = await Preferences.get({ key: 'SOS_PIN' });
            const { value: localConfig } = await Preferences.get({ key: 'sos_config' });
            let parsedPin = '';
            if (localConfig) {
                try {
                    const parsed = JSON.parse(localConfig);
                    parsedPin = parsed.pin || '';
                } catch {}
            }
            const pin = user?.profile?.sos_pin || localPin || parsedPin || '0000';
            console.log('[SOSActivePage] PIN loaded');
            setCorrectPin(pin);
        };
        loadConfig();
    }, [user]);

    // Discreet SOS Decoy States
    const [decoyType, setDecoyType] = useState<'calculator' | 'weather' | 'blank'>('calculator');
    const [calcDisplay, setCalcDisplay] = useState('');
    const [weatherTapCount, setWeatherTapCount] = useState(0);

    const handleCalcBtnPress = (val: string) => {
        if (Capacitor.isNativePlatform()) {
            Haptics.impact({ style: ImpactStyle.Light });
        }
        if (val === 'C') {
            setCalcDisplay('');
        } else if (val === 'delete') {
            setCalcDisplay(d => d.slice(0, -1));
        } else if (val === '=') {
            if (calcDisplay === '941') {
                setStep('pin');
                setCalcDisplay('');
                return;
            }
            try {
                const sanitized = calcDisplay.replace(/x/g, '*').replace(/÷/g, '/');
                const result = Function(`"use strict"; return (${sanitized})`)();
                if (result === 941) {
                    setStep('pin');
                    setCalcDisplay('');
                    return;
                }
                setCalcDisplay(String(result));
            } catch {
                setCalcDisplay('Error');
            }
        } else {
            if (calcDisplay === 'Error') {
                setCalcDisplay(val);
            } else {
                setCalcDisplay(d => d + val);
            }
        }
    };

    const handleWeatherSecretTap = () => {
        if (Capacitor.isNativePlatform()) {
            Haptics.impact({ style: ImpactStyle.Light });
        }
        const next = weatherTapCount + 1;
        setWeatherTapCount(next);
        if (next >= 3) {
            setStep('pin');
            setWeatherTapCount(0);
        }
    };

    useEffect(() => {
        console.log('[SOS-Active-Page] Mounted. AlertID:', alertId);

        if (alertId) {
            saveActiveSOSSession({
                alertId,
                reason: sosState?.reason || persistedSOS?.reason || 'security',
                mode: sosMode,
            });
        }

        const startCamera = async () => {
            if (!Capacitor.isNativePlatform()) return;
            isCameraStartingRef.current = true;
            let previewOk = false;
            try {
                previewOk = await startSOSPreview({ selfieVisible: sosMode === 'visible' });
            } catch (cameraError) {
                console.warn('[SOS-Active-Page] Camera start failed:', cameraError);
            } finally {
                isCameraStartingRef.current = false;
            }
            // Solo hacer el fondo transparente si la cámara arrancó de verdad:
            // si falla, dejar el fondo de la UI (evita la pantalla negra) y
            // seguir con audio.
            if (previewOk) {
                setTimeout(() => {
                    setIsCameraStarted(true);
                    document.documentElement.classList.add('sos-mode-active');
                    document.body.classList.add('sos-mode-active');
                }, 50);
            }
        };

        const initSOS = async () => {
            void Preferences.get({ key: 'DECOY_TYPE' }).then(({ value: decoyVal }) => {
                if (decoyVal) setDecoyType(decoyVal as any);
            }).catch(() => {});

            // 1. Cámara y aviso arrancan EN PARALELO. Antes el aviso a contactos
            // esperaba a la cámara (hasta ~13 s de timeouts con la cámara fría o
            // el permiso sin conceder): el primer SOS "no hacía nada" y el
            // segundo, con todo ya caliente, funcionaba.
            const cameraReady = startCamera();
            cameraReadyRef.current = cameraReady;

            // 2. When the hold gesture brought us directly here, create the
            // alert in-place. This keeps the camera UI visible throughout and
            // avoids the old intermediate activation page entirely.
            let recordingAlertId = alertId;
            if (!recordingAlertId && sosState?.autoStartSOS) {
                recordingAlertId = await createAlertWithRetry();
            }

            // 3. Start Recording por segmentos (vídeo .mp4 + audio .m4a cada chunk,
            //    subidos al bucket privado según se graban). Necesita la cámara.
            await cameraReady;
            if (user && recordingAlertId) {
                startChunkedRecording(user.id, recordingAlertId, isPremium).catch(console.error);
            }

            // RedCarpet alerts trusted contacts; it never claims that emergency
            // services were contacted automatically.
        };

        let appStateListener: any = null;
        if (Capacitor.isNativePlatform()) {
            import('@capacitor/app').then(({ App }) => {
                App.addListener('appStateChange', async ({ isActive }) => {
                    if (isActive) {
                        console.log('[SOS-Active-Page] App resumed, ensuring camera is running');
                        // Only restart if camera is not already starting/stopping
                        if (isCameraStartingRef.current || isCameraStoppingRef.current) {
                            console.log('[SOS-Active-Page] Camera operation in progress, skipping restart');
                            return;
                        }
                        // Restart camera preview to fix freeze on some iPhones after system alert
                        try {
                            isCameraStoppingRef.current = true;
                            await stopSOSPreview();
                            isCameraStoppingRef.current = false;

                            if (cameraRestartTimerRef.current) {
                                clearTimeout(cameraRestartTimerRef.current);
                            }
                            cameraRestartTimerRef.current = setTimeout(async () => {
                                if (isCameraStartingRef.current) return;
                                isCameraStartingRef.current = true;
                                try {
                                    const ok = await startSOSPreview({ selfieVisible: sosMode === 'visible' });
                                    if (!ok) {
                                        document.documentElement.classList.remove('sos-mode-active');
                                        document.body.classList.remove('sos-mode-active');
                                    }
                                } finally {
                                    isCameraStartingRef.current = false;
                                }
                            }, 300);
                        } catch (e) {
                            isCameraStoppingRef.current = false;
                            console.error('Error restarting camera preview', e);
                        }
                    }
                }).then(listener => {
                    appStateListener = listener;
                });
            });
        }

        mountedRef.current = true;
        initSOS();

        return () => {
            mountedRef.current = false;
            console.log('[SOS-Active-Page] Unmounting. Cleaning up...');
            if (appStateListener) {
                appStateListener.remove();
            }
            if (cameraRestartTimerRef.current) {
                clearTimeout(cameraRestartTimerRef.current);
                cameraRestartTimerRef.current = null;
            }
            // Navigating through the app must not interrupt an active SOS.
            // The recorder and native preview are module-level and continue in
            // the background; opaque app pages keep the preview out of sight.
            cleanAll(!isChunkedRecordingActive(alertId));
        };
    }, []);

    const cleanAll = async (stopPreview = true) => {
        if (cameraRestartTimerRef.current) {
            clearTimeout(cameraRestartTimerRef.current);
            cameraRestartTimerRef.current = null;
        }
        document.documentElement.classList.remove('sos-mode-active');
        document.body.classList.remove('sos-mode-active');
        if (Capacitor.isNativePlatform() && stopPreview) {
            // Wait for any in-progress operations
            let attempts = 0;
            while ((isCameraStartingRef.current || isCameraStoppingRef.current) && attempts < 50) {
                await new Promise(r => setTimeout(r, 100));
                attempts++;
            }
            if (!isCameraStoppingRef.current) {
                isCameraStoppingRef.current = true;
                try {
                    await stopSOSPreview();
                } finally {
                    isCameraStoppingRef.current = false;
                }
            }
        }
    };

    const handlePinKeyPress = async (key: string) => {
        setPinError(false);
        
        // Haptic feedback on press
        if (Capacitor.isNativePlatform()) {
            Haptics.impact({ style: ImpactStyle.Light });
        }

        if (pinInput.length < correctPin.length) {
            const newPin = pinInput + key;
            setPinInput(newPin);

            if (newPin.length === correctPin.length) {
                if (newPin === correctPin) {
                    if (Capacitor.isNativePlatform()) {
                        Haptics.notification({ type: NotificationType.Success });
                    }
                    handleFinalStop();
                } else {
                    setPinError(true);
                    if (Capacitor.isNativePlatform()) {
                        Haptics.notification({ type: NotificationType.Error });
                    }
                    setTimeout(() => {
                        setPinInput('');
                        setPinError(false);
                    }, 1000);
                }
            }
        }
    };

    const handleFinalStop = async () => {
        console.log('[SOS-Active-Page] Final STOP triggered.');
        // 1. Resolve alert in DB
        if (alertId) {
            await resolveSOS(alertId);
        }

        // 2. Stop chunked recording — sube el último segmento parcial.
        // No bloqueamos la salida: esperamos máx 2,5s a que el segmento quede
        // capturado y la subida continúa en segundo plano (SPA, el JS sigue vivo).
        if (user && alertId) {
            const uploadPromise = stopChunkedRecording(user.id, alertId).catch(console.error);
            await Promise.race([uploadPromise, new Promise(r => setTimeout(r, 2500))]);
        }

        clearActiveSOSSession();
        await cleanAll(true);

        // No pedimos valoración tras un SOS (momento sensible).
        // El usuario puede valorar manualmente desde Ajustes.
        navigate('/');
    };

    return (
        <div className={clsx(
            "flex flex-col h-full transition-colors duration-700",
            isCameraStarted ? "bg-transparent" : "bg-gradient-to-b from-red-950 to-black"
        )}>
            {/* Native Camera Container (Placeholder for z-index ref) */}
            <div id="sos-native-preview" className="fixed inset-0 z-0 pointer-events-none" />

            {step === 'active' && (
                sosMode === 'discrete' ? (
                    // DECOY INTERACTIVE VIEWS
                    <div className="flex flex-col h-full w-full bg-[#0a0f1d] text-white overflow-hidden relative z-40 select-none animate-fade-in">
                        
                        {/* CALCULATOR DECOY SCREEN */}
                        {decoyType === 'calculator' && (
                            <div className="flex-1 flex flex-col justify-end p-6 bg-black">
                                {/* Display */}
                                <div className="text-right py-8 px-4 text-white text-6xl font-light tracking-tight truncate min-h-[120px] select-all">
                                    {calcDisplay || '0'}
                                </div>

                                {/* Calculator keypad */}
                                <div className="grid grid-cols-4 gap-3">
                                    {[
                                        { val: 'C', bg: 'bg-zinc-400 text-black font-semibold' },
                                        { val: 'delete', bg: 'bg-zinc-400 text-black', icon: 'backspace' },
                                        { val: '÷', bg: 'bg-zinc-400 text-black font-semibold' },
                                        { val: '÷', bg: 'bg-amber-500 text-white font-semibold' },

                                        { val: '7', bg: 'bg-zinc-800 text-white' },
                                        { val: '8', bg: 'bg-zinc-800 text-white' },
                                        { val: '9', bg: 'bg-zinc-800 text-white' },
                                        { val: 'x', bg: 'bg-amber-500 text-white font-semibold' },

                                        { val: '4', bg: 'bg-zinc-800 text-white' },
                                        { val: '5', bg: 'bg-zinc-800 text-white' },
                                        { val: '6', bg: 'bg-zinc-800 text-white' },
                                        { val: '-', bg: 'bg-amber-500 text-white font-semibold' },

                                        { val: '1', bg: 'bg-zinc-800 text-white' },
                                        { val: '2', bg: 'bg-zinc-800 text-white' },
                                        { val: '3', bg: 'bg-zinc-800 text-white' },
                                        { val: '+', bg: 'bg-amber-500 text-white font-semibold' },

                                        { val: '0', bg: 'bg-zinc-800 text-white col-span-2 rounded-[2.5rem] flex pl-8 items-center text-left' },
                                        { val: '.', bg: 'bg-zinc-800 text-white' },
                                        { val: '=', bg: 'bg-amber-500 text-white font-semibold' },
                                    ].map((btn, i) => (
                                        <button
                                            key={i}
                                            onClick={() => handleCalcBtnPress(btn.val)}
                                            className={clsx(
                                                "h-20 rounded-full flex items-center justify-center text-2xl transition-all active:brightness-150",
                                                btn.bg
                                            )}
                                        >
                                            {btn.icon ? (
                                                <span className="material-symbols-outlined text-xl">{btn.icon}</span>
                                            ) : (
                                                btn.val
                                            )}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* WEATHER DECOY SCREEN */}
                        {decoyType === 'weather' && (
                            <div className="flex-1 flex flex-col p-6 bg-gradient-to-b from-[#1b2d4f] via-[#101b30] to-[#0a0f1d] overflow-y-auto no-scrollbar relative">
                                {/* Invisible Secret escape zone at top-left corner */}
                                <div 
                                    className="absolute top-0 left-0 size-20 z-50 cursor-pointer" 
                                    onClick={handleWeatherSecretTap}
                                />

                                {/* City Temp header */}
                                <div className="text-center pt-16 pb-8 space-y-2">
                                    <h2 className="text-3xl font-light">Barcelona</h2>
                                    <p className="text-7xl font-thin tracking-tighter pl-3">19°</p>
                                    <p className="text-sm font-semibold text-white/60">Lluvia Débil</p>
                                    <p className="text-xs font-semibold text-white/40">Máx: 21°  Mín: 14°</p>
                                </div>

                                {/* Weather Details */}
                                <div className="space-y-4">
                                    {/* 24h Forecast */}
                                    <div className="bg-white/5 border border-white/5 rounded-3xl p-4 space-y-3">
                                        <p className="text-[10px] font-bold text-white/40 uppercase tracking-widest">Pronóstico de Hoy</p>
                                        <div className="flex justify-between text-center">
                                            {[
                                                { time: 'Ahora', temp: '19°', icon: '⛈️' },
                                                { time: '14:00', temp: '20°', icon: '🌧️' },
                                                { time: '15:00', temp: '20°', icon: '🌥️' },
                                                { time: '16:00', temp: '19°', icon: '🌤️' },
                                                { time: '17:00', temp: '18°', icon: '☀️' }
                                            ].map((f, i) => (
                                                <div key={i} className="space-y-2">
                                                    <p className="text-[10px] text-white/60 font-medium">{f.time}</p>
                                                    <p className="text-lg">{f.icon}</p>
                                                    <p className="text-xs font-bold">{f.temp}</p>
                                                </div>
                                            ))}
                                        </div>
                                    </div>

                                    {/* 5-Day Forecast */}
                                    <div className="bg-white/5 border border-white/5 rounded-3xl p-4 space-y-3">
                                        <p className="text-[10px] font-bold text-white/40 uppercase tracking-widest">Siguientes 5 Días</p>
                                        <div className="space-y-3">
                                            {[
                                                { day: 'Hoy', desc: 'Lluvia', range: '14° - 21°', icon: '🌧️' },
                                                { day: 'Mañana', desc: 'Nublado', range: '15° - 20°', icon: '☁️' },
                                                { day: 'Miércoles', desc: 'Despejado', range: '16° - 22°', icon: '☀️' },
                                                { day: 'Jueves', desc: 'Tormentas', range: '13° - 18°', icon: '⛈️' },
                                                { day: 'Viernes', desc: 'Soleado', range: '15° - 23°', icon: '☀️' }
                                            ].map((d, i) => (
                                                <div key={i} className="flex justify-between items-center text-xs">
                                                    <p className="font-bold w-16">{d.day}</p>
                                                    <span className="text-lg">{d.icon}</span>
                                                    <p className="text-white/60 w-24 text-left">{d.desc}</p>
                                                    <p className="font-mono font-bold text-white/80">{d.range}</p>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* BLANK / BLACK SCREEN DECOY */}
                        {decoyType === 'blank' && (
                            <div 
                                className="flex-1 w-full h-full bg-black cursor-pointer"
                                onClick={handleWeatherSecretTap} // Triple tap exits to PIN
                            />
                        )}

                    </div>
                ) : (
                    // NORMAL ACTIVE EMERGENCY VIEW
                    <div className="flex flex-col h-full relative z-40 animate-fade-in">
                        {/* Status Bar Backdrop (Translucent) */}
                        <div className="h-12 w-full bg-black/20 backdrop-blur-md shrink-0" />

                        {/* Top Header */}
                        <div className="p-6 text-center space-y-4">
                            <div
                                className="inline-flex items-center gap-3 px-6 py-2.5 bg-red-600 rounded-2xl text-white font-black text-xs tracking-widest uppercase shadow-[0_0_30px_rgba(220,38,38,0.5)] border border-white/20 animate-pulse"
                            >
                                <div className="size-2.5 rounded-full bg-white" />
                                REC • EN VIVO
                            </div>
                            
                            <div className="space-y-4">
                                <div>
                                    <h1 className="text-4xl font-black text-white uppercase tracking-tighter leading-none mb-1">PROTOCOLO ACTIVO</h1>
                                    <p className="text-white/40 text-[10px] font-bold uppercase tracking-widest">Protección y seguimiento en curso</p>
                                </div>

                                <div className="flex flex-col gap-3 bg-black/40 backdrop-blur-xl border border-white/5 rounded-[2.5rem] p-6 max-w-[320px] mx-auto shadow-2xl">
                                    <div className="flex items-center gap-3 animate-fade-in" style={{ animationDelay: '400ms' }}>
                                        <div className="size-5 rounded-full bg-green-500 flex items-center justify-center shadow-[0_0_10px_rgba(34,197,94,0.5)]">
                                            <span className="text-[10px] text-black font-black">✓</span>
                                        </div>
                                        <p className="text-[11px] font-black text-white uppercase tracking-widest">Contactos Alertados</p>
                                    </div>
                                    <div className="flex items-center gap-3 animate-fade-in" style={{ animationDelay: '600ms' }}>
                                        <div className="size-5 rounded-full bg-blue-500 flex items-center justify-center shadow-[0_0_10px_rgba(59,130,246,0.5)]">
                                            <div className="size-2 rounded-full bg-white animate-pulse" />
                                        </div>
                                        <p className="text-[11px] font-black text-blue-400 uppercase tracking-widest">Compartiendo Vídeo + GPS</p>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Center Visual/Status */}
                        {!isCameraStarted && Capacitor.isNativePlatform() && (
                            <div className="flex-1 flex flex-col items-center justify-center p-12 text-center space-y-4">
                                <Loader2 className="animate-spin text-white/40" size={40} />
                                <p className="text-white/40 font-bold uppercase tracking-widest text-[10px]">Enlazando cámara de seguridad...</p>
                            </div>
                        )}

                        <div className="flex-1" />

                        {/* Bottom Indicators & Stop Button */}
                        <div className="p-10 space-y-12">
                            {/* HUD Indicators */}
                            <div className="flex justify-center gap-6">
                                <div className="flex items-center gap-2 px-4 py-2 bg-black/40 backdrop-blur-xl border border-white/10 rounded-2xl text-white/50">
                                    <Mic size={16} className="text-red-500" />
                                    <span className="text-[10px] font-black uppercase tracking-widest">LIVE</span>
                                </div>
                                <div className="flex items-center gap-2 px-4 py-2 bg-black/40 backdrop-blur-xl border border-white/10 rounded-2xl text-white/50">
                                    <Video size={16} className="text-red-500" />
                                    <span className="text-[10px] font-black uppercase tracking-widest">HD</span>
                                </div>
                                <div className="flex items-center gap-2 px-4 py-2 bg-black/40 backdrop-blur-xl border border-white/10 rounded-2xl text-white/50">
                                    <Phone size={16} className="text-blue-400" />
                                    <span className="text-[10px] font-black uppercase tracking-widest">GPS</span>
                                </div>
                            </div>

                            {/* Stop Trigger */}
                            <div className="flex flex-col items-center gap-6">
                                <button
                                    onClick={() => setStep('pin')}
                                    className="group relative size-28 active:scale-95 transition-all"
                                >
                                    <div className="absolute inset-0 bg-white rounded-full animate-ping opacity-10" />
                                    <div className="relative h-full w-full rounded-full bg-white flex items-center justify-center shadow-[0_0_50px_rgba(255,255,255,0.2)]">
                                        <div className="size-10 bg-red-600 rounded-xl" />
                                    </div>
                                </button>
                                <div className="text-center">
                                    <p className="text-white font-black text-xs uppercase tracking-widest mb-1">DETENER ALERTA</p>
                                    <p className="text-white/30 font-medium text-[9px] uppercase tracking-widest font-mono">(Requiere PIN)</p>
                                </div>
                            </div>
                        </div>

                        {/* Bottom Nav Spacer */}
                        <div className="pb-safe-bottom" />
                        <div className="h-[84px] shrink-0" />
                    </div>
                )
            )}

            {step === 'pin' && (
                <div className="fixed inset-0 flex flex-col items-center justify-center p-6 bg-black/80 backdrop-blur-[40px] z-[100] animate-fade-in">
                    {/* Background Decorative Glow */}
                    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full h-full bg-[radial-gradient(circle_at_50%_40%,_rgba(239,68,68,0.15)_0%,_transparent_60%)] pointer-events-none" />

                    {/* PIN Header */}
                    <div className="text-center space-y-4 mb-16 relative z-10">
                        <div className="inline-flex items-center justify-center size-24 rounded-[2.5rem] bg-white/5 border border-white/10 text-red-500 mb-4 shadow-2xl backdrop-blur-xl animate-scale-in">
                            <ShieldAlert size={48} strokeWidth={2.5} />
                        </div>
                        <h1 className="text-4xl font-black text-white uppercase tracking-tighter italic">DESACTIVAR SOS</h1>
                        <p className="text-white/40 font-black uppercase tracking-[0.3em] text-[9px]">Código de Seguridad Requerido</p>
                    </div>

                    {/* PIN Dots */}
                    <div className="flex gap-5 mb-16 relative z-10">
                        {[0, 1, 2, 3].map((i) => (
                            <div
                                key={i}
                                className={clsx(
                                    "size-18 rounded-3xl border-2 flex items-center justify-center transition-all duration-300",
                                    pinError ? "border-red-500 bg-red-500/10 animate-shake" : 
                                    pinInput.length > i ? "bg-white border-white shadow-[0_0_30px_rgba(255,255,255,0.3)]" : 
                                    pinInput.length === i ? "border-white/30 bg-white/5" : "border-white/5 bg-white/[0.03] backdrop-blur-3xl"
                                )}
                            >
                                {pinInput.length > i && (
                                    <div className="size-4 bg-black rounded-full animate-scale-in" />
                                )}
                            </div>
                        ))}
                    </div>

                    {/* Number Pad */}
                    <div className="grid grid-cols-3 gap-x-8 gap-y-6 w-full max-w-[320px] relative z-10">
                        {[
                            { val: "1", label: "" }, { val: "2", label: "ABC" }, { val: "3", label: "DEF" },
                            { val: "4", label: "GHI" }, { val: "5", label: "JKL" }, { val: "6", label: "MNO" },
                            { val: "7", label: "PQRS" }, { val: "8", label: "TUV" }, { val: "9", label: "WXYZ" },
                            { val: "back", icon: <X size={24} /> }, { val: "0", label: "" }, { val: "delete", icon: <Delete size={24} /> }
                        ].map((btn, i) => (
                            <button
                                key={i}
                                onClick={() => {
                                    if (btn.val === "back") setStep('active');
                                    else if (btn.val === "delete") {
                                        if (pinInput.length > 0) {
                                            setPinInput(p => p.slice(0, -1));
                                            if (Capacitor.isNativePlatform()) Haptics.impact({ style: ImpactStyle.Light });
                                        }
                                    }
                                    else handlePinKeyPress(btn.val);
                                }}
                                className={clsx(
                                    "h-20 rounded-[2rem] flex flex-col items-center justify-center transition-all duration-300 border border-white/5 animate-fade-in",
                                    btn.val === "back" || btn.val === "delete" ? "bg-transparent text-white/30" : "bg-white/10 backdrop-blur-xl text-white shadow-lg active:scale-90 active:bg-white/20"
                                )}
                                style={{ animationDelay: `${i * 30}ms` }}
                            >
                                {btn.icon ? btn.icon : (
                                    <>
                                        <span className="text-2xl font-black italic">{btn.val}</span>
                                        {btn.label && <span className="text-[7px] font-black opacity-30 tracking-[0.2em] -mt-1">{btn.label}</span>}
                                    </>
                                )}
                            </button>
                        ))}
                    </div>

                    {/* Emergency Contact Hint */}
                    <div className="mt-16 text-white/20 text-[9px] font-black uppercase tracking-[0.3em] text-center max-w-[240px] leading-relaxed animate-fade-in" style={{ animationDelay: '500ms' }}>
                        ¿Olvidaste tu PIN?<br/>
                        Contacta con tu grupo de confianza
                    </div>
                </div>
            )}

            {/* El aviso a contactos no se pudo crear: decirlo y dejar reintentar. */}
            {activationStatus === 'failed' && sosMode === 'visible' && step === 'active' && (
                <div
                    role="alert"
                    className="fixed inset-x-4 top-[calc(env(safe-area-inset-top)+12px)] z-[110] rounded-3xl border border-red-500/40 bg-[#1a0b0b]/95 p-5 text-center shadow-2xl backdrop-blur-md"
                >
                    <p className="text-base font-black text-white">{t('sos_hold.activation_failed')}</p>
                    <p className="mt-1 text-sm text-white/70">{t('sos_hold.activation_failed_hint', { number: EMERGENCY_NUMBER })}</p>
                    <button
                        onClick={handleRetryActivation}
                        className="mt-4 h-12 w-full rounded-2xl bg-red-600 text-sm font-black uppercase tracking-widest text-white active:scale-95 transition-transform"
                    >
                        {t('sos_hold.retry')}
                    </button>
                </div>
            )}

            {/* Diálogo in-app de llamada al 112. Aparece nada más activarse el SOS.
                No saca al usuario de la app; el aviso a contactos ya está
                corriendo, esto solo decide la llamada. */}
            {show112Dialog && (
                <div
                    className="fixed inset-0 z-[120] flex items-center justify-center p-6 bg-black/80 backdrop-blur-md animate-fade-in"
                    role="alertdialog"
                    aria-modal="true"
                    aria-labelledby="sos-112-title"
                    aria-describedby="sos-112-body"
                >
                    <div className="w-full max-w-[340px] bg-[#141414] border border-white/10 rounded-3xl p-7 text-center shadow-2xl">
                        <div className="size-16 rounded-2xl bg-red-600/20 border border-red-500/30 flex items-center justify-center mx-auto mb-5">
                            <Phone size={30} className="text-red-500" aria-hidden="true" />
                        </div>
                        <h2 id="sos-112-title" className="text-2xl font-black text-white mb-2">{t('sos_hold.call112_title', { number: EMERGENCY_NUMBER })}</h2>
                        <p id="sos-112-body" className="text-white/50 text-sm mb-7">{t('sos_hold.call112_body')}</p>
                        <div className="flex gap-3">
                            <button
                                onClick={() => setShow112Dialog(false)}
                                className="flex-1 h-14 rounded-2xl bg-white/10 text-white font-black uppercase tracking-widest text-sm active:scale-95 transition-transform"
                            >
                                {t('sos_hold.no')}
                            </button>
                            <button
                                onClick={handleCall112}
                                className="flex-1 h-14 rounded-2xl bg-red-600 text-white font-black uppercase tracking-widest text-sm active:scale-95 transition-transform"
                            >
                                {t('sos_hold.yes')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* El marcador no se abrió (o es un build de pruebas): el número, en
                grande y sin depender de nada más. */}
            {manual112 && (
                <div
                    className="fixed inset-0 z-[130] flex items-center justify-center p-6 bg-black/90 backdrop-blur-md"
                    role="alertdialog"
                    aria-modal="true"
                    aria-labelledby="sos-112-manual-title"
                >
                    <div className="w-full max-w-[340px] bg-[#141414] border border-white/10 rounded-3xl p-7 text-center shadow-2xl">
                        <h2 id="sos-112-manual-title" className="text-xl font-black uppercase tracking-tight text-white">
                            {t('sos_hold.call112_manual_title', { number: EMERGENCY_NUMBER })}
                        </h2>
                        <p className="my-4 text-8xl font-black leading-none text-red-500">{EMERGENCY_NUMBER}</p>
                        <p className="text-sm text-white/60 mb-7">
                            {manual112 === 'simulated' ? t('sos_hold.call112_simulated', { number: EMERGENCY_NUMBER }) : t('sos_hold.call112_manual_body')}
                        </p>
                        <button
                            onClick={() => setManual112(null)}
                            className="h-14 w-full rounded-2xl bg-white/10 text-white font-black uppercase tracking-widest text-sm active:scale-95 transition-transform"
                        >
                            {t('sos_hold.close')}
                        </button>
                    </div>
                </div>
            )}

        </div>
    );
};
