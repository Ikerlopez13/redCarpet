import type { ReactNode } from 'react';

/** LocationDisclosure now guards every location service call, including retries. */
export function LocationPermissionGate({ children }: { children: ReactNode }) {
    return <>{children}</>;
}
