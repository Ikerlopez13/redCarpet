import { expect, it } from 'vitest';
import { selectSOSMediaTracks } from '../services/sosMediaTracks';
const track = (storage_path: string, media_type = 'video/mp4') => ({ storage_path, media_type });
it('plays muxed audio only once and retains the selfie overlay', () => {
    const video = track('chunk_0_rear_withaudio.mp4');
    const front = track('chunk_0_front.mp4');
    const backup = track('chunk_0.m4a', 'audio/mp4');
    expect(selectSOSMediaTracks([front, backup, video])).toEqual({ rear: video, front, audio: undefined });
});
it('keeps legacy separate microphone recordings synchronized with their video', () => {
    const rear = track('chunk_0_rear.mp4');
    const audio = track('chunk_0.m4a', 'audio/mp4');
    expect(selectSOSMediaTracks([audio, rear])).toEqual({ rear, front: undefined, audio });
});
it('does not use the selfie twice if only the selfie survived', () => {
    const front = track('chunk_0_front.mp4');
    expect(selectSOSMediaTracks([front])).toEqual({ rear: front, front: undefined, audio: undefined });
});
