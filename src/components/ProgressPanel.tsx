import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getProgress, type UserProgress } from '../services/progressService';
import { useAuth } from '../contexts/AuthContext';
export function ProgressPanel({ progress }: { progress?: UserProgress }) {
    const { t } = useTranslation();
    const { user } = useAuth();
    const [loaded, setLoaded] = useState<UserProgress | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let alive = true;
        setLoaded(null); setFailed(false);
        if (progress || !user?.id) return;
        const load = () => getProgress().then(value => { if (alive) { setLoaded(value); setFailed(false); } }).catch(() => { if (alive) setFailed(true); });
        void load();
        window.addEventListener('redcarpet:progress', load);
        return () => { alive = false; window.removeEventListener('redcarpet:progress', load); };
    }, [user?.id, progress]);
    const data = progress || loaded;
    if (!user) return null;
    if (!data) return <p className="p-4 text-sm text-white/60" role="status">{t(failed ? 'progress.unavailable' : 'progress.loading')}</p>;
    const next = data.badges.find(badge => !badge.unlocked);
    return <section className="rounded-3xl border border-red-300/25 bg-gradient-to-br from-red-500/20 to-white/5 p-5 text-white">
        <h2 className="text-lg font-bold">{t('progress.title')}</h2>
        <div className="my-4 grid grid-cols-2 gap-4"><p><strong className="block text-3xl">{data.points.toLocaleString()}</strong>{t('progress.points')}</p><p><strong className="block text-3xl">{data.routes}</strong>{t('progress.routes')}</p></div>
        <p className="mb-4 text-sm text-white/60">{t('progress.activity', { reports: data.reports, contributions: data.contributions })}</p>
        <div className="grid grid-cols-4 gap-2">{data.badges.map(badge => <div key={badge.id} className={`rounded-xl bg-black/20 p-2 text-center ${badge.unlocked ? '' : 'opacity-40'}`} title={t('progress.threshold', { count: badge.routesRequired })}>
            <span className="text-2xl" aria-hidden>{badge.icon}</span><span className="mt-1 block text-[10px]">{t(`progress.badges.${badge.id}`)}</span><span className="text-[10px]">{badge.routesRequired}</span>
        </div>)}</div>
        {next && <div className="mt-4"><p className="mb-2 text-xs">{t('progress.next', { current: data.routes, target: next.routesRequired, badge: t(`progress.badges.${next.id}`) })}</p><progress className="h-2 w-full accent-red-400" value={data.routes} max={next.routesRequired} aria-label={t('progress.title')} /></div>}
    </section>;
}
