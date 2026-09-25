import React from 'react';
import { Marker } from 'react-map-gl/mapbox';
import { Landmark } from 'lucide-react';
import { LLEIDA_TOURIST_SPOTS, type TouristSpot } from '../../data/lleidaTouristSpots';

interface TouristMarkersProps {
    onSpotClick?: (spot: TouristSpot) => void;
    zoom?: number;
}

// Solo mostramos los puntos turísticos al AMPLIAR sobre la ciudad de Lleida.
// Por debajo de este zoom (vista de región/país) desaparecen para no saturar.
const MIN_ZOOM = 12.5;

export const TouristMarkers: React.FC<TouristMarkersProps> = ({ onSpotClick, zoom = 16 }) => {
    if (zoom < MIN_ZOOM) return null;

    // Escala de los pines según el zoom (más pequeños de lejos, tamaño normal de cerca).
    const scale = Math.max(0.55, Math.min(1, (zoom - 12) / 4)); // z12.5→~0.55, z16+→1
    const showLabel = zoom >= 14;

    return (
        <>
            {LLEIDA_TOURIST_SPOTS.map(spot => (
                <Marker
                    key={spot.id}
                    latitude={spot.lat}
                    longitude={spot.lng}
                    anchor="bottom"
                >
                    <div
                        className="flex flex-col items-center gap-1 cursor-pointer group"
                        style={{ transform: `scale(${scale})`, transformOrigin: 'bottom center' }}
                        onClick={() => onSpotClick?.(spot)}
                    >
                        {/* Pin violeta (turismo) — distinto del dorado de negocios */}
                        <div className="relative size-10 rounded-full bg-violet-500 border-2 border-violet-200 flex items-center justify-center shadow-lg shadow-violet-500/40 group-hover:scale-110 transition-transform">
                            <Landmark size={18} className="text-white" />
                            <div className="absolute inset-0 rounded-full border-2 border-violet-300 animate-ping opacity-30 pointer-events-none" />
                        </div>
                        {/* Etiqueta (solo de cerca para no saturar el mapa) */}
                        {showLabel && (
                            <div className="bg-violet-500/90 backdrop-blur-md px-2 py-0.5 rounded-full shadow-md whitespace-nowrap">
                                <span className="text-white text-[8px] font-black uppercase tracking-wider">{spot.name}</span>
                            </div>
                        )}
                    </div>
                </Marker>
            ))}
        </>
    );
};
