import { describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import { dialEmergency, EMERGENCY_NUMBER, isEmergencyCallSimulated } from '../services/emergencyCall';

const production = { isDev: false, simulateFlag: undefined, isNative: true };

describe('llamada de emergencia', () => {
    it('el número de emergencias es 112 y es fijo', () => {
        expect(EMERGENCY_NUMBER).toBe('112');
    });

    it('en producción (dispositivo) abre tel:112 sin espacios ni barras', () => {
        const navigateTo = vi.fn();
        expect(dialEmergency(production, navigateTo)).toBe('dialed');
        expect(navigateTo).toHaveBeenCalledTimes(1);
        expect(navigateTo).toHaveBeenCalledWith('tel:112');
    });

    it('en desarrollo NUNCA se marca: modo simulación', () => {
        const navigateTo = vi.fn();
        const env = { ...production, isDev: true };
        expect(isEmergencyCallSimulated(env)).toBe(true);
        expect(dialEmergency(env, navigateTo)).toBe('simulated');
        expect(navigateTo).not.toHaveBeenCalled();
    });

    it('un build interno con VITE_SOS_SIMULATE_CALL=true tampoco marca', () => {
        const navigateTo = vi.fn();
        const env = { ...production, simulateFlag: 'true' };
        expect(dialEmergency(env, navigateTo)).toBe('simulated');
        expect(navigateTo).not.toHaveBeenCalled();
    });

    it('en navegador (sin plataforma nativa) no se marca', () => {
        const navigateTo = vi.fn();
        const env = { ...production, isNative: false };
        expect(dialEmergency(env, navigateTo)).toBe('simulated');
        expect(navigateTo).not.toHaveBeenCalled();
    });

    it('cualquier otro valor del flag no activa la simulación en producción', () => {
        expect(isEmergencyCallSimulated({ ...production, simulateFlag: 'false' })).toBe(false);
        expect(isEmergencyCallSimulated({ ...production, simulateFlag: '' })).toBe(false);
    });

    it('si abrir el marcador lanza un error, devuelve "failed" para mostrar el 112 en grande', () => {
        const navigateTo = vi.fn(() => { throw new Error('blocked'); });
        expect(dialEmergency(production, navigateTo)).toBe('failed');
    });

    it('con el entorno real de los tests (vitest, no nativo) es siempre simulación', () => {
        expect(isEmergencyCallSimulated()).toBe(true);
        expect(dialEmergency()).toBe('simulated');
    });
});
