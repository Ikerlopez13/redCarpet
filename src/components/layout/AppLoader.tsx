import { useLayoutEffect } from 'react';

let activeLoaderCount = 0;

export const AppLoader = () => {
    // Layout effect runs before the browser paints. A normal effect allowed one
    // frame of the previous screen (especially the bottom nav) to remain visible.
    useLayoutEffect(() => {
        activeLoaderCount += 1;
        document.body.classList.add('app-loader-active');
        document.documentElement.classList.add('app-loader-active');
        return () => {
            activeLoaderCount = Math.max(0, activeLoaderCount - 1);
            if (activeLoaderCount === 0) {
                document.body.classList.remove('app-loader-active');
                document.documentElement.classList.remove('app-loader-active');
            }
        };
    }, []);

    return (
        <div
            aria-label="Cargando RedCarpet"
            aria-live="polite"
            className="redcarpet-app-loader"
            style={{
                position: 'fixed',
                inset: '-2px',
                width: 'calc(100vw + 4px)',
                height: 'calc(100dvh + 4px)',
                backgroundColor: '#070707',
                zIndex: 2147483647,
                opacity: 1,
            }}
        >
            <div className="redcarpet-loader-aura redcarpet-loader-aura-outer" />
            <div className="redcarpet-loader-aura redcarpet-loader-aura-middle" />
            <div className="redcarpet-loader-aura redcarpet-loader-aura-inner" />
            <div className="redcarpet-loader-logo-shell">
                <img src="/logo.png" alt="" className="redcarpet-loader-logo" />
            </div>
        </div>
    );
};
