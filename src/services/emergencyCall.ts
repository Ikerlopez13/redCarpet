import { Capacitor } from '@capacitor/core';

/**
 * Llamada al número de emergencias.
 *
 * ⚠️ NUNCA se llama de verdad al 112 en pruebas.
 * - Producción (build normal en dispositivo): abre el marcador / la confirmación
 *   del sistema con el 112. El número es fijo y no se puede cambiar por config.
 * - Desarrollo (`vite dev`), web, tests y builds internas compiladas con
 *   `VITE_SOS_SIMULATE_CALL=true`: MODO SIMULACIÓN. No se abre ningún marcador;
 *   solo se registra en el log y la UI muestra un aviso de simulación.
 *
 * Plataformas (comportamiento esperado, no es un fallo):
 * - iOS muestra su propia confirmación antes de llamar.
 * - Android abre el marcador con el 112 escrito y el usuario pulsa llamar.
 */
export const EMERGENCY_NUMBER = '112';

export type EmergencyDialResult = 'dialed' | 'simulated' | 'failed';

interface DialEnvironment {
    isDev: boolean;
    simulateFlag: string | undefined;
    isNative: boolean;
}

function currentEnvironment(): DialEnvironment {
    return {
        isDev: import.meta.env.DEV === true,
        simulateFlag: import.meta.env.VITE_SOS_SIMULATE_CALL as string | undefined,
        isNative: Capacitor.isNativePlatform(),
    };
}

/** `true` si en este build la llamada al 112 es simulada (no se marca nada). */
export function isEmergencyCallSimulated(env: DialEnvironment = currentEnvironment()): boolean {
    if (env.isDev) return true;
    if (env.simulateFlag === 'true') return true;
    // En navegador (dashboard, landing, pruebas) no hay marcador que abrir.
    return !env.isNative;
}

/**
 * Abre el marcador con el número de emergencias.
 *
 * No se usa `canOpenURL`: en iOS devuelve `false` en simulador y exige declarar
 * el esquema; se intenta abrir directamente y se trata el error. Se usa
 * `window.location.href` porque `window.open('tel:')` no abría el marcador de
 * forma fiable dentro del WKWebView.
 *
 * Si devuelve `'failed'` o `'simulated'`, quien llama debe enseñar el número en
 * grande para que el usuario pueda marcarlo a mano.
 */
export function dialEmergency(
    env: DialEnvironment = currentEnvironment(),
    navigateTo: (url: string) => void = url => { window.location.href = url; },
): EmergencyDialResult {
    if (isEmergencyCallSimulated(env)) {
        console.info(`[SOS] SIMULACIÓN: aquí se abriría el marcador con el ${EMERGENCY_NUMBER}. No se ha llamado.`);
        return 'simulated';
    }
    try {
        navigateTo(`tel:${EMERGENCY_NUMBER}`);
        return 'dialed';
    } catch (err) {
        console.error('[SOS] No se pudo abrir el marcador:', err);
        return 'failed';
    }
}
