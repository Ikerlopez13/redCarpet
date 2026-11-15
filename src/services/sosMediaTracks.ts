interface RecordingTrack { storage_path: string; media_type: string }
/** A muxed primary movie already contains sound: never play its backup twice. */
export function selectSOSMediaTracks<T extends RecordingTrack>(recordings: T[]) {
    const rear = recordings.find(r => r.media_type.startsWith('video') && r.storage_path.includes('_withaudio.'))
        || recordings.find(r => r.storage_path.includes('_rear.'))
        || recordings.find(r => r.media_type.startsWith('video') && !r.storage_path.includes('_front.'))
        || recordings.find(r => r.media_type.startsWith('video'));
    const front = recordings.find(r => r.storage_path.includes('_front.') && r !== rear);
    const audio = rear?.storage_path.includes('_withaudio.') ? undefined : recordings.find(r => r.media_type.startsWith('audio'));
    return { rear, front, audio };
}
