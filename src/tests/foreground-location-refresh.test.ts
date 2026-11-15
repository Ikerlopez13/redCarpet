import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ change: null as any, remove: vi.fn(), active: true }));
vi.mock('@capacitor/app', () => ({ App: {
    addListener: vi.fn(async (_event, callback) => { mock.change = callback; return { remove: mock.remove }; }),
    getState: vi.fn(async () => ({ isActive: mock.active })),
} }));
import { startForegroundLocationRefresh } from '../services/foregroundLocationRefresh';
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); mock.active = true; });
afterEach(() => { vi.useRealTimers(); });
it('refreshes stationary foreground devices, stops on background and resumes immediately', async () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    const stop = await startForegroundLocationRefresh(refresh);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    mock.change({ isActive: false });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    mock.change({ isActive: true });
    expect(refresh).toHaveBeenCalledTimes(4);
    await stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).toHaveBeenCalledTimes(4);
    expect(mock.remove).toHaveBeenCalledTimes(1);
});
it('does not overlap slow GPS requests or start polling while backgrounded', async () => {
    mock.active = false;
    let resolve!: () => void;
    const refresh = vi.fn(() => new Promise<void>(r => { resolve = r; }));
    const stop = await startForegroundLocationRefresh(refresh);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).not.toHaveBeenCalled();
    mock.change({ isActive: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    mock.change({ isActive: false });
    resolve();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    await stop();
});
