// Tracking de ubicación en 2º plano estilo Life360, con subida HTTP NATIVA.
// Usa @transistorsoft/capacitor-background-geolocation en iOS **y** Android.
//
// A diferencia del plugin community (que sube en JavaScript y muere cuando la app
// se cierra), Transistor postea cada ubicación en código NATIVO a la Edge Function
// `ingest-location` de Supabase, con `stopOnTerminate:false` + `startOnBoot:true`,
// así que sigue reportando aunque el usuario cierre la app o reinicie el móvil.
//
// Autenticación: token de dispositivo de LARGA VIDA (get_or_create_location_token),
// no el JWT — porque el JWT caduca y con la app cerrada no hay quien lo refresque.

import { Capacitor } from '@capacitor/core';
import { supabase } from './supabaseClient';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export interface NativeTrackingHandle {
    stop: () => Promise<void>;
}

export async function startNativeTracking(
    _userId: string,
    onUpdate?: (pos: any) => void,
): Promise<NativeTrackingHandle | null> {
    try {
        const mod: any = await import('@transistorsoft/capacitor-background-geolocation');
        const BG = mod.default ?? mod;

        // Token de dispositivo (lo crea si no existe). Sin él no podemos subir.
        const { data: token, error: tokenError } = await supabase.rpc('get_or_create_location_token');
        if (tokenError || !token) {
            console.warn('[BG] no se pudo obtener el token de dispositivo:', tokenError?.message);
            return null;
        }

        const url = `${SUPABASE_URL}/functions/v1/ingest-location`;
        const isAndroid = Capacitor.getPlatform() === 'android';

        // Actualiza el mapa en vivo cuando la app está abierta.
        const locationSub = BG.onLocation(
            (location: any) => {
                if (!location?.coords) return;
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

        const state = await BG.ready({
            // ---- Precisión / frecuencia ----
            desiredAccuracy: BG.DESIRED_ACCURACY_HIGH,
            distanceFilter: 50,               // metros mínimos entre reportes
            locationUpdateInterval: 15_000,   // (Android) intervalo objetivo
            fastestLocationUpdateInterval: 10_000,

            // ---- Persistencia / arranque ----
            stopOnTerminate: false,           // sigue tras cerrar la app
            startOnBoot: true,                // rearranca tras reiniciar el móvil
            enableHeadless: true,             // (Android) eventos con la app muerta
            heartbeatInterval: 60,            // latido periódico

            // ---- Subida HTTP nativa (la clave de todo) ----
            url,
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
            backgroundPermissionRationale: {
                title: 'Permitir ubicación "Siempre"',
                message:
                    'RedCarpet necesita tu ubicación en segundo plano para seguir tu ' +
                    'trayecto y avisar a tus contactos de confianza aunque la app esté cerrada.',
                positiveAction: 'Cambiar a "Permitir siempre"',
            },

            // ---- iOS ----
            stopTimeout: 5,
            pausesLocationUpdatesAutomatically: false,
            activityType: BG.ACTIVITY_TYPE_OTHER_NAVIGATION,

            // ---- Android: foreground service persistente ----
            foregroundService: true,
            notification: {
                title: 'RedCarpet activo',
                text: 'Rastreando tu ubicación para tu seguridad.',
                sticky: true,
            },
            // Pide desactivar la optimización de batería (si no, Android mata el servicio)
            ...(isAndroid ? { enableTimestampMeta: true } : {}),

            debug: false,
            logLevel: BG.LOG_LEVEL_OFF,
        });

        if (!state.enabled) {
            await BG.start();
        }
        return {
            stop: async () => {
                try {
                    locationSub?.remove?.();
                    await BG.stop();
                    await BG.removeListeners();
                } catch { /* noop */ }
            },
        };
    } catch (e) {
        console.warn('[BG] init nativa fallida:', e);
        return null;
    }
}
