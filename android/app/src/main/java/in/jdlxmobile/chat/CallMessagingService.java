package in.jdlxmobile.chat;

import androidx.annotation.NonNull;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/**
 * Replaces Capacitor's messaging service in the manifest (same intent filter)
 * and extends it, so normal chat messages keep their existing notification
 * behaviour while incoming-call data messages get the native full-screen UI.
 *
 * Call pushes are data-only on purpose: a notification payload would be shown
 * by Android itself in the background and this service would never run.
 */
public class CallMessagingService extends MessagingService {

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        Map<String, String> data = remoteMessage.getData();
        if (data != null && "incoming_call".equals(data.get("type"))) {
            if (AppVisibility.isForeground()) {
                // The WebView is visible and its call watcher owns the ringing
                // modal; forward so JS sees the event instead of stacking a
                // native full-screen activity on top of it.
                super.onMessageReceived(remoteMessage);
                return;
            }
            CallNotificationHelper.showIncomingCall(getApplicationContext(), data);
            return;
        }
        if (data != null && "call_ended".equals(data.get("type"))) {
            if (AppVisibility.isForeground()) {
                super.onMessageReceived(remoteMessage);
                return;
            }
            CallNotificationHelper.dismissForCall(getApplicationContext(), data.get("call_id"));
            return;
        }
        if (data != null && "reconnect_nudge".equals(data.get("type"))) {
            if (!AppVisibility.isForeground()) {
                ReconnectNotificationHelper.showReconnectNotification(getApplicationContext(), data);
            }
            return;
        }
        if (data != null && "capsule_unlock".equals(data.get("type"))) {
            if (!AppVisibility.isForeground()) {
                ReconnectNotificationHelper.showCapsuleUnlockNotification(getApplicationContext(), data);
            }
            return;
        }
        CallNotificationHelper.ensureDefaultChatChannel(getApplicationContext());
        super.onMessageReceived(remoteMessage);
    }
}
