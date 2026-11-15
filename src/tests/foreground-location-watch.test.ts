import { beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ change: null as any, watch: vi.fn(), clear: vi.fn(), remove: vi.fn() }));
vi.mock('@capacitor/app', () => ({ App: {
    addListener: vi.fn(async (_event, callback) => { mock.change = callback; return { remove: mock.remove }; }),
    getState: vi.fn(async () => ({ isActive: true })),
} }));
vi.mock('@capacitor/geolocation', () => ({ Geolocation: { watchPosition: mock.watch, clearWatch: mock.clear } }));
import { foregroundLocationWatch } from '../services/foregroundLocationWatch';
beforeEach(() => { vi.clearAllMocks(); mock.watch.mockResolvedValue('gps'); mock.clear.mockResolvedValue(undefined); });
it('stops the UI GPS on background, resumes on foreground and removes it on cleanup', async () => {
    const stop = await foregroundLocationWatch({}, vi.fn());
    expect(mock.watch).toHaveBeenCalledTimes(1);
    mock.change({ isActive: false });
    await vi.waitFor(() => expect(mock.clear).toHaveBeenCalledWith({ id: 'gps' }));
    mock.change({ isActive: true });
    await vi.waitFor(() => expect(mock.watch).toHaveBeenCalledTimes(2));
    await stop();
    expect(mock.clear).toHaveBeenCalledTimes(2);
    expect(mock.remove).toHaveBeenCalledTimes(1);
});
it('clears a GPS watch that finishes starting after the app was backgrounded', async () => {
    let resolve!: (id: string) => void;
    mock.watch.mockReturnValue(new Promise<string>(r => { resolve = r; }));
    const pending = foregroundLocationWatch({}, vi.fn());
    await vi.waitFor(() => expect(mock.watch).toHaveBeenCalled());
    mock.change({ isActive: false });
    resolve('late-gps');
    const stop = await pending;
    expect(mock.clear).toHaveBeenCalledWith({ id: 'late-gps' });
    await stop();
    expect(mock.clear).toHaveBeenCalledTimes(1);
});
