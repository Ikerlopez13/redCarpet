// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import es from '../locales/es.json';
const state = vi.hoisted(() => ({ pathname: '/', user: { id: 'ui-user' } }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('react-router-dom', () => ({ useLocation: () => ({ pathname: state.pathname }) }));
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'web' } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').reduce((o: any, k: string) => o?.[k], es) ?? key }) }));
import { LocationDisclosure } from '../components/LocationDisclosure';
import { resetLocationDisclosureChoice, withLocationDisclosure } from '../services/locationDisclosureService';
let root: Root;
beforeEach(async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear(); state.pathname = '/';
    const element = document.createElement('div'); document.body.appendChild(element);
    root = createRoot(element);
    await act(async () => { root.render(<LocationDisclosure />); });
    resetLocationDisclosureChoice();
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; });

it('shows the full background disclosure and does not start the SDK until acceptance', async () => {
    const start = vi.fn(); let result!: Promise<unknown>;
    await act(async () => { result = withLocationDisclosure('background', async () => true, start); });
    const dialog = document.querySelector('[role=dialog]');
    expect(dialog?.textContent).toContain('ubicación precisa');
    expect(dialog?.textContent).toContain('servidores');
    expect(dialog?.textContent).toContain('cerrada o no está en uso');
    expect(dialog?.textContent).toContain('círculo de confianza');
    expect(start).not.toHaveBeenCalled();
    await act(async () => { (dialog?.querySelector('button') as HTMLButtonElement).click(); await result; });
    expect(start).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role=dialog]')).toBeNull();
});

it('Now not does not grant consent or start location collection', async () => {
    const start = vi.fn(); let rejected!: Promise<unknown>;
    await act(async () => { rejected = withLocationDisclosure('foreground', async () => true, start).catch(e => e); });
    await act(async () => { (document.querySelectorAll('[role=dialog] button')[1] as HTMLButtonElement).click(); await rejected; });
    expect(start).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
});

it('leaving the screen cancels the pending request instead of treating navigation as consent', async () => {
    const start = vi.fn(); let rejected!: Promise<unknown>;
    await act(async () => { rejected = withLocationDisclosure('foreground', async () => true, start).catch(e => e); });
    await act(async () => { state.pathname = '/privacy'; root.render(<LocationDisclosure />); });
    await rejected;
    expect(start).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
});
