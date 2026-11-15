import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    createHoldController,
    SOS_HOLD_COOLDOWN_MS,
    SOS_HOLD_DURATION_MS,
    type HoldState,
} from '../hooks/holdController';

function setup(overrides: Partial<Parameters<typeof createHoldController>[0]> = {}) {
    const onTrigger = vi.fn();
    const onHoldStart = vi.fn();
    const onHoldCancel = vi.fn();
    const states: HoldState[] = [];
    const controller = createHoldController({
        durationMs: SOS_HOLD_DURATION_MS,
        cooldownMs: SOS_HOLD_COOLDOWN_MS,
        onTrigger,
        onHoldStart,
        onHoldCancel,
        onStateChange: state => states.push(state),
        ...overrides,
    });
    return { controller, onTrigger, onHoldStart, onHoldCancel, states };
}

describe('gesto SOS: mantener pulsado 3 s', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('la duración del SOS es de 3 segundos', () => {
        expect(SOS_HOLD_DURATION_MS).toBe(3000);
    });

    it('dispara exactamente a los 3000 ms, al PRIMER intento', () => {
        const { controller, onTrigger, onHoldStart, states } = setup();
        expect(controller.getState()).toBe('idle');

        expect(controller.press()).toBe(true);
        expect(onHoldStart).toHaveBeenCalledTimes(1);
        expect(controller.getState()).toBe('holding');

        vi.advanceTimersByTime(2999);
        expect(onTrigger).not.toHaveBeenCalled();

        vi.advanceTimersByTime(1);
        expect(onTrigger).toHaveBeenCalledTimes(1);
        expect(controller.getState()).toBe('triggered');
        expect(states).toEqual(['holding', 'triggered']);
    });

    it('soltar a los 2999 ms cancela limpiamente: sin disparo ni temporizadores colgados', () => {
        const { controller, onTrigger, onHoldCancel } = setup();
        controller.press();
        vi.advanceTimersByTime(2999);
        controller.release();

        expect(onHoldCancel).toHaveBeenCalledTimes(1);
        expect(controller.getState()).toBe('idle');
        expect(vi.getTimerCount()).toBe(0);

        vi.advanceTimersByTime(10_000);
        expect(onTrigger).not.toHaveBeenCalled();
    });

    it('tras una cancelación, el siguiente intento dispara con normalidad', () => {
        const { controller, onTrigger } = setup();
        controller.press();
        vi.advanceTimersByTime(500);
        controller.release();

        expect(controller.press()).toBe(true);
        vi.advanceTimersByTime(3000);
        expect(onTrigger).toHaveBeenCalledTimes(1);
    });

    it('doble pulsación rápida: la segunda se ignora y solo hay un disparo', () => {
        const { controller, onTrigger, onHoldStart } = setup();
        expect(controller.press()).toBe(true);
        vi.advanceTimersByTime(50);
        expect(controller.press()).toBe(false);
        expect(onHoldStart).toHaveBeenCalledTimes(1);

        // El temporizador no se reinicia con la segunda pulsación.
        vi.advanceTimersByTime(2950);
        expect(onTrigger).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(10_000);
        expect(onTrigger).toHaveBeenCalledTimes(1);
    });

    it('tap, tap, mantener: dos toques cortos no dejan nada armado', () => {
        const { controller, onTrigger } = setup();
        for (let i = 0; i < 2; i++) {
            controller.press();
            vi.advanceTimersByTime(120);
            controller.release();
            vi.advanceTimersByTime(80);
        }
        expect(onTrigger).not.toHaveBeenCalled();
        controller.press();
        vi.advanceTimersByTime(2999);
        expect(onTrigger).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(onTrigger).toHaveBeenCalledTimes(1);
    });

    it('soltar después del disparo NO lo cancela y abre un cooldown', () => {
        const { controller, onTrigger, onHoldCancel, states } = setup();
        controller.press();
        vi.advanceTimersByTime(3000);
        controller.release();

        expect(onHoldCancel).not.toHaveBeenCalled();
        expect(controller.getState()).toBe('cooldown');
        expect(controller.press()).toBe(false);

        vi.advanceTimersByTime(SOS_HOLD_COOLDOWN_MS);
        expect(controller.getState()).toBe('idle');
        expect(onTrigger).toHaveBeenCalledTimes(1);
        expect(states).toEqual(['holding', 'triggered', 'cooldown', 'idle']);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('si el dedo sigue abajo tras el disparo, no se vuelve a disparar', () => {
        const { controller, onTrigger } = setup();
        controller.press();
        vi.advanceTimersByTime(30_000);
        expect(onTrigger).toHaveBeenCalledTimes(1);
        expect(controller.getState()).toBe('triggered');
        expect(controller.press()).toBe(false);
    });

    it('release repetido (pointerup + pointercancel + blur) es idempotente', () => {
        const { controller, onHoldCancel } = setup();
        controller.press();
        controller.release();
        controller.release();
        controller.release();
        expect(onHoldCancel).toHaveBeenCalledTimes(1);
        expect(controller.getState()).toBe('idle');
    });

    it('release sin pulsación previa no hace nada', () => {
        const { controller, onHoldCancel, onTrigger } = setup();
        controller.release();
        expect(onHoldCancel).not.toHaveBeenCalled();
        expect(onTrigger).not.toHaveBeenCalled();
    });

    it('desmontar durante la pulsación no dispara después', () => {
        const { controller, onTrigger, onHoldCancel } = setup();
        controller.press();
        vi.advanceTimersByTime(1500);
        controller.dispose();

        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(10_000);
        expect(onTrigger).not.toHaveBeenCalled();
        expect(onHoldCancel).not.toHaveBeenCalled();
        expect(controller.press()).toBe(false);
    });

    it('desmontar durante el cooldown limpia el temporizador', () => {
        const { controller } = setup();
        controller.press();
        vi.advanceTimersByTime(3000);
        controller.release();
        controller.dispose();
        expect(vi.getTimerCount()).toBe(0);
    });
});
