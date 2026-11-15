/**
 * Máquina de estados del gesto "mantener pulsado para disparar" (SOS).
 *
 *   idle ──press──▶ holding ──(durationMs)──▶ triggered ──release──▶ cooldown ──(cooldownMs)──▶ idle
 *                      │
 *                      └──release/cancel──▶ idle
 *
 * Reglas (función de seguridad, no cambiar a la ligera):
 * - El disparo depende de UN temporizador propio, nunca de que termine una
 *   animación ni de un re-render de React.
 * - Un solo disparo por pulsación (idempotente). Una segunda pulsación durante
 *   `holding`, `triggered` o `cooldown` se ignora.
 * - Soltar antes de tiempo cancela y no deja temporizadores colgados.
 * - `dispose()` (desmontaje) limpia todo y no dispara nada después.
 *
 * Sin dependencias de React ni del DOM para poder probarla con temporizadores
 * falsos (ver src/tests/hold-controller.test.ts).
 */

export type HoldState = 'idle' | 'holding' | 'triggered' | 'cooldown';

export interface HoldControllerOptions {
    /** Tiempo que hay que mantener pulsado para disparar. */
    durationMs: number;
    /** Tiempo tras un disparo durante el que se ignoran nuevas pulsaciones. */
    cooldownMs?: number;
    /** Empieza una pulsación válida. */
    onHoldStart?: () => void;
    /** Se soltó (o el sistema canceló el toque) antes de `durationMs`. */
    onHoldCancel?: () => void;
    /** Se cumplió `durationMs`. Se llama exactamente una vez por pulsación. */
    onTrigger: () => void;
    onStateChange?: (state: HoldState) => void;
}

export interface HoldController {
    /** Dedo/puntero abajo. Devuelve `true` si ha empezado una pulsación nueva. */
    press(): boolean;
    /** Dedo/puntero arriba o toque cancelado por el sistema. Idempotente. */
    release(): void;
    getState(): HoldState;
    /** Limpia temporizadores. Tras llamarlo, la instancia no vuelve a disparar. */
    dispose(): void;
}

export const SOS_HOLD_DURATION_MS = 3000;
export const SOS_HOLD_COOLDOWN_MS = 1500;

export function createHoldController(options: HoldControllerOptions): HoldController {
    const cooldownMs = options.cooldownMs ?? SOS_HOLD_COOLDOWN_MS;
    let state: HoldState = 'idle';
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    let cooldownTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const setState = (next: HoldState) => {
        if (state === next) return;
        state = next;
        options.onStateChange?.(next);
    };

    const clearHoldTimer = () => {
        if (holdTimer !== null) {
            clearTimeout(holdTimer);
            holdTimer = null;
        }
    };

    const clearCooldownTimer = () => {
        if (cooldownTimer !== null) {
            clearTimeout(cooldownTimer);
            cooldownTimer = null;
        }
    };

    const startCooldown = () => {
        setState('cooldown');
        clearCooldownTimer();
        cooldownTimer = setTimeout(() => {
            cooldownTimer = null;
            if (!disposed) setState('idle');
        }, cooldownMs);
    };

    return {
        press() {
            if (disposed || state !== 'idle') return false;
            setState('holding');
            options.onHoldStart?.();
            clearHoldTimer();
            holdTimer = setTimeout(() => {
                holdTimer = null;
                if (disposed || state !== 'holding') return;
                setState('triggered');
                options.onTrigger();
            }, options.durationMs);
            return true;
        },

        release() {
            if (disposed) return;
            if (state === 'holding') {
                clearHoldTimer();
                setState('idle');
                options.onHoldCancel?.();
                return;
            }
            // Soltar DESPUÉS del disparo no es una cancelación: el SOS sigue.
            if (state === 'triggered') startCooldown();
        },

        getState: () => state,

        dispose() {
            disposed = true;
            clearHoldTimer();
            clearCooldownTimer();
            state = 'idle';
        },
    };
}
