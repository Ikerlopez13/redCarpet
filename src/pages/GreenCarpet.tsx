import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, Leaf } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getCommunityReal, getUserStats } from '../services/greenService';
import { ProgressPanel } from '../components/ProgressPanel';

export function GreenCarpet() {
    const navigate = useNavigate();
    const { t, i18n } = useTranslation();
    const { user } = useAuth();
    const [tab, setTab] = useState<'personal' | 'community'>('personal');
    const [stats, setStats] = useState({ co2: 0, km: 0, routes: 0 });
    const [community, setCommunity] = useState(0);
    useEffect(() => {
        let alive = true;
        const load = async () => {
            const [personal, total] = await Promise.all([user ? getUserStats(user.id) : Promise.resolve({ co2: 0, km: 0, routes: 0 }), getCommunityReal()]);
            if (alive) { setStats(personal); setCommunity(total); }
        };
        void load();
        const visible = () => { if (document.visibilityState === 'visible') void load(); };
        const timer = setInterval(visible, 30_000);
        window.addEventListener('redcarpet:progress', visible);
        document.addEventListener('visibilitychange', visible);
        return () => { alive = false; clearInterval(timer); window.removeEventListener('redcarpet:progress', visible); document.removeEventListener('visibilitychange', visible); };
    }, [user?.id]);
    const format = (value: number) => value.toLocaleString(i18n.language, { maximumFractionDigits: 1 });
    return <div className="h-full overflow-y-auto bg-[#071411] pb-28 text-white">
        <header className="flex items-center gap-4 px-6 pb-6 pt-[max(2rem,env(safe-area-inset-top))]"><button onClick={() => navigate(-1)} aria-label={t('common.back')} className="rounded-full bg-white/5 p-3"><ChevronLeft /></button><h1 className="text-2xl font-bold">GreenCarpet</h1><Leaf className="ml-auto text-emerald-300" /></header>
        <div className="mx-auto max-w-xl space-y-6 px-6">
            <div className="flex gap-2 rounded-2xl bg-white/5 p-2">{(['personal', 'community'] as const).map(value => <button key={value} aria-pressed={tab === value} onClick={() => setTab(value)} className={`flex-1 rounded-xl p-3 text-sm font-bold ${tab === value ? 'bg-emerald-300 text-emerald-950' : 'text-white/60'}`}>{t(`greencarpet.${value}`)}</button>)}</div>
            {tab === 'personal' && <ProgressPanel />}
            <section className="rounded-3xl border border-emerald-300/20 bg-gradient-to-br from-emerald-500/10 to-transparent p-7">
                <Leaf className="mb-6 text-emerald-300" size={32} /><p className="text-sm text-white/60">{t('progress.environment')}</p>
                <p className="my-4 text-5xl font-bold">{format(tab === 'personal' ? stats.co2 : community)} <span className="text-xl text-white/50">kg CO₂</span></p>
                {tab === 'personal' && <p className="mb-5 text-emerald-200">{format(stats.km)} km</p>}
                <p className="text-xs leading-relaxed text-white/50">{t('progress.estimate')}</p>
            </section>
        </div>
    </div>;
}
