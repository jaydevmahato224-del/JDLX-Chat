package in.jdlxmobile.chat;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import androidx.core.app.NotificationCompat;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;

/**
 * Native Android lock-screen notification + quick actions (Message, Later 1d, Dismiss)
 * for JDLX Reconnect nudges. Respects the user's lock-screen privacy flag.
 */
public final class ReconnectNotificationHelper {

    public static final String CHANNEL_RECONNECT = "reconnect";
    public static final String TAG_PREFIX = "jdlx_reconnect_";
    public static final int BASE_NOTIFICATION_ID = 7100;

    public static final String CHANNEL_CAPSULE = "capsule";
    public static final String CAPSULE_TAG_PREFIX = "jdlx_capsule_";
    public static final int CAPSULE_BASE_NOTIFICATION_ID = 8100;

    public static final String ACTION_SNOOZE = "in.jdlxmobile.chat.RECONNECT_SNOOZE";
    public static final String ACTION_DISMISS = "in.jdlxmobile.chat.RECONNECT_DISMISS";

    public static final String EXTRA_ROOM_ID = "room_id";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";
    public static final String EXTRA_LOCK_PRIVACY = "lock_screen_privacy";

    private ReconnectNotificationHelper() { }

    private static int notificationIdForRoom(String roomId) {
        try {
            return BASE_NOTIFICATION_ID + ((Integer.parseInt(roomId) & 0x7fffffff) % 500);
        } catch (NumberFormatException ignored) {
            return BASE_NOTIFICATION_ID;
        }
    }

    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null || manager.getNotificationChannel(CHANNEL_RECONNECT) != null) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_RECONNECT,
            "Gentle Reconnect",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription("Optional gentle reminders for quiet friend chats");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }

    public static void showReconnectNotification(Context context, Map<String, String> data) {
        if (data == null) return;
        String roomId = data.get(EXTRA_ROOM_ID);
        if (roomId == null || roomId.isEmpty()) return;

        ensureChannel(context);

        boolean lockPrivacy = !"0".equals(data.get(EXTRA_LOCK_PRIVACY));
        String title = data.get(EXTRA_TITLE);
        if (title == null || title.isEmpty()) title = "JDLX Chat • Gentle Reconnect";
        String body = data.get(EXTRA_BODY);
        if (body == null || body.isEmpty()) {
            body = "Kaafi waqt ho gaya! Agar mann ho, aaj apne dost ka haal pooch sakte hain.";
        }

        int nid = notificationIdForRoom(roomId);
        int reqBase = nid * 10;

        // Direct Activity PendingIntent (no broadcast trampoline) for "Message".
        Intent msgIntent = new Intent(
            Intent.ACTION_VIEW,
            Uri.parse("jdlxchat://reconnect/" + Uri.encode(roomId))
        );
        msgIntent.setClass(context, MainActivity.class);
        msgIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        PendingIntent msgPending = PendingIntent.getActivity(
            context,
            reqBase + 1,
            msgIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Bundle extras = new Bundle();
        extras.putString(EXTRA_ROOM_ID, roomId);

        // Request codes can repeat across rooms. PendingIntent identity ignores extras.
        Intent snoozeIntent = new Intent(context, ReconnectActionReceiver.class);
        snoozeIntent.setAction(ACTION_SNOOZE);
        snoozeIntent.setData(msgIntent.getData());
        snoozeIntent.putExtras(extras);
        PendingIntent snoozePending = PendingIntent.getBroadcast(
            context,
            reqBase + 2,
            snoozeIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent dismissIntent = new Intent(context, ReconnectActionReceiver.class);
        dismissIntent.setAction(ACTION_DISMISS);
        dismissIntent.setData(msgIntent.getData());
        dismissIntent.putExtras(extras);
        PendingIntent dismissPending = PendingIntent.getBroadcast(
            context,
            reqBase + 3,
            dismissIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_RECONNECT)
            .setSmallIcon(android.R.drawable.sym_action_chat)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(
                lockPrivacy ? NotificationCompat.VISIBILITY_PRIVATE : NotificationCompat.VISIBILITY_PUBLIC
            )
            .setAutoCancel(true)
            .setContentIntent(msgPending)
            .addAction(0, "Message", msgPending)
            .addAction(0, "Later (1d)", snoozePending)
            .addAction(0, "Dismiss", dismissPending);

        if (lockPrivacy) {
            Notification publicVersion = new NotificationCompat.Builder(context, CHANNEL_RECONNECT)
                .setSmallIcon(android.R.drawable.sym_action_chat)
                .setContentTitle("JDLX Chat")
                .setContentText("Gentle reconnect reminder")
                .build();
            builder.setPublicVersion(publicVersion);
        }

        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        try {
            manager.notify(TAG_PREFIX + roomId, nid, builder.build());
        } catch (SecurityException ignored) {
            // Permission revoked
        }
    }

    public static void cancelForRoom(Context context, String roomId) {
        if (roomId == null || roomId.isEmpty()) return;
        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.cancel(TAG_PREFIX + roomId, notificationIdForRoom(roomId));
        }
    }

    public static void handleAction(Context context, String roomId, boolean snooze) {
        handleAction(context, roomId, snooze, null);
    }

    public static void handleAction(Context context, String roomId, boolean snooze, final android.content.BroadcastReceiver.PendingResult pendingResult) {
        cancelForRoom(context, roomId);
        if (roomId == null || roomId.isEmpty()) {
            if (pendingResult != null) {
                try { pendingResult.finish(); } catch (Exception ignored) { }
            }
            return;
        }

        final String token = CallNotificationHelper.prefs(context)
            .getString(CallNotificationHelper.PREF_TOKEN, "");
        final String apiBase = CallNotificationHelper.prefs(context)
            .getString(CallNotificationHelper.PREF_API_BASE, CallNotificationHelper.DEFAULT_API_BASE);
        if (token.isEmpty()) {
            if (pendingResult != null) {
                try { pendingResult.finish(); } catch (Exception ignored) { }
            }
            return;
        }

        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                String base = apiBase.endsWith("/")
                    ? apiBase.substring(0, apiBase.length() - 1)
                    : apiBase;
                String suffix = snooze ? "/snooze" : "/dismiss";
                URL url = new URL(base + "/chat/reconnect/rooms/" + Uri.encode(roomId) + suffix);
                connection = (HttpURLConnection) url.openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(8000);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setRequestProperty("Authorization", "Bearer " + token);
                connection.setRequestProperty("X-JDLX-Platform", "apk");
                String payload = snooze ? "{\"days\":1,\"platform\":\"apk\"}" : "{\"platform\":\"apk\"}";
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(payload.getBytes("UTF-8"));
                }
                connection.getResponseCode();
            } catch (Exception ignored) {
                // Best-effort offline/token-expired cleanup
            } finally {
                if (connection != null) connection.disconnect();
                if (pendingResult != null) {
                    try { pendingResult.finish(); } catch (Exception ignored) { }
                }
            }
        }, "jdlx-reconnect-action").start();
    }

    private static int capsuleNotificationIdForRoom(String roomId) {
        try {
            return CAPSULE_BASE_NOTIFICATION_ID + ((Integer.parseInt(roomId) & 0x7fffffff) % 500);
        } catch (NumberFormatException ignored) {
            return CAPSULE_BASE_NOTIFICATION_ID;
        }
    }

    private static void ensureCapsuleChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null || manager.getNotificationChannel(CHANNEL_CAPSULE) != null) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_CAPSULE,
            "Secret Message Capsules",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Scheduled E2EE capsule unlock alerts");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }

    public static void showCapsuleUnlockNotification(Context context, Map<String, String> data) {
        if (data == null) return;
        String roomId = data.get(EXTRA_ROOM_ID);
        if (roomId == null || roomId.isEmpty()) return;

        ensureCapsuleChannel(context);

        boolean lockPrivacy = !"0".equals(data.get(EXTRA_LOCK_PRIVACY));
        String title = data.get(EXTRA_TITLE);
        if (title == null || title.isEmpty()) title = "Secret Capsule Unlocked";
        String body = data.get(EXTRA_BODY);
        if (body == null || body.isEmpty()) {
            body = "Open JDLX Chat to reveal your scheduled capsule.";
        }

        int nid = capsuleNotificationIdForRoom(roomId);
        int reqBase = nid * 10;

        Intent openIntent = new Intent(
            Intent.ACTION_VIEW,
            Uri.parse("jdlxchat://capsule/" + Uri.encode(roomId))
        );
        openIntent.setClass(context, MainActivity.class);
        openIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        PendingIntent openPending = PendingIntent.getActivity(
            context,
            reqBase + 1,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_CAPSULE)
            .setSmallIcon(android.R.drawable.sym_action_chat)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(
                lockPrivacy ? NotificationCompat.VISIBILITY_PRIVATE : NotificationCompat.VISIBILITY_PUBLIC
            )
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .addAction(0, "Reveal Capsule", openPending);

        if (lockPrivacy) {
            Notification publicVersion = new NotificationCompat.Builder(context, CHANNEL_CAPSULE)
                .setSmallIcon(android.R.drawable.sym_action_chat)
                .setContentTitle("JDLX Chat")
                .setContentText("Secret Capsule unlocked")
                .build();
            builder.setPublicVersion(publicVersion);
        }

        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        try {
            manager.notify(CAPSULE_TAG_PREFIX + roomId, nid, builder.build());
        } catch (SecurityException ignored) {
            // Permission revoked
        }
    }

    public static void cancelCapsuleForRoom(Context context, String roomId) {
        if (roomId == null || roomId.isEmpty()) return;
        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.cancel(CAPSULE_TAG_PREFIX + roomId, capsuleNotificationIdForRoom(roomId));
        }
    }
}
