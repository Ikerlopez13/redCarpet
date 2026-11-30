// Estilo base del mapa: Mapbox Standard (edificios 3D, luz día/noche, carreteras HD).
//
// Un único punto de configuración para todas las pantallas con mapa. Si Mapbox
// cambiara la facturación de Standard, basta con poner STANDARD_STYLE = false
// (vuelve a los estilos clásicos de antes) sin tocar cada pantalla.
import type { Map as MapboxMap } from 'mapbox-gl';

export const STANDARD_STYLE = true;

export const BASE_STYLE_URL = STANDARD_STYLE
    ? 'mapbox://styles/mapbox/standard'
    : 'mapbox://styles/mapbox/dark-v11';

// Importación de Standard dentro del estilo (id por defecto en GL JS).
const BASEMAP = 'basemap';

export interface StandardLook {
    /** Modo noche (true) o día (false). */
    night?: boolean;
    /** Edificios 3D visibles. */
    buildings3d?: boolean;
}

/**
 * Aplica la apariencia Standard en tiempo de ejecución. Seguro de llamar varias
 * veces y antes de que el estilo esté listo (se ignora si no aplica).
 * Desactiva etiquetas de POI de Mapbox porque la app dibuja sus propios marcadores.
 */
export function applyStandardLook(map: MapboxMap | null | undefined, look: StandardLook = {}) {
    if (!map || !STANDARD_STYLE) return;
    const { night = true, buildings3d = true } = look;
    try {
        map.setConfigProperty(BASEMAP, 'lightPreset', night ? 'night' : 'day');
        map.setConfigProperty(BASEMAP, 'show3dObjects', buildings3d);
        map.setConfigProperty(BASEMAP, 'show3dBuildings', buildings3d);
        map.setConfigProperty(BASEMAP, 'show3dLandmarks', buildings3d);
        map.setConfigProperty(BASEMAP, 'showPointOfInterestLabels', false);
        map.setConfigProperty(BASEMAP, 'showTransitLabels', false);
        map.setConfigProperty(BASEMAP, 'showHdRoads', true);
    } catch (e) {
        // Estilo aún no cargado o versión antigua de GL JS: no es crítico.
        console.warn('[mapStyle] no se pudo aplicar Standard:', e);
    }
}
