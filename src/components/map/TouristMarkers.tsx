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
    const scale = Math.max(0.6, Math.min(1, (zoom - 12) / 4)); // z12.5→~0.6, z16+→1
    // La etiqueta solo muy de cerca, para que quede como un detalle y no sature.
    const showLabel = zoom >= 15;

    return (
        <>
            {LLEIDA_TOURIST_SPOTS.map(spot => (
                <Marker
                    key={spot.id}
                    latitude={spot.lat}
                    longitude={spot.lng}
                    anchor="center"
                >
                    <div
                        className="flex flex-col items-center gap-1 cursor-pointer group"
                        style={{ transform: `scale(${scale})`, transformOrigin: 'center' }}
                        onClick={() => onSpotClick?.(spot)}
                    >
                        {/* Marcador discreto: círculo negro translúcido con icono gris.
                            Un detalle, no algo destacado — no satura el mapa. */}
                        <div className="size-6 rounded-full bg-black/70 border border-white/25 backdrop-blur-sm flex items-center justify-center shadow-sm group-hover:bg-black/90 group-hover:border-white/50 transition-colors">
                            <Landmark size={12} className="text-white/70 group-hover:text-white transition-colors" />
                        </div>
                        {/* Etiqueta muy sutil, solo a zoom alto */}
                        {showLabel && (
                            <div className="bg-black/70 backdrop-blur-sm px-1.5 py-0.5 rounded-full whitespace-nowrap">
                                <span className="text-white/70 text-[7px] font-semibold uppercase tracking-wide">{spot.name}</span>
                            </div>
                        )}
                    </div>
                </Marker>
            ))}
        </>
    );
};
