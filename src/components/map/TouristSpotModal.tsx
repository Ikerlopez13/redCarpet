import React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Landmark, Navigation, X } from 'lucide-react';
import type { TouristSpot } from '../../data/lleidaTouristSpots';

interface Props {
    spot: TouristSpot | null;
    onClose: () => void;
}

const CATEGORY_LABEL: Record<TouristSpot['category'], string> = {
    monumento: 'Monumento',
    museo: 'Museo',
    parque: 'Parque',
    religioso: 'Patrimonio religioso',
    cultura: 'Cultura',
};

export const TouristSpotModal: React.FC<Props> = ({ spot, onClose }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    if (!spot) return null;

    // Ruta DENTRO de RedCarpet (no sale de la app): navega a la pantalla de ruta
    // con el punto turístico como destino.
    const directions = () => {
        onClose();
        navigate('/route', { state: { destination: { lat: spot.lat, lng: spot.lng }, destinationName: spot.name } });
    };

    return (
        <div className="fixed inset-0 z-[120] flex items-end justify-center sm:items-center p-0 sm:p-4 animate-fade-in">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

            <div className="relative w-full max-w-sm bg-[#121216] rounded-t-[2.5rem] sm:rounded-[2.5rem] p-6 pb-10 sm:pb-6 shadow-2xl animate-slide-up sm:animate-scale-in border border-white/10">
                <div className="w-12 h-1.5 bg-white/20 rounded-full mx-auto mb-6 sm:hidden" />

                <button
                    onClick={onClose}
                    aria-label={t('bizcard.close', 'Cerrar')}
                    className="absolute top-5 right-5 w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/60 hover:text-white transition-colors"
                >
                    <X size={16} />
                </button>

                {/* Cabecera */}
                <div className="flex items-center gap-4 mb-5">
                    <div className="size-14 rounded-2xl bg-violet-500 flex items-center justify-center shrink-0 shadow-lg shadow-violet-500/30">
                        <Landmark size={26} className="text-white" />
                    </div>
                    <div className="min-w-0">
                        <span className="text-[9px] font-black uppercase tracking-widest text-violet-400">Lugar turístico · Lleida</span>
                        <h3 className="text-xl font-black italic uppercase tracking-tighter text-white truncate">{spot.name}</h3>
                        <p className="text-[11px] text-white/40 font-bold uppercase tracking-wider">{CATEGORY_LABEL[spot.category]}</p>
                    </div>
                </div>

                {/* Descripción */}
                <p className="text-sm text-white/70 leading-relaxed whitespace-pre-line bg-white/5 rounded-2xl p-4 border border-white/10 mb-5">
                    {spot.description}
                </p>

                {/* Acción: cómo llegar */}
                <button
                    onClick={directions}
                    className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-violet-500 text-white font-bold hover:bg-violet-600 active:scale-95 transition-all shadow-lg shadow-violet-500/30"
                >
                    <Navigation size={18} />
                    <span className="text-sm uppercase tracking-wider">{t('bizcard.directions', 'Cómo llegar')}</span>
                </button>
            </div>
        </div>
    );
};
