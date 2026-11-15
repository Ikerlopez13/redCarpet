interface TimedLocation {
    lastLocationAt?: string; lat: number; lng: number; lastUpdate: string;
    battery: number | null; speed: string | null; status: string;
}
/** An in-flight snapshot must not overwrite a newer realtime fix. Keep other profile fields fresh. */
export function keepNewerLocation<T extends TimedLocation>(snapshot: T, current?: T): T {
    const oldTime = Date.parse(current?.lastLocationAt || '');
    const incomingTime = Date.parse(snapshot.lastLocationAt || '');
    if (!current || !Number.isFinite(oldTime) || (Number.isFinite(incomingTime) && incomingTime >= oldTime)) return snapshot;
    return { ...snapshot, lat: current.lat, lng: current.lng, lastLocationAt: current.lastLocationAt,
        lastUpdate: current.lastUpdate, battery: current.battery, speed: current.speed, status: current.status };
}
