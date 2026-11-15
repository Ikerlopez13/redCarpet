import { selectSOSMediaTracks } from '../services/sosMediaTracks';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronLeft,
  Bell,
  ShieldAlert,
  Users,
  Info,
  CheckCircle2,
  Clock,
  ArrowRight,
  BookmarkCheck,
  Share2,
  Loader2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../services/supabaseClient';

// En iOS el WKWebView no sostiene varios vídeos reproduciéndose a la vez + el
// bucle de sincronización (seeks continuos) del compositor: satura los
// decodificadores de AVPlayer y cuelga la app. En iOS reproducimos cada pista
// por separado (reproductor simple), que es estable.
const IS_IOS = Capacitor.getPlatform() === 'ios';
import { TrustedContactsService } from '../services/trustedContactsService';
import { getSignedVideoUrl, preserveSOSRecording } from '../services/sosService';

interface SOSRecording {
  id: string;
  storage_path: string;
  chunk_index: number;
  media_type: string;
  thumbnail_url: string | null;
  created_at: string;
  preserved: boolean;
  signedUrl?: string; // pre-firmada en lote al cargar la página
}

interface NotificationItem {
  id: string;
  type: 'emergency' | 'family' | 'system' | 'warning';
  title: string;
  message: string;
  time: string;
  isRead: boolean;
  action?: string;
  alertId?: string;
  mediaUrl?: string;     // legacy public URL from sos_alerts
  isVideo?: boolean;
  recordings?: SOSRecording[];  // new chunked recordings
  createdAt: string;
}

// Sub-component: loads a signed URL on mount and renders the player
function SOSRecordingPlayer({ rec }: { rec: SOSRecording }) {
  const [url, setUrl] = useState<string | null>(null);
  const [preserved, setPreserved] = useState(rec.preserved);

  useEffect(() => {
    if (rec.signedUrl) {
      setUrl(rec.signedUrl);
    } else {
      getSignedVideoUrl(rec.storage_path, 3600).then(setUrl);
    }
  }, [rec.storage_path, rec.signedUrl]);

  const handlePreserve = async () => {
    await preserveSOSRecording(rec.id);
    setPreserved(true);
  };

  const isVideo = rec.media_type.startsWith('video');

  return (
    <div className="w-full rounded-2xl overflow-hidden border border-white/10 bg-black mb-2">
      {/* Chunk label */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-white/5 border-b border-white/5">
        <div className="flex items-center gap-1.5">
          <div className="size-1.5 rounded-full bg-red-500 animate-pulse" />
          <span className="text-[9px] font-black text-white/50 uppercase tracking-widest">
            {isVideo ? 'Vídeo SOS' : 'Audio SOS'} · Seg. {rec.chunk_index + 1}
          </span>
        </div>
        {!preserved && (
          <button
            onClick={handlePreserve}
            className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/20 text-amber-400 text-[9px] font-black uppercase tracking-widest active:scale-95 transition-all"
          >
            <BookmarkCheck size={10} />
            CONSERVAR
          </button>
        )}
        {preserved && (
          <span className="text-[9px] font-black text-amber-400 uppercase tracking-widest flex items-center gap-1">
            <BookmarkCheck size={10} /> Conservado
          </span>
        )}
      </div>

      {url ? (
        isVideo ? (
          <video
            src={url}
            controls
            playsInline
            preload="metadata"
            poster={rec.thumbnail_url || undefined}
            className="w-full max-h-64 object-cover bg-black"
            style={{ display: 'block' }}
          />
        ) : (
          <div className="flex items-center gap-3 px-4 py-3 bg-white/5">
            <div className="size-8 rounded-full bg-red-600/30 border border-red-500/40 flex items-center justify-center shrink-0">
              <span className="text-xs">🎙️</span>
            </div>
            <audio src={url} controls preload="metadata" className="w-full h-8" style={{ colorScheme: 'dark' }} />
          </div>
        )
      ) : (
        <div className="flex items-center justify-center h-16 text-white/20 text-[10px] font-bold uppercase tracking-widest">
          Cargando...
        </div>
      )}
    </div>
  );
}

async function buildWatermarkedSOSVideo(rearUrl: string, frontUrl?: string, audioUrl?: string): Promise<File> {
  // Create/resume during the share gesture, before asynchronous media loading.
  const audioContext = new AudioContext();
  await audioContext.resume();
  const loadMedia = <T extends HTMLMediaElement>(element: T, url: string) => new Promise<T>((resolve, reject) => {
    element.crossOrigin = 'anonymous';
    element.preload = 'auto';
    element.src = url;
    element.onloadedmetadata = () => resolve(element);
    element.onerror = () => reject(new Error('No se pudo cargar una pista del SOS'));
    element.load();
  });
  const rear = await loadMedia(document.createElement('video'), rearUrl);
  rear.muted = true; rear.playsInline = true;
  const front = frontUrl ? await loadMedia(document.createElement('video'), frontUrl) : null;
  if (front) { front.muted = true; front.playsInline = true; }
  const audio = audioUrl ? await loadMedia(document.createElement('audio'), audioUrl) : null;

  const canvas = document.createElement('canvas');
  canvas.width = 720; canvas.height = 1280;
  const context = canvas.getContext('2d');
  if (!context || !canvas.captureStream || typeof MediaRecorder === 'undefined') {
    throw new Error('Este dispositivo no puede componer el vídeo');
  }

  const logo = new Image();
  logo.src = '/logo.png';
  await logo.decode().catch(() => {});
  const stream = canvas.captureStream(24);
  {
    const sound = audio || rear;
    sound.muted = false;
    const source = audioContext.createMediaElementSource(sound);
    const destination = audioContext.createMediaStreamDestination();
    source.connect(destination);
    destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
  }
  const mimeType = ['video/mp4;codecs=h264,aac', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find(type => MediaRecorder.isTypeSupported(type)) || '';
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };

  const drawCover = (video: HTMLVideoElement, x: number, y: number, width: number, height: number) => {
    const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
    const sourceWidth = width / scale;
    const sourceHeight = height / scale;
    context.drawImage(video, (video.videoWidth - sourceWidth) / 2, (video.videoHeight - sourceHeight) / 2, sourceWidth, sourceHeight, x, y, width, height);
  };
  let frame = 0;
  const render = () => {
    drawCover(rear, 0, 0, canvas.width, canvas.height);
    if (front) {
      context.save();
      context.beginPath();
      context.roundRect(500, 800, 190, 270, 24);
      context.clip();
      drawCover(front, 500, 800, 190, 270);
      context.restore();
      context.strokeStyle = '#ff3131'; context.lineWidth = 8;
      context.beginPath(); context.roundRect(500, 800, 190, 270, 24); context.stroke();
    }
    context.fillStyle = 'rgba(5,5,5,.50)';
    context.beginPath(); context.roundRect(24, 24, 252, 48, 16); context.fill();
    if (logo.complete) context.drawImage(logo, 32, 32, 32, 32);
    context.fillStyle = 'rgba(255,255,255,.88)'; context.font = '700 14px system-ui';
    context.fillText('GRABADO CON REDCARPET', 74, 54);
    frame = requestAnimationFrame(render);
  };

  const finished = new Promise<void>(resolve => { recorder.onstop = () => resolve(); });
  recorder.start(1000);
  render();
  rear.currentTime = 0; if (front) front.currentTime = 0; if (audio) audio.currentTime = 0;
  await Promise.all([rear.play(), front?.play(), audio?.play()].filter(Boolean) as Promise<void>[]);
  const duration = Math.min(30, rear.duration || 15);
  await new Promise(resolve => window.setTimeout(resolve, duration * 1000));
  cancelAnimationFrame(frame);
  rear.pause(); front?.pause(); audio?.pause(); recorder.stop();
  await finished;
  await audioContext?.close();
  stream.getTracks().forEach(track => track.stop());
  const outputType = recorder.mimeType || 'video/webm';
  const extension = outputType.includes('mp4') ? 'mp4' : 'webm';
  return new File([new Blob(chunks, { type: outputType })], `SOS-RedCarpet.${extension}`, { type: outputType });
}

// Presents the original rear, selfie and microphone evidence as one synchronized
// SOS recording. The source files remain independent for resilience, but the
// trusted contact sees a single player matching the live capture layout.
function SOSCompositePlayer({ recordings }: { recordings: SOSRecording[] }) {
  const { rear, front, audio } = selectSOSMediaTracks(recordings);
  const rearRef = useRef<HTMLVideoElement>(null);
  const frontRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const syncFrameRef = useRef<number | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [preserved, setPreserved] = useState(recordings.every(r => r.preserved));
  const [isSharing, setIsSharing] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all(recordings.map(async rec => [
      rec.id,
      rec.signedUrl || await getSignedVideoUrl(rec.storage_path, 3600)
    ] as const)).then(entries => {
      if (active) setUrls(Object.fromEntries(entries.filter((entry): entry is [string, string] => !!entry[1])));
    });
    return () => { active = false; };
  }, [recordings]);

  const syncSecondaryTracks = (force = false) => {
    const master = rearRef.current;
    if (!master) return;
    for (const track of [frontRef.current, audioRef.current]) {
      if (!track || !Number.isFinite(master.currentTime)) continue;
      const drift = track.currentTime - master.currentTime;
      // Repeated seeks make AVPlayer/WebKit stall, especially for the selfie
      // track. Only seek after a user jump or a genuinely large desync; small
      // differences are corrected smoothly through playbackRate.
      if (force || Math.abs(drift) > 0.8) {
        track.currentTime = Math.min(master.currentTime, Number.isFinite(track.duration) ? track.duration : master.currentTime);
        track.playbackRate = master.playbackRate;
      } else if (Math.abs(drift) > 0.08) {
        track.playbackRate = Math.max(0.92, Math.min(1.08, master.playbackRate - drift * 0.12));
      } else {
        track.playbackRate = master.playbackRate;
      }
    }
  };

  const stopSmoothSync = () => {
    if (syncFrameRef.current !== null) cancelAnimationFrame(syncFrameRef.current);
    syncFrameRef.current = null;
  };

  const startSmoothSync = () => {
    stopSmoothSync();
    const tick = () => {
      const master = rearRef.current;
      if (!master || master.paused || master.ended) {
        syncFrameRef.current = null;
        return;
      }
      syncSecondaryTracks(false);
      syncFrameRef.current = requestAnimationFrame(tick);
    };
    syncFrameRef.current = requestAnimationFrame(tick);
  };

  const handlePlay = async () => {
    syncSecondaryTracks(true);
    await Promise.all([
      frontRef.current?.play().catch(() => {}),
      audioRef.current?.play().catch(() => { setPlaybackError(true); }),
    ]);
    startSmoothSync();
  };

  const recoverSecondaryPlayback = async () => {
    const master = rearRef.current;
    if (!master || master.paused || master.ended) return;
    syncSecondaryTracks(true);
    await Promise.all([
      frontRef.current?.play().catch(() => {}),
      audioRef.current?.play().catch(() => { setPlaybackError(true); }),
    ]);
    startSmoothSync();
  };

  const handlePause = () => {
    stopSmoothSync();
    frontRef.current?.pause();
    audioRef.current?.pause();
  };

  useEffect(() => () => stopSmoothSync(), []);

  const handlePreserve = async () => {
    await Promise.all(recordings.map(rec => preserveSOSRecording(rec.id)));
    setPreserved(true);
  };

  const handleShare = async () => {
    if (!rear || !urls[rear.id] || isSharing) return;
    setIsSharing(true);
    try {
      const file = await buildWatermarkedSOSVideo(
        urls[rear.id],
        front ? urls[front.id] : undefined,
        audio ? urls[audio.id] : undefined
      );
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Vídeo SOS RedCarpet', text: 'Grabado con RedCarpet' });
      } else {
        const downloadUrl = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = downloadUrl; link.download = file.name; link.click();
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 30_000);
      }
    } catch (error) {
      console.error('[SOS] No se pudo preparar el vídeo compartible:', error);
      if (navigator.share) await navigator.share({ title: 'Vídeo SOS RedCarpet', url: urls[rear.id] }).catch(() => {});
    } finally {
      setIsSharing(false);
    }
  };

  if (!rear) return <SOSRecordingPlayer rec={recordings[0]} />;
  const ready = !!urls[rear.id] && (!front || !!urls[front.id]) && (!audio || !!urls[audio.id]);

  return (
    <div className="mb-2 w-full overflow-hidden rounded-2xl border border-white/10 bg-black">
      <div className="flex items-center justify-between border-b border-white/5 bg-white/5 px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <div className="size-1.5 animate-pulse rounded-full bg-red-500" />
          <span className="text-[9px] font-black uppercase tracking-widest text-white/50">
            Vídeo SOS completo · Seg. {rear.chunk_index + 1}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={handleShare}
            disabled={!ready || isSharing}
            className="flex items-center gap-1 rounded-lg bg-red-500/15 px-2 py-0.5 text-[9px] font-black uppercase tracking-widest text-red-400 disabled:opacity-40"
          >
            {isSharing ? <Loader2 size={10} className="animate-spin" /> : <Share2 size={10} />}
            {isSharing ? 'Preparando' : 'Compartir'}
          </button>
          <button
            onClick={handlePreserve}
            disabled={preserved}
            className="flex items-center gap-1 rounded-lg bg-amber-500/20 px-2 py-0.5 text-[9px] font-black uppercase tracking-widest text-amber-400 disabled:opacity-70"
          >
            <BookmarkCheck size={10} /> {preserved ? 'Conservado' : 'Conservar'}
          </button>
        </div>
      </div>

      {ready ? (
        <div className="relative overflow-hidden bg-black">
          <video
            ref={rearRef}
            src={urls[rear.id]}
            controls
            playsInline
            preload="auto"
            poster={rear.thumbnail_url || undefined}
            onPlay={handlePlay}
            onPause={handlePause}
            onSeeked={() => syncSecondaryTracks(true)}
            onRateChange={() => syncSecondaryTracks(false)}
            onVolumeChange={() => {
              if (audioRef.current && rearRef.current) {
                audioRef.current.volume = rearRef.current.volume;
                audioRef.current.muted = rearRef.current.muted;
              }
            }}
            onEnded={handlePause}
            className="block max-h-[420px] w-full bg-black object-cover"
          />
          {front && (
            <video
              ref={frontRef}
              src={urls[front.id]}
              muted
              playsInline
              preload="auto"
              onCanPlay={() => void recoverSecondaryPlayback()}
              onWaiting={() => syncSecondaryTracks(false)}
              className="pointer-events-none absolute bottom-12 right-3 aspect-[0.72] w-[28%] rounded-2xl border-[3px] border-[#ff3131] bg-black object-cover shadow-2xl"
            />
          )}
          {playbackError && <button className="absolute left-3 top-12 z-10 rounded-lg bg-red-600 px-3 py-2 text-sm text-white" onClick={() => {
            setPlaybackError(false);
            void rearRef.current?.play().catch(() => setPlaybackError(true));
            void audioRef.current?.play().catch(() => setPlaybackError(true));
          }}>Reproducir con audio</button>}
          {audio && <audio ref={audioRef} src={urls[audio.id]} preload="auto" onCanPlay={() => void recoverSecondaryPlayback()} />}
          <div className="pointer-events-none absolute left-3 top-3 rounded-full bg-red-600/80 px-2.5 py-1 text-[8px] font-black uppercase tracking-[0.18em] text-white backdrop-blur-md">
            Vídeo SOS{front ? ' + selfie' : ''}
          </div>
          <div className="pointer-events-none absolute bottom-12 left-3 flex items-center gap-1 rounded-lg bg-black/45 px-1.5 py-1 text-[6px] font-bold uppercase tracking-[0.12em] text-white/80 backdrop-blur-md">
            <img src="/logo.png" alt="" className="size-3.5 object-contain" /> Grabado con RedCarpet
          </div>
        </div>
      ) : (
        <div className="flex h-32 items-center justify-center text-[10px] font-bold uppercase tracking-widest text-white/20">
          Preparando vídeo completo…
        </div>
      )}
    </div>
  );
}

function groupSOSRecordings(recordings: SOSRecording[]): SOSRecording[][] {
  const byChunk = new Map<number, SOSRecording[]>();
  recordings.forEach(recording => {
    const chunk = byChunk.get(recording.chunk_index) || [];
    chunk.push(recording);
    byChunk.set(recording.chunk_index, chunk);
  });
  return [...byChunk.entries()].sort(([a], [b]) => a - b).map(([, group]) => group);
}

export const Notifications: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const focusedAlertId = searchParams.get('alertId');
  const { t } = useTranslation();
  const { user } = useAuth();
  
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const fetchNotifs = async () => {
        if (!user) return;
        try {
            // Fetch accepted trusted contacts
            const contacts = await TrustedContactsService.getContacts(user.id);
            const acceptedContacts = contacts.filter(c => c.status === 'accepted' && c.associated_user_id);
            // Include both directions of the trust relationship. Older accounts
            // do not always have the reciprocal row created, although RLS grants
            // the recipient access in either direction.
            const { data: relationships } = await (supabase.from('trusted_contacts') as any)
                .select('user_id, associated_user_id, status')
                .eq('status', 'accepted')
                .or(`user_id.eq.${user.id},associated_user_id.eq.${user.id}`);
            const contactUserIds = Array.from(new Set([
                ...acceptedContacts.map(c => c.associated_user_id as string),
                ...(relationships || []).map((relationship: any) =>
                    relationship.user_id === user.id
                        ? relationship.associated_user_id
                        : relationship.user_id
                ),
            ].filter(Boolean))) as string[];
            const relevantUserIds = [user.id, ...contactUserIds];

            // Profiles, alerts y danger zones en paralelo (antes eran secuenciales)
            const [{ data: profiles }, { data: alertsData }, dangerRes] = await Promise.all([
                supabase.from('profiles').select('id, full_name, avatar_url').in('id', relevantUserIds),
                supabase.from('sos_alerts').select('*').in('user_id', relevantUserIds)
                    .order('created_at', { ascending: false }).limit(20),
                supabase.from('danger_zones').select('*').in('reporter_id', relevantUserIds)
                    .order('created_at', { ascending: false }).limit(20),
            ]);

            let visibleAlerts = alertsData || [];
            if (focusedAlertId && !visibleAlerts.some((alert: any) => alert.id === focusedAlertId)) {
                const { data: focusedAlert } = await supabase
                    .from('sos_alerts')
                    .select('*')
                    .eq('id', focusedAlertId)
                    .maybeSingle();
                if (focusedAlert) visibleAlerts = [focusedAlert, ...visibleAlerts];
            }

            // Fetch chunked recordings for each alert (new private bucket)
            const alertIds = visibleAlerts.map((a: any) => a.id);
            const { data: recordingsData } = alertIds.length > 0
                ? await (supabase.from('sos_recordings') as any)
                    .select('id, sos_alert_id, storage_path, chunk_index, media_type, thumbnail_url, created_at, preserved')
                    .in('sos_alert_id', alertIds)
                    .order('chunk_index', { ascending: true })
                : { data: [] };

            // Firmar TODAS las URLs en una sola petición (antes: una por segmento)
            const allPaths = (recordingsData || []).map((r: any) => r.storage_path);
            const signedByPath: Record<string, string> = {};
            if (allPaths.length > 0) {
                const { data: signedList } = await supabase.storage
                    .from('sos-videos')
                    .createSignedUrls(allPaths, 3600);
                for (const s of (signedList || [])) {
                    if (s.signedUrl && s.path) signedByPath[s.path] = s.signedUrl;
                }
            }

            const recordingsByAlert: Record<string, SOSRecording[]> = {};
            for (const r of (recordingsData || [])) {
                if (!recordingsByAlert[r.sos_alert_id]) recordingsByAlert[r.sos_alert_id] = [];
                recordingsByAlert[r.sos_alert_id].push({ ...r, signedUrl: signedByPath[r.storage_path] } as SOSRecording);
            }

            const dangerData = dangerRes.data;

            const formatTime = (dateStr: string) => {
                const date = new Date(dateStr);
                const now = new Date();
                const diffMins = Math.floor((now.getTime() - date.getTime()) / 60000);
                if (diffMins <= 0) return t('notifications.just_now');
                if (diffMins < 60) return t('notifications.mins_ago', { count: diffMins });
                if (diffMins < 1440) return t('notifications.hours_ago', { count: Math.floor(diffMins / 60) });
                return t('notifications.days_ago', { count: Math.floor(diffMins / 1440) });
            };

            const mappedSOS: NotificationItem[] = visibleAlerts.map((a: any) => {
                const isOwn = a.user_id === user.id;
                const profile = profiles?.find((p: any) => p.id === a.user_id);
                const name = isOwn ? t('notifications.me', 'Yo') : (profile?.full_name?.split(' ')[0] || t('notifications.unknown_contact'));

                // Legacy media URL (public bucket, older recordings)
                const mediaUrl = a.media_video_url || a.media_audio_url || null;
                const isVideo = !!(a.media_video_url);

                return {
                    id: a.id,
                    alertId: a.id,
                    type: a.status === 'active' ? 'emergency' : 'family',
                    title: isOwn
                        ? t('notifications.own_sos_title', 'SOS enviado correctamente')
                        : (a.status === 'active'
                            ? t('notifications.journey_alert_title', { name })
                            : t('notifications.journey_finished_title', { name })),
                    message: isOwn
                        ? t('notifications.own_alert_message', 'Se ha alertado correctamente y se ha avisado a tus contactos.')
                        : (a.message || t('notifications.update_processed')),
                    time: formatTime(a.created_at),
                    isRead: a.status !== 'active',
                    action: (recordingsByAlert[a.id] || []).length > 0
                        ? 'Ver vídeo SOS'
                        : (a.status === 'active' ? t('notifications.open_map') : undefined),
                    mediaUrl: mediaUrl || undefined,
                    isVideo,
                    recordings: recordingsByAlert[a.id] || [],
                    createdAt: a.created_at,
                };
            });

            const mappedDangers: NotificationItem[] = (dangerData || []).map(d => {
                const isOwn = d.reporter_id === user.id;
                const profile = profiles?.find(p => p.id === d.reporter_id);
                const name = isOwn ? t('notifications.me', 'Yo') : (profile?.full_name?.split(' ')[0] || t('notifications.unknown_contact'));
                
                return {
                    id: d.id,
                    type: 'warning',
                    title: isOwn 
                        ? t('notifications.own_danger_title', 'Aviso de peligro enviado') 
                        : t('notifications.danger_alert_title', 'Peligro reportado por {{name}}', { name }),
                    message: isOwn 
                        ? t('notifications.own_alert_message', 'Se ha alertado correctamente y se ha avisado a tus contactos.') 
                        : (d.description || t('map.active_zone_detected')),
                    time: formatTime(d.created_at),
                    isRead: false,
                    action: t('notifications.open_map'),
                    createdAt: d.created_at
                };
            });

            let combined = [...mappedSOS, ...mappedDangers];
            combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

            // Add a welcome notification if it's too empty
            if (combined.length === 0) {
              combined.push({
                id: 'welcome',
                type: 'system',
                title: t('notifications.welcome_title'),
                message: t('notifications.welcome_message'),
                time: t('notifications.just_now'),
                isRead: false,
                createdAt: new Date().toISOString()
              });
            }
            setNotifications(combined);
        } catch (e) {
            console.error('Failed to load notifs', e);
        } finally {
            setIsLoading(false);
        }
    };
    fetchNotifs();
  }, [user, refreshKey]);

  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`notifications-sos-media-${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sos_recordings' }, () => {
        setRefreshKey(key => key + 1);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sos_alerts' }, () => {
        setRefreshKey(key => key + 1);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [user?.id]);

  useEffect(() => {
    if (!focusedAlertId) return;
    const focusedHasMedia = notifications.some(notification =>
      notification.alertId === focusedAlertId && !!notification.recordings?.length
    );
    if (focusedHasMedia) return;
    // Realtime delivery depends on the table being present in the project's
    // publication. Polling is a deliberate safety net for emergency media.
    const timer = window.setInterval(() => setRefreshKey(key => key + 1), 5_000);
    return () => window.clearInterval(timer);
  }, [focusedAlertId, notifications]);

  useEffect(() => {
    if (isLoading || !focusedAlertId) return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(`sos-alert-${focusedAlertId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusedAlertId, isLoading, notifications]);

  const handleAction = (notif: NotificationItem) => {
    if (notif.action === 'Ver vídeo SOS' && notif.alertId) {
        navigate(`/notifications?alertId=${encodeURIComponent(notif.alertId)}&media=1`, { replace: true });
        document.getElementById(`sos-alert-${notif.alertId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (notif.action === t('notifications.open_map')) {
        navigate('/');
    } else if (notif.action === t('notifications.view_history')) {
        navigate('/history');
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-[#0d0d0d] text-white overflow-hidden font-display animate-fade-in">
      {/* Header */}
      <div className="flex items-center gap-4 px-6 pt-12 pb-6 bg-zinc-900/50 backdrop-blur-xl border-b border-white/5 shrink-0 z-10">
        <button 
          onClick={() => navigate(-1)} 
          className="p-2 -ml-2 text-white/40 hover:text-white transition-colors active:scale-90"
        >
          <ChevronLeft size={24} />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-black uppercase italic tracking-tighter">{t('notifications.title')}</h1>
        </div>
        <div className="p-2 bg-primary/10 rounded-xl text-primary">
          <Bell size={20} />
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 no-scrollbar pb-32">
        {isLoading ? (
          <div className="flex items-center justify-center py-20">
            <div className="size-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : notifications.length > 0 ? (
          notifications.map((notif, index) => (
            <div
              key={notif.id}
              id={notif.alertId ? `sos-alert-${notif.alertId}` : undefined}
              className={clsx(
                "relative group p-4 rounded-2xl border transition-all active:scale-[0.98] animate-slide-up",
                focusedAlertId === notif.alertId && 'ring-2 ring-primary shadow-[0_0_28px_rgba(255,49,49,.28)]',
                notif.type === 'emergency' && !notif.isRead ? 'bg-red-600/5 border-red-500/20' :
                notif.type === 'warning' && !notif.isRead ? 'bg-amber-500/5 border-amber-500/20' :
                notif.isRead ? 'bg-white/5 border-white/5' : 'bg-primary/5 border-primary/20'
              )}
              style={{ animationDelay: `${index * 100}ms` }}
            >
              <div className="flex gap-4">
                {/* Icon Indicator */}
                <div className={clsx(
                  "size-12 rounded-2xl flex items-center justify-center shrink-0",
                  notif.type === 'emergency' ? 'bg-red-600/20 text-red-500' :
                  notif.type === 'warning' ? 'bg-amber-500/20 text-amber-500' :
                  notif.type === 'family' ? 'bg-green-500/20 text-green-500' :
                  'bg-blue-500/20 text-blue-500'
                )}>
                  {notif.type === 'emergency' ? <ShieldAlert size={24} /> :
                   notif.type === 'warning' ? <ShieldAlert size={24} className="text-amber-500" /> :
                   notif.type === 'family' ? <Users size={24} /> :
                   <Info size={24} />}
                </div>

                {/* Text Content */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between mb-1">
                    <h3 className="font-bold text-sm text-white/90 truncate uppercase tracking-tight">
                      {notif.title}
                    </h3>
                    <div className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-white/30 whitespace-nowrap">
                      <Clock size={10} />
                      {notif.time}
                    </div>
                  </div>
                  <p className="text-xs text-white/50 leading-relaxed mb-3">
                    {notif.message}
                  </p>

                  {focusedAlertId === notif.alertId && (!notif.recordings || notif.recordings.length === 0) && !notif.mediaUrl && (
                    <div className="mb-3 flex items-center gap-2 rounded-xl border border-primary/20 bg-primary/10 px-3 py-2 text-xs font-bold text-white/70">
                      <Loader2 size={14} className="animate-spin text-primary" />
                      Preparando el vídeo SOS… aparecerá aquí automáticamente.
                    </div>
                  )}

                  {/* Chunked recordings (new private bucket with signed URLs) */}
                  {notif.recordings && notif.recordings.length > 0 && (
                    <div className="mt-3 space-y-0">
                      {groupSOSRecordings(notif.recordings).map(group =>
                        group.length > 1 && group.some(rec => rec.media_type.startsWith('video')) && !IS_IOS ? (
                          <SOSCompositePlayer key={`chunk-${group[0].chunk_index}`} recordings={group} />
                        ) : (
                          // iOS (o grupo simple): cada pista en su propio reproductor,
                          // sin reproducción simultánea → no cuelga.
                          group.map(rec => <SOSRecordingPlayer key={rec.id} rec={rec} />)
                        )
                      )}
                    </div>
                  )}

                  {/* Legacy media (old public-bucket recordings, backwards compat) */}
                  {notif.mediaUrl && (!notif.recordings || notif.recordings.length === 0) && (
                    <div className="w-full mt-3 mb-2 rounded-2xl overflow-hidden border border-white/10 bg-black">
                      {notif.isVideo ? (
                        <div className="relative">
                          <div className="absolute top-2 left-2 z-10 flex items-center gap-1.5 px-2 py-1 bg-red-600/80 backdrop-blur-sm rounded-lg">
                            <div className="size-1.5 rounded-full bg-white animate-pulse" />
                            <span className="text-[9px] font-black text-white uppercase tracking-widest">Video SOS</span>
                          </div>
                          <video src={notif.mediaUrl} controls playsInline preload="metadata" className="w-full max-h-64 object-cover bg-black" style={{ display: 'block' }} />
                        </div>
                      ) : (
                        <div className="flex items-center gap-3 px-4 py-3 bg-white/5">
                          <div className="size-8 rounded-full bg-red-600/30 border border-red-500/40 flex items-center justify-center shrink-0">
                            <span className="text-xs">🎙️</span>
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-[9px] font-black text-white/40 uppercase tracking-widest mb-1">Audio SOS</p>
                            <audio src={notif.mediaUrl} controls preload="metadata" className="w-full h-8" style={{ colorScheme: 'dark' }} />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Action Button */}
                  {notif.action && (
                    <button
                      onClick={() => handleAction(notif)}
                      className={clsx(
                        "flex items-center gap-2 text-[10px] font-black uppercase tracking-widest hover:text-white transition-colors",
                        notif.type === 'warning' ? "text-amber-500" : "text-primary"
                      )}
                    >
                      {notif.action}
                      <ArrowRight size={12} />
                    </button>
                  )}
                </div>

                {/* Unread dot */}
                {!notif.isRead && (
                  <div className={clsx(
                    "absolute top-4 right-4 size-2 rounded-full",
                    notif.type === 'warning' 
                      ? "bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,1)]" 
                      : "bg-primary shadow-[0_0_10px_rgba(255,49,49,1)]"
                  )} />
                )}
              </div>
            </div>
          ))
        ) : (
          <div className="flex flex-col items-center justify-center py-20 text-center space-y-4 opacity-30 animate-fade-in">
            <CheckCircle2 size={64} className="text-primary" />
            <div className="space-y-1">
              <p className="text-sm font-black uppercase tracking-widest">{t('notifications.all_clear')}</p>
              <p className="text-[10px] font-bold uppercase tracking-wider">{t('notifications.no_notifications')}</p>
            </div>
          </div>
        )}
      </div>

      {/* Footer / Privacy Info */}
      <div className="p-6 text-center border-t border-white/5 bg-zinc-900/30">
        <p className="text-[9px] text-white/20 font-bold uppercase tracking-[0.2em] leading-relaxed">
          {t('notifications.privacy_footer')}
        </p>
      </div>
    </div>
  );
};
