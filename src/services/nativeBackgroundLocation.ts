import { startForegroundLocationRefresh } from './foregroundLocationRefresh';
// Native HTTP location tracking for iOS and Android. OS permissions and
// lifecycle restrictions still apply; force-stop is not guaranteed to recover.

import { Capacitor } from '@capacitor/core';
import { supabase } from './supabaseClient';
import { withLocationDisclosure } from './locationDisclosureService';
import { getLocationLevel, syncForegroundConsent } from './locationPermissionService';
import i18n from '../i18n';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

let lastHttpStatus: number | null = null;
let lastUploadAt: string | null = null;

export interface NativeTrackingHandle {
    stop: () => Promise<void>;
}

export async function startNativeTracking(
    _userId: string,
    onUpdate?: (pos: any) => void,
): Promise<NativeTrackingHandle | null> {
    let BG: any;
    let locationSub: any;
    let httpSub: any;
    let stopForegroundRefresh: (() => Promise<void>) | undefined;
    let lastNativeFixAt = 0;
    try {
        const mod: any = await import('@transistorsoft/capacitor-background-geolocation');
        BG = mod.default ?? mod;

        const url = `${SUPABASE_URL}/functions/v1/ingest-location`;
        const persisted = await BG.getState();
        lastHttpStatus = null; lastUploadAt = null;
        if (persisted.extras?.rcUserId && persisted.extras.rcUserId !== _userId) {
            // A queued fix belongs to its original account, not the next login.
            await BG.stop();
            await BG.destroyLocations();
        }
        // Only reuse a persisted credential for the same signed-in account/backend.
        const persistedToken = persisted.extras?.rcUserId === _userId && persisted.url === url
            ? persisted.headers?.['x-rc-device-token'] : null;
        let token: string | null = typeof persistedToken === 'string' ? persistedToken : null;
        if (!token) {
            const result = await supabase.rpc('get_or_create_location_token');
            if (result.error || typeof result.data !== 'string' || !result.data) {
                // Do not leave a previous account's native uploader running.
                await BG.stop();
                return null;
            }
            token = result.data;
        }

        const isAndroid = Capacitor.getPlatform() === 'android';

        // Actualiza el mapa en vivo cuando la app está abierta.
        const attachListener = () => { locationSub = BG.onLocation(
            (location: any) => {
                if (!location?.coords) return;
                lastNativeFixAt = Date.parse(location.timestamp) || 0;
                onUpdate?.({
                    coords: {
                        latitude: location.coords.latitude,
                        longitude: location.coords.longitude,
                        accuracy: location.coords.accuracy,
                        altitude: location.coords.altitude ?? null,
                        altitudeAccuracy: null,
                        heading: location.coords.heading ?? null,
                        speed: location.coords.speed ?? null,
                    },
                    timestamp: Date.parse(location.timestamp) || Date.now(),
                });
            },
            (err: any) => console.warn('[BG] location error', err),
        );

        };
        // Mostrar el aviso de fondo SOLO cuando el permiso está sin determinar
        // ('prompt'), que es cuando el SO mostraría un diálogo. Antes era `!== 'always'`,
        // así que con "Al usar la app" (foreground) quedaba true para siempre y el modal
        // reaparecía cada vez que se abría el mapa. La escalada foreground→Siempre la hace
        // BG.requestPermission() de forma nativa más abajo, sin re-mostrar el modal.
        return await withLocationDisclosure('background', async () => (await getLocationLevel()) === 'prompt', async () => {
            attachListener();
            httpSub = BG.onHttp((event: { success: boolean; status: number }) => {
                lastHttpStatus = event.status;
                if (event.success) lastUploadAt = new Date().toISOString();
            });
            const state = await BG.ready({
                // ---- Precisión / frecuencia ----
                desiredAccuracy: BG.DESIRED_ACCURACY_HIGH,
                distanceFilter: 25, // Movement-driven updates; stationary devices let GPS sleep
                locationUpdateInterval: 15_000,   // (Android) intervalo objetivo
                fastestLocationUpdateInterval: 10_000,

                // ---- Persistencia / arranque ----
                stopOnTerminate: false,           // sigue tras cerrar la app
                startOnBoot: true,                // rearranca tras reiniciar el móvil
                enableHeadless: true,             // (Android) eventos con la app muerta
                preventSuspend: false, // Let iOS suspend JavaScript; native motion tracking continues

                // ---- Subida HTTP nativa (la clave de todo) ----
                url,
                extras: { rcUserId: _userId },
                httpRootProperty: '.',            // postea el objeto location en la raíz
                autoSync: true,                   // sube en cuanto tiene una ubicación
                autoSyncThreshold: 0,
                batchSync: false,
                maxDaysToPersist: 7,              // cola offline: reintenta al recuperar red
                maxRecordsToPersist: 10_000,
                headers: {
                    Authorization: `Bearer ${ANON}`, // pasa el gateway (verify_jwt)
                    apikey: ANON,
                    'x-rc-device-token': token,       // auth real en el Edge Function
                },

                // ---- Permisos ----
                locationAuthorizationRequest: 'Always',
                locationAuthorizationAlert: {
                    titleWhenNotEnabled: i18n.t('location_authorization_alert.title_disabled'),
                    titleWhenOff: i18n.t('location_authorization_alert.title_off'),
                    instructions: i18n.t('location_authorization_alert.instructions'),
                    settingsButton: i18n.t('location_authorization_alert.settings'),
                    cancelButton: i18n.t('location_authorization_alert.cancel'),
                },
                // No mostrar el indicador azul de ubicación en la status bar/Dynamic
                // Island (parecía "ruta constante" y asustaba). El tracking sigue igual.
                showsBackgroundLocationIndicator: false,
                disableElasticity: false,
                backgroundPermissionRationale: {
                    title: i18n.t('location_disclosure.background_title'),
                    message: `${i18n.t('location_disclosure.background_body')} ${i18n.t('location_disclosure.background_control')}`,
                    positiveAction: i18n.t('location_disclosure.accept'),
                    negativeAction: i18n.t('location_disclosure.decline'),
                },

                // ---- iOS ----
                stopTimeout: 2, // min quieto antes de dormir el GPS (bajo = más ahorro)
                pausesLocationUpdatesAutomatically: true,
                disableStopDetection: false,
                disableMotionActivityUpdates: false,
                // OTHER (no OTHER_NAVIGATION): deja a iOS pausar el GPS cuando el
                // usuario está quieto. Navigation mantenía el GPS a tope en modo
                // "ruta" permanente → batería a cero. Seguimos rastreando movimiento
                // y con la app cerrada, pero el dispositivo quieto no consume.
                activityType: BG.ACTIVITY_TYPE_OTHER,

                // ---- Android: foreground service persistente ----
                foregroundService: true,
                notification: {
                    title: 'RedCarpet activo',
                    text: 'Rastreando tu ubicación para tu seguridad.',
                    sticky: true,
                },
                // Include timestamp metadata on Android.
                ...(isAndroid ? { enableTimestampMeta: true } : {}),

                debug: false,
                logLevel: BG.LOG_LEVEL_OFF,
            });

            // An already-enabled SDK does not repeat start's authorization flow.
            // Explicitly request the upgrade, within the accepted disclosure.
            if (await getLocationLevel() !== 'always') await BG.requestPermission();
            if (!state.enabled) {
                await BG.start();
            }
            // Publica el nivel de permiso final (always/foreground/denied) en el
            // perfil para que el círculo distinga "En directo" de "Visto hace…".
            void syncForegroundConsent();
            // Stationary mode has no distance events. While visible, confirm fresh
            // coordinates through the SAME native uploader, never fake timestamps.
            stopForegroundRefresh = await startForegroundLocationRefresh(async () => {
                if (Date.now() - lastNativeFixAt < 12_000) return;
                await BG.getCurrentPosition({ samples: 1, persist: true, maximumAge: 0, timeout: 15 });
            });
            return {
                stop: async () => {
                    try {
                        await stopForegroundRefresh?.();
                        httpSub?.remove?.();
                        locationSub?.remove?.();
                        await BG.stop();
                        await BG.removeListeners();
                    } catch { /* noop */ }
                },
            };
        });
    } catch (e) {
        await stopForegroundRefresh?.();
        httpSub?.remove?.();
        locationSub?.remove?.();
        // Also stop an enabled SDK left over from an earlier session/build.
        if (BG) await BG.stop().catch(() => {});
        console.warn('[BG] init nativa fallida:', e);
        return null;
    }
}

// Navigation changes spatial precision, never keeps JavaScript awake.
export async function setNativeNavigationTracking(active: boolean): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
        const mod: any = await import('@transistorsoft/capacitor-background-geolocation');
        const bg = mod.default ?? mod;
        const state = await bg.getState();
        if (state.enabled) await bg.setConfig({ preventSuspend: false, distanceFilter: active ? 10 : 25 });
    } catch { /* A navigation must not start or request permissions by itself here. */ }
}

/** Read-only diagnostics. Never returns persisted tokens, headers or coordinates. */
export async function getNativeTrackingStatus() {
    const mod: any = await import('@transistorsoft/capacitor-background-geolocation');
    const bg = mod.default ?? mod;
    const [state, provider, pending, permission] = await Promise.all([
        bg.getState(), bg.getProviderState(), bg.getCount(), getLocationLevel(),
    ]);
    return { enabled: !!state.enabled, permission, locationEnabled: !!provider.enabled,
        precise: provider.accuracyAuthorization === undefined ? null : provider.accuracyAuthorization === bg.ACCURACY_AUTHORIZATION_FULL,
        pending: Number(pending), lastHttpStatus, lastUploadAt };
}
