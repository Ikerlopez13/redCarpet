// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../locales/es.json';

const mocks = vi.hoisted(() => ({
    navigate: vi.fn(),
    startSOSPreview: vi.fn(() => Promise.resolve(true)),
    stopSOSPreview: vi.fn(() => Promise.resolve()),
    cameraPermission: 'granted' as 'granted' | 'prompt' | 'denied',
}));

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false, user: { id: 'u1' } }) }));
vi.mock('react-router-dom', () => ({
    Outlet: () => null,
    useLocation: () => ({ pathname: '/' }),
    useNavigate: () => mocks.navigate,
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' } }));
vi.mock('@capacitor/camera', () => ({
    Camera: { checkPermissions: () => Promise.resolve({ camera: mocks.cameraPermission }) },
}));
vi.mock('@capacitor/haptics', () => ({
    Haptics: { impact: () => Promise.resolve(), notification: () => Promise.resolve() },
    ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM', Heavy: 'HEAVY' },
    NotificationType: { Success: 'SUCCESS' },
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key.split('.').reduce((o: any, k: string) => o?.[k], es) ?? key }),
}));
vi.mock('../services/sosService', () => ({
    startSOSPreview: mocks.startSOSPreview,
    stopSOSPreview: mocks.stopSOSPreview,
}));
vi.mock('../pages/SOSActivePage', () => ({ SOSActivePage: () => null }));
vi.mock('../components/layout/AppLoader', () => ({ AppLoader: () => null }));

import { MobileShell } from '../components/layout/MobileShell';

let root: Root;
let host: HTMLDivElement;

const sosButton = () => {
    const button = Array.from(host.querySelectorAll('button'))
        .find(b => b.getAttribute('aria-label') === es.sos_hold.aria_label);
    if (!button) throw new Error('SOS button not found');
    return button as HTMLButtonElement;
};

const pointer = async (type: string, target: EventTarget = sosButton()) => {
    await act(async () => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, { pointerId: 1, pointerType: 'touch', button: 0 });
        target.dispatchEvent(event);
    });
};

const advance = async (ms: number) => {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};

const mount = async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root.render(<MobileShell />); });
    // Deja resolver la consulta del permiso de cámara hecha al montar.
    await advance(0);
};

beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    localStorage.clear();
    mocks.navigate.mockClear();
    mocks.startSOSPreview.mockClear();
    mocks.stopSOSPreview.mockClear();
    mocks.cameraPermission = 'granted';
});

afterEach(async () => {
    await act(async () => { root.unmount(); });
    host.remove();
    vi.useRealTimers();
});

describe('botón SOS de la barra inferior', () => {
    it('recién montado, mantener 3 s activa el SOS al PRIMER intento', async () => {
        await mount();
        await pointer('pointerdown');
        expect(host.textContent).toContain(es.sos_hold.hold_title);

        await advance(2999);
        expect(mocks.navigate).not.toHaveBeenCalled();

        await advance(1);
        expect(mocks.navigate).toHaveBeenCalledTimes(1);
        const [path, options] = mocks.navigate.mock.calls[0];
        expect(path).toBe('/emergency-live');
        expect(options.state).toMatchObject({ autoStartSOS: true, source: 'bottom-nav-hold', mode: 'visible' });
    });

    it('soltar antes de los 3 s cancela y no activa nada', async () => {
        await mount();
        await pointer('pointerdown');
        await advance(2999);
        await pointer('pointerup');
        await advance(10_000);

        expect(mocks.navigate).not.toHaveBeenCalled();
        expect(host.textContent).not.toContain(es.sos_hold.hold_title);
    });

    it('un toque cancelado por el sistema (pointercancel) cancela la pulsación', async () => {
        await mount();
        await pointer('pointerdown');
        await advance(1000);
        await pointer('pointercancel', window);
        await advance(10_000);
        expect(mocks.navigate).not.toHaveBeenCalled();
    });

    it('pasar la app a segundo plano durante la pulsación la cancela', async () => {
        await mount();
        await pointer('pointerdown');
        await advance(1000);
        await act(async () => { window.dispatchEvent(new Event('blur')); });
        await advance(10_000);
        expect(mocks.navigate).not.toHaveBeenCalled();
    });

    it('seguir pulsando después del disparo no activa el SOS dos veces', async () => {
        await mount();
        await pointer('pointerdown');
        await advance(3000);
        await advance(8000);
        await pointer('pointerup');
        await pointer('click');
        await advance(5000);
        expect(mocks.navigate).toHaveBeenCalledTimes(1);
        expect(host.textContent).not.toContain(es.sos_hold.confirm_title);
    });

    it('desmontar durante la pulsación no activa nada después', async () => {
        await mount();
        await pointer('pointerdown');
        await advance(1500);
        await act(async () => { root.render(<div />); });
        await advance(10_000);
        expect(mocks.navigate).not.toHaveBeenCalled();
        await act(async () => { root.render(<MobileShell />); });
    });

    it('sin permiso de cámara concedido, la cámara NO se toca durante el gesto', async () => {
        mocks.cameraPermission = 'prompt';
        await mount();
        await pointer('pointerdown');
        await advance(3000);
        expect(mocks.startSOSPreview).not.toHaveBeenCalled();
        expect(mocks.navigate).toHaveBeenCalledTimes(1);
    });

    it('con permiso concedido precalienta la cámara y la suelta si se cancela', async () => {
        await mount();
        await pointer('pointerdown');
        expect(mocks.startSOSPreview).toHaveBeenCalledTimes(1);
        await advance(500);
        await pointer('pointerup');
        expect(mocks.stopSOSPreview).toHaveBeenCalledTimes(1);
    });

    it('con un SOS ya en curso vuelve a su pantalla sin crear otro aviso', async () => {
        localStorage.setItem('redcarpet_active_sos', JSON.stringify({ alertId: 'a1', reason: 'security', mode: 'visible' }));
        await mount();
        await pointer('pointerdown');
        await advance(3000);
        const [path, options] = mocks.navigate.mock.calls[0];
        expect(path).toBe('/emergency-live');
        expect(options.state).toMatchObject({ alertId: 'a1', resumed: true });
        expect(options.state.autoStartSOS).toBeUndefined();
    });

    it('accesibilidad: un toque corto o el lector de pantalla abren una confirmación', async () => {
        await mount();
        const button = sosButton();
        expect(button.getAttribute('aria-label')).toBe(es.sos_hold.aria_label);

        // Activación sin gesto (VoiceOver/TalkBack/teclado): solo llega `click`.
        await pointer('click');
        expect(host.textContent).toContain(es.sos_hold.confirm_title);
        expect(mocks.navigate).not.toHaveBeenCalled();

        const activate = Array.from(host.querySelectorAll('button'))
            .find(b => b.textContent === es.sos_hold.confirm_activate) as HTMLButtonElement;
        await pointer('click', activate);
        expect(mocks.navigate).toHaveBeenCalledTimes(1);
        expect(mocks.navigate.mock.calls[0][1].state).toMatchObject({ autoStartSOS: true, source: 'bottom-nav-confirm' });
    });

    it('la confirmación se puede cancelar sin activar nada', async () => {
        await mount();
        await pointer('click');
        const cancel = Array.from(host.querySelectorAll('button'))
            .find(b => b.textContent === es.sos_hold.confirm_cancel) as HTMLButtonElement;
        await pointer('click', cancel);
        expect(host.textContent).not.toContain(es.sos_hold.confirm_title);
        expect(mocks.navigate).not.toHaveBeenCalled();
    });

    it('mantener un rato y soltar no abre la confirmación', async () => {
        await mount();
        await pointer('pointerdown');
        await advance(1200);
        await pointer('pointerup');
        await pointer('click');
        expect(host.textContent).not.toContain(es.sos_hold.confirm_title);
    });
});
