package in.jdlxmobile.chat;

import android.app.NotificationManager;
import android.content.Context;
import android.net.Uri;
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

    private static String extractRoomId(Map<String, String> data) {
        if (data == null) return "";
        String roomId = data.get("room_id");
        if (roomId != null && !roomId.trim().isEmpty()) {
            return roomId.trim();
        }
        String url = data.get("url");
        if (url != null && !url.trim().isEmpty()) {
            try {
                Uri parsed = Uri.parse(url.trim());
                if ("jdlxchat".equals(parsed.getScheme())
                    && ("room".equals(parsed.getHost())
                        || "reconnect".equals(parsed.getHost())
                        || "capsule".equals(parsed.getHost()))) {
                    String path = parsed.getPath();
                    if (path != null) {
                        return path.replaceFirst("^/+", "").trim();
                    }
                }
                String queryRoom = parsed.getQueryParameter("room");
                if (queryRoom != null && !queryRoom.trim().isEmpty()) {
                    return queryRoom.trim();
                }
            } catch (Exception ignored) {
                /* malformed push URL */
            }
        }
        return "";
    }

    private static boolean isTeamUpdateTarget(Map<String, String> data) {
        if (data == null) return false;
        if ("team".equals(data.get("open"))) return true;
        String url = data.get("url");
        if (url == null || url.trim().isEmpty()) return false;
        try {
            Uri parsed = Uri.parse(url.trim());
            return "team".equals(parsed.getQueryParameter("open"));
        } catch (Exception ignored) {
            return false;
        }
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        Map<String, String> data = remoteMessage.getData();
        String msgType = data != null ? data.get("type") : null;
        if ("incoming_call".equals(msgType)) {
            if (AppVisibility.isForeground()) {
                // The WebView is visible and its call watcher owns the ringing
                // modal; forward so JS sees the event instead of stacking a
                // native full-screen activity on top of it.
                super.onMessageReceived(remoteMessage);
                return;
            }
            // Stale call guard: the backend stamps each incoming_call push
            // with expires_at (epoch ms, send + 60s — the same window as the
            // FCM TTL and the caller's ring timeout). A push delivered late
            // (e.g. the phone was offline and reconnects after the caller
            // gave up) must never start ringing for a finished call. Missing
            // or malformed values fall through to the previous behaviour.
            String expiresAtRaw = data.get("expires_at");
            if (expiresAtRaw != null) {
                try {
                    long expiresAt = Long.parseLong(expiresAtRaw.trim());
                    if (expiresAt > 0 && System.currentTimeMillis() > expiresAt) {
                        return;
                    }
                } catch (NumberFormatException ignored) {
                    /* malformed expiry: show the call exactly as before */
                }
            }
            CallNotificationHelper.showIncomingCall(getApplicationContext(), data);
            return;
        }
        if ("call_ended".equals(msgType)) {
            if (AppVisibility.isForeground()) {
                super.onMessageReceived(remoteMessage);
                return;
            }
            CallNotificationHelper.dismissForCall(getApplicationContext(), data.get("call_id"));
            return;
        }
        if ("reconnect_nudge".equals(msgType)) {
            if (!AppVisibility.isForeground()) {
                ReconnectNotificationHelper.showReconnectNotification(getApplicationContext(), data);
            }
            return;
        }
        if ("capsule_unlock".equals(msgType)) {
            if (!AppVisibility.isForeground()) {
                ReconnectNotificationHelper.showCapsuleUnlockNotification(getApplicationContext(), data);
            }
            return;
        }
        // Suppress foreground chat notification forwarding when the user is
        // actively live inside this exact chat room / team updates screen.
        String targetRoomId = extractRoomId(data);
        boolean isTeamUpdate = isTeamUpdateTarget(data);
        if (AppVisibility.isViewingTarget(targetRoomId, isTeamUpdate)) {
            if (!targetRoomId.isEmpty()) {
                NotificationManager manager =
                    (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (manager != null) {
                    manager.cancel("chat-room-" + targetRoomId, 0);
                }
                ReconnectNotificationHelper.cancelForRoom(getApplicationContext(), targetRoomId);
                ReconnectNotificationHelper.cancelCapsuleForRoom(getApplicationContext(), targetRoomId);
            } else if (isTeamUpdate) {
                NotificationManager manager =
                    (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (manager != null) {
                    manager.cancel("chat-team-updates", 0);
                }
            }
            return;
        }
        if ("chat_message".equals(msgType) && !AppVisibility.isForeground()) {
            ChatNotificationHelper.showChatMessageNotification(getApplicationContext(), data);
            // Acknowledge delivery after showing the notification so the sender
            // gets double ticks even when the recipient's app is completely closed.
            ChatDeliveryAck.acknowledgeFromPush(getApplicationContext(), targetRoomId, data);
            return;
        }
        CallNotificationHelper.ensureDefaultChatChannel(getApplicationContext());
        super.onMessageReceived(remoteMessage);
    }
}
