import { registerPlugin } from '@capacitor/core';

interface DualCameraSOSPlugin {
    isSupported(): Promise<{ supported: boolean }>;
    start(options?: { selfieVisible?: boolean }): Promise<{ supported: boolean }>;
    refreshPreview(): Promise<{ frontVisible: boolean }>;
    setSelfieVisible(options: { visible: boolean }): Promise<void>;
    startRecording(): Promise<void>;
    stopRecording(): Promise<{ rearPath: string | null; frontPath: string | null }>;
    mergeAudio(options: { videoPath: string; audioPath: string; audioOffsetSeconds: number }): Promise<{ path: string }>;
    stop(): Promise<void>;
}

export const DualCameraSOS = registerPlugin<DualCameraSOSPlugin>('DualCameraSOS');
