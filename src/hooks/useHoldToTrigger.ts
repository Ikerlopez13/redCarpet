import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
    createHoldController,
    SOS_HOLD_COOLDOWN_MS,
    type HoldController,
    type HoldState,
} from './holdController';

interface UseHoldToTriggerOptions {
    durationMs: number;
    cooldownMs?: number;
    onHoldStart?: () => void;
    onHoldCancel?: () => void;
    onTrigger: () => void;
}

/**
 * Envoltorio React de `createHoldController`.
 *
 * Los callbacks se leen siempre desde un ref, así que el temporizador nunca
 * ejecuta un closure antiguo aunque el componente se haya re-renderizado
 * durante la pulsación. El controlador se crea una sola vez por montaje y
 * `press`/`release` tienen identidad estable.
 */
export function useHoldToTrigger(options: UseHoldToTriggerOptions) {
    const optionsRef = useRef(options);
    useLayoutEffect(() => {
        optionsRef.current = options;
    });

    const [state, setState] = useState<HoldState>('idle');
    const controllerRef = useRef<HoldController | null>(null);

    const getController = useCallback(() => {
        if (!controllerRef.current) {
            controllerRef.current = createHoldController({
                durationMs: optionsRef.current.durationMs,
                cooldownMs: optionsRef.current.cooldownMs ?? SOS_HOLD_COOLDOWN_MS,
                onHoldStart: () => optionsRef.current.onHoldStart?.(),
                onHoldCancel: () => optionsRef.current.onHoldCancel?.(),
                onTrigger: () => optionsRef.current.onTrigger(),
                onStateChange: setState,
            });
        }
        return controllerRef.current;
    }, []);

    useEffect(() => () => {
        controllerRef.current?.dispose();
        controllerRef.current = null;
    }, []);

    const press = useCallback(() => getController().press(), [getController]);
    const release = useCallback(() => getController().release(), [getController]);

    return { state, press, release };
}
