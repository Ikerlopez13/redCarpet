// @vitest-environment happy-dom
vi.mock('@capacitor/app', () => ({ App: { addListener: vi.fn(async () => ({ remove: vi.fn() })), getState: vi.fn(async () => ({ isActive: true })) } }));
import { beforeEach, describe, expect, it, vi } from 'vitest';
const native = vi.hoisted(() => ({
    checkPermissions: vi.fn(), requestPermissions: vi.fn(),
    getCurrentPosition: vi.fn(), watchPosition: vi.fn(), clearWatch: vi.fn(),
}));
vi.mock('@capacitor/geolocation', () => ({ Geolocation: native }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));

beforeEach(() => {
    vi.resetModules(); vi.clearAllMocks(); localStorage.clear();
    native.checkPermissions.mockResolvedValue({ location: 'prompt', coarseLocation: 'prompt' });
    native.requestPermissions.mockImplementation(async () => {
        native.checkPermissions.mockResolvedValue({ location: 'granted', coarseLocation: 'granted' });
        return { location: 'granted', coarseLocation: 'granted' };
    });
    native.getCurrentPosition.mockResolvedValue({ coords: { latitude: 41, longitude: 2 } });
    native.watchPosition.mockResolvedValue('watch-1');
});

async function setup(show = vi.fn(async () => true)) {
    const consent = await import('../services/locationDisclosureService');
    const remove = consent.registerLocationDisclosure('user-1', show);
    const { Geolocation } = await import('../services/consentedGeolocation');
    return { ...consent, Geolocation, show, remove };
}

describe('disclosure before any location access', () => {
    it('does not request an OS permission or read GPS until affirmative acceptance', async () => {
        let accept!: (value: boolean) => void;
        const show = vi.fn(() => new Promise<boolean>(resolve => { accept = resolve; }));
        const { Geolocation } = await setup(show);
        const result = Geolocation.getCurrentPosition();
        await vi.waitFor(() => expect(show).toHaveBeenCalledWith('foreground'));
        expect(native.requestPermissions).not.toHaveBeenCalled();
        expect(native.getCurrentPosition).not.toHaveBeenCalled();
        accept(true); await result;
        expect(native.requestPermissions).toHaveBeenCalledTimes(1);
        expect(native.getCurrentPosition).toHaveBeenCalledTimes(1);
    });
    it('declining prevents permissions, GPS and repeated automatic requests', async () => {
        const { Geolocation, show } = await setup(vi.fn(async () => false));
        await expect(Geolocation.getCurrentPosition()).rejects.toThrow('not accepted');
        await expect(Geolocation.watchPosition({}, () => {})).rejects.toThrow('not accepted');
        expect(show).toHaveBeenCalledTimes(1);
        expect(native.requestPermissions).not.toHaveBeenCalled();
        expect(native.getCurrentPosition).not.toHaveBeenCalled();
        expect(native.watchPosition).not.toHaveBeenCalled();
    });
    it('serializes simultaneous Home, map and tracking requests into one OS prompt', async () => {
        const { Geolocation, show } = await setup();
        await Promise.all([Geolocation.getCurrentPosition(), Geolocation.getCurrentPosition(), Geolocation.watchPosition({}, () => {})]);
        expect(show).toHaveBeenCalledTimes(1);
        expect(native.requestPermissions).toHaveBeenCalledTimes(1);
    });
    it('requires disclosure on upgrade even if the OS permission already exists', async () => {
        native.checkPermissions.mockResolvedValue({ location: 'granted', coarseLocation: 'granted' });
        const { Geolocation, show } = await setup(vi.fn(async () => false));
        await expect(Geolocation.getCurrentPosition()).rejects.toThrow();
        expect(show).toHaveBeenCalledTimes(1);
        expect(native.getCurrentPosition).not.toHaveBeenCalled();
    });
    it('never treats foreground acceptance as permission to initialize the background SDK', async () => {
        const { Geolocation, show, withLocationDisclosure } = await setup();
        await Geolocation.getCurrentPosition();
        show.mockResolvedValue(false);
        const startSDK = vi.fn();
        await expect(withLocationDisclosure('background', async () => true, startSDK)).rejects.toThrow();
        expect(show).toHaveBeenLastCalledWith('background');
        expect(startSDK).not.toHaveBeenCalled();
    });
    it('does not collect after the user refuses the OS prompt', async () => {
        native.requestPermissions.mockResolvedValue({ location: 'denied', coarseLocation: 'denied' });
        const { Geolocation } = await setup();
        await expect(Geolocation.getCurrentPosition()).rejects.toThrow('permission denied');
        expect(native.getCurrentPosition).not.toHaveBeenCalled();
    });
    it('shows the disclosure again before re-requesting a revoked OS permission', async () => {
        const { Geolocation, show } = await setup();
        await Geolocation.getCurrentPosition();
        native.checkPermissions.mockResolvedValue({ location: 'denied', coarseLocation: 'denied' });
        await Geolocation.getCurrentPosition();
        expect(show).toHaveBeenCalledTimes(2);
    });
    it('does not reuse another account’s consent', async () => {
        const { Geolocation, show, registerLocationDisclosure } = await setup();
        await Geolocation.getCurrentPosition();
        registerLocationDisclosure('user-2', show);
        await Geolocation.getCurrentPosition();
        expect(show).toHaveBeenCalledTimes(2);
    });
    it('fails closed before the disclosure UI mounts and after it unmounts', async () => {
        const { Geolocation } = await import('../services/consentedGeolocation');
        await expect(Geolocation.getCurrentPosition()).rejects.toThrow();
        const { registerLocationDisclosure } = await import('../services/locationDisclosureService');
        const remove = registerLocationDisclosure('user', vi.fn(async () => true));
        remove();
        await expect(Geolocation.getCurrentPosition()).rejects.toThrow();
        expect(native.getCurrentPosition).not.toHaveBeenCalled();
    });
});

it('an explicit retry reopens the disclosure after a previous decline', async () => {
    const { Geolocation, show, resetLocationDisclosureChoice } = await setup(vi.fn(async () => false));
    await expect(Geolocation.getCurrentPosition()).rejects.toThrow();
    resetLocationDisclosureChoice(); show.mockResolvedValue(true);
    await Geolocation.getCurrentPosition();
    expect(show).toHaveBeenCalledTimes(2);
    expect(native.getCurrentPosition).toHaveBeenCalledTimes(1);
});

it('cancels an accepted but stale request when the account changes while the dialog is open', async () => {
    let accept!: (value: boolean) => void;
    const { Geolocation, show, registerLocationDisclosure } = await setup(vi.fn(() => new Promise<boolean>(resolve => { accept = resolve; })));
    const request = Geolocation.getCurrentPosition();
    const rejected = expect(request).rejects.toThrow();
    await vi.waitFor(() => expect(show).toHaveBeenCalled());
    registerLocationDisclosure('different-user', vi.fn(async () => true));
    accept(true); await rejected;
    expect(native.requestPermissions).not.toHaveBeenCalled();
    expect(native.getCurrentPosition).not.toHaveBeenCalled();
});
