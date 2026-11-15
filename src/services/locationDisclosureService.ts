export type LocationScope = 'foreground' | 'background';
export type DisclosureHandler = (scope: LocationScope) => Promise<boolean>;
const VERSION = '2026-09-29-v1';
let subject: string | null = null;
let handler: DisclosureHandler | null = null;
let queue: Promise<unknown> = Promise.resolve();
const declined = new Set<string>();

export class LocationConsentError extends Error {
    constructor(message = 'Location disclosure was not accepted') { super(message); }
}

export function registerLocationDisclosure(userId: string | null, show: DisclosureHandler) {
    subject = userId;
    handler = show;
    return () => {
        if (handler === show) { handler = null; subject = null; }
    };
}

export function hasLocationDisclosure(scope: LocationScope): boolean {
    if (!subject) return false;
    try { return localStorage.getItem(`location-disclosure:${VERSION}:${subject}:${scope}`) !== null; }
    catch { return false; }
}

/** Serializes disclosures AND OS prompts so concurrent map/SOS requests cannot bypass them. */
export function withLocationDisclosure<T>(scope: LocationScope, needsOSPrompt: () => Promise<boolean>, action: () => Promise<T>): Promise<T> {
    const requestedSubject = subject;
    const run = queue.catch(() => {}).then(async () => {
        if (!requestedSubject || subject !== requestedSubject || !handler) throw new LocationConsentError();
        const key = `location-disclosure:${VERSION}:${requestedSubject}:${scope}`;
        if (declined.has(key)) throw new LocationConsentError();
        if (!hasLocationDisclosure(scope) || await needsOSPrompt()) {
            const accepted = await handler(scope);
            if (!accepted || subject !== requestedSubject || !handler) {
                declined.add(key);
                throw new LocationConsentError();
            }
            // This records our disclosure acceptance, not the OS permission level.
            localStorage.setItem(key, JSON.stringify({ version: VERSION, acceptedAt: new Date().toISOString() }));
        }
        return action();
    });
    queue = run;
    return run;
}

/** Explicit Settings action; never called by automatic startup. */
export function resetLocationDisclosureChoice() {
    if (!subject) return;
    for (const scope of ['foreground', 'background'] as const) {
        const key = `location-disclosure:${VERSION}:${subject}:${scope}`;
        declined.delete(key);
        localStorage.removeItem(key);
    }
}
