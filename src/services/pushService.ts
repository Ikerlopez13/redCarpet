import { FirebaseMessaging } from '@capacitor-firebase/messaging';
import { Capacitor } from '@capacitor/core';
import { supabase } from './supabaseClient';

let pushListenersUserId: string | null = null;

/**
 * Initialize push notifications
 */
export async function initPushNotifications(userId: string): Promise<{ success: boolean; error?: string }> {
    try {
        // Register the tap listener before permission/token/network work. On a
        // cold launch iOS can deliver the pending action immediately; previously
        // it arrived while getToken/savePushToken was still running and was lost.
        if (pushListenersUserId !== userId) {
            pushListenersUserId = userId;
            FirebaseMessaging.addListener('notificationReceived', (event) => {
                console.log('📩 Push received:', event.notification);
                handleForegroundNotification(event.notification);
            });
            FirebaseMessaging.addListener('notificationActionPerformed', (event) => {
                console.log('👆 Push action:', event.actionId);
                handleNotificationAction(event);
            });
        }

        // First check permission status
        const status = await getPushPermissionStatus();
        if (status !== 'granted') {
            // Only request if status is 'prompt' (not decided yet)
            if (status === 'prompt') {
                const { receive } = await FirebaseMessaging.requestPermissions();
                if (receive !== 'granted') {
                    return { success: false, error: 'Permission not granted' };
                }
            } else {
                return { success: false, error: 'Permission denied' };
            }
        }

        // Get the FCM token and save it
        const { token } = await FirebaseMessaging.getToken();
        if (token) {
            console.log('📱 FCM Push token:', token);
            await savePushToken(userId, token);
        }

        // Listen for token updates
        FirebaseMessaging.addListener('tokenReceived', async (event) => {
            console.log('📱 New FCM Push token:', event.token);
            await savePushToken(userId, event.token);
        });

        return { success: true };
    } catch (error) {
        console.error('Push init error:', error);
        return { success: false, error: String(error) };
    }
}

/**
 * Save push token to database
 */
async function savePushToken(userId: string, token: string): Promise<void> {
    try {
        console.log('💾 Saving push token to Supabase:', token);

        const { error } = await (supabase.from('push_tokens') as any).upsert({
            user_id: userId,
            token,
            platform: getPlatform(),
            updated_at: new Date().toISOString(),
        }, { onConflict: 'token,user_id' }); // Ensure we don't duplicate based on PK

        if (error) {
            console.error('Error saving push token to DB:', error);
            // Fallback: still log it
        }
    } catch (error) {
        console.error('Exception saving push token:', error);
    }
}

/**
 * Handle notification received in foreground
 */
function handleForegroundNotification(notification: any): void {
    const { title, body, data } = notification;

    // Show in-app notification
    if (data?.type === 'sos') {
        // High priority - Community alert
        showInAppAlert({
            type: 'sos',
            title: title || '🚨 Alerta Comunitaria',
            body: body || 'Un miembro de tu familia necesita ayuda',
            data,
        });
    } else {
        // Normal notification
        showInAppAlert({
            type: 'info',
            title,
            body,
            data,
        });
    }
}

/**
 * Handle notification action (tap)
 */
function handleNotificationAction(event: any): void {
    const { notification } = event;
    const data = notification?.data || {};

    if (data?.type === 'sos') {
        const params = new URLSearchParams();
        if (data.alertId) params.set('alertId', data.alertId);
        if (data.mediaReady === true || data.mediaReady === 'true') params.set('media', '1');
        window.location.assign(`/notifications${params.size ? `?${params.toString()}` : ''}`);
    } else if (data?.type === 'friend_request') {
        window.location.href = '/contacts';
    } else if (data?.type === 'danger_zone' || data?.type === 'zone_proximity') {
        window.location.href = '/';
    } else if (data?.type === 'safe_zone') {
        window.location.href = '/notifications';
    } else if (data?.type === 'location' && data?.userId) {
        window.location.href = `/?focusUser=${data.userId}`;
    }
}

/**
 * Send a push notification when a friend request is created
 */
export async function sendFriendRequestNotification(
    toUserId: string,
    fromUserId: string,
    fromName: string
): Promise<void> {
    try {
        await supabase.functions.invoke('send-sos-notifications', {
            body: {
                notificationType: 'friend_request',
                targetUserId: toUserId,
                userId: fromUserId,
                senderName: fromName
            }
        });
    } catch (err) {
        console.warn('[Push] Failed to send friend request notification:', err);
    }
}

/**
 * Show in-app notification (custom UI)
 */
function showInAppAlert(alert: { type: string; title: string; body: string; data?: any }): void {
    // This would trigger a toast/notification component
    const event = new CustomEvent('in-app-notification', { detail: alert });
    window.dispatchEvent(event);
}

/**
 * Get current platform
 */
function getPlatform(): 'ios' | 'android' | 'web' {
    const platform = Capacitor.getPlatform();
    if (platform === 'ios') return 'ios';
    if (platform === 'android') return 'android';
    return 'web';
}

/**
 * Check if push notifications are supported
 */
export function isPushSupported(): boolean {
    return 'PushNotifications' in window || 'Notification' in window;
}

/**
 * Get current push permission status
 */
export async function getPushPermissionStatus(): Promise<'granted' | 'denied' | 'prompt'> {
    try {
        const { receive } = await FirebaseMessaging.checkPermissions();
        return receive as 'granted' | 'denied' | 'prompt';
    } catch {
        // Fallback for web
        if ('Notification' in window) {
            return Notification.permission as 'granted' | 'denied' | 'prompt';
        }
        return 'denied';
    }
}
