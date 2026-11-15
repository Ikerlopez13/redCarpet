/** Capture time, not upload time: queued fixes must retain their actual age. */
export function normalizeNativeLocation(location: any, userId: string, now = Date.now()) {
    const lat = location?.coords?.latitude, lng = location?.coords?.longitude;
    const capturedAt = Date.parse(location?.timestamp);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180
        || !Number.isFinite(capturedAt) || capturedAt > now + 60_000 || capturedAt < now - 8 * 86400_000) return null;
    const accuracy = location.coords.accuracy;
    return {
        user_id: userId, lat, lng,
        created_at: new Date(Math.min(capturedAt, now)).toISOString(),
        accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
        speed: Number.isFinite(location.coords.speed) ? location.coords.speed : null,
        heading: Number.isFinite(location.coords.heading) ? location.coords.heading : null,
        battery_level: Number.isFinite(location.battery?.level) && location.battery.level >= 0 && location.battery.level <= 1 ? Math.round(location.battery.level * 100) : null,
    };
}
