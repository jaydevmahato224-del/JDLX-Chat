package in.jdlxmobile.chat;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import androidx.core.app.NotificationCompat;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;

/**
 * Builds the native incoming-call notification and performs the actions that
 * must work while the WebView is not running (answer / decline).
 */
public final class CallNotificationHelper {
    private static final String EXTRA_CALL_ORIGIN = "in.jdlxmobile.chat.CALL_ORIGIN";

    // MainActivity is exported. Bind our own explicit notification action to
    // its exact URI with a system-issued immutable token. No credentials or
    // user metadata are carried in the marker.
    private static PendingIntent callOrigin(Context context, Uri uri, int flags) {
        Intent marker = new Intent(context, CallActionReceiver.class)
            .setAction(EXTRA_CALL_ORIGIN)
            .setData(uri);
        return PendingIntent.getBroadcast(context, 104, marker, PendingIntent.FLAG_IMMUTABLE | flags);
    }

    private static void markCallIntent(Context context, Intent intent) {
        intent.putExtra(EXTRA_CALL_ORIGIN, callOrigin(context, intent.getData(), 0));
    }

    static boolean validCallAction(String action, String id, String currentId) {
        if (id == null || id.trim().isEmpty() || id.contains("/")) return false;
        if (currentId != null && !currentId.isEmpty() && !currentId.equals(id)) return false;
        return "answer".equals(action) || "ring".equals(action) || "decline".equals(action);
    }

    @SuppressWarnings("deprecation")
    static boolean isTrustedCallIntent(Context context, Intent intent) {
        try {
            Uri uri = intent.getData();
            if (uri == null || !Intent.ACTION_VIEW.equals(intent.getAction())
                || uri.getPathSegments().size() != 1
                || !validCallAction(uri.getQueryParameter("action"), uri.getLastPathSegment(),
                    prefs(context).getString(PREF_ACTIVE_CALL_ID, ""))) return false;
            PendingIntent origin = intent.getParcelableExtra(EXTRA_CALL_ORIGIN);
            return origin != null && origin.equals(callOrigin(context, uri, PendingIntent.FLAG_NO_CREATE));
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    public static final String CHANNEL_CHAT = "chat";
    public static final String CHANNEL_SILENT = "incoming_call_native";
    public static final String CHANNEL_ALERT = "incoming_call_native_alert";
    public static final String TAG = "jdlx_call";
    public static final int NOTIFICATION_ID = 7001;

    public static final String ACTION_ANSWER = "in.jdlxmobile.chat.CALL_ANSWER";
    public static final String ACTION_DECLINE = "in.jdlxmobile.chat.CALL_DECLINE";
    public static final String ACTION_DISMISS = "in.jdlxmobile.chat.CALL_DISMISS";

    public static final String EXTRA_CALL_ID = "call_id";
    private static final String EXTRA_GROUP_CALL_ID = "group_call_id";
    public static final String EXTRA_ROOM_ID = "room_id";
    public static final String EXTRA_CALL_TYPE = "call_type";
    public static final String EXTRA_CALLER_NAME = "caller_name";
    public static final String EXTRA_CALLER_AVATAR = "caller_avatar";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";

    public static final String PREFS = "jdlx_call_native";
    public static final String PREF_TOKEN = "chat_token";
    public static final String PREF_API_BASE = "api_base";
    public static final String PREF_ACTIVE_CALL_ID = "active_ringing_call_id";
    public static final String PREF_FULLSCREEN_CALL_UI = "fullscreen_call_ui";
    // In-app chat theme ('light' | 'dark') synced from JS so the native
    // incoming-call activity can match the WebView theme. Absent = dark.
    public static final String PREF_CHAT_THEME = "chat_theme";
    public static final String DEFAULT_API_BASE = "https://jdlx-chat-production.up.railway.app/api";

    private static final long RING_TIMEOUT_MS = 60_000L;

    private CallNotificationHelper() { }

    static String declinePath(String roomId, String callId, boolean group) {
        String base = "/chat/rooms/" + roomId;
        return group ? base + "/group-call/" + callId + "/decline" : base + "/call/end";
    }

    private static Uri callUri(Bundle extras, String action) {
        String id = extras.getString(EXTRA_CALL_ID, "");
        return new Uri.Builder().scheme("jdlxchat").authority("call").appendPath(id)
            .appendQueryParameter("action", action)
            .appendQueryParameter("kind", id.equals(extras.getString(EXTRA_GROUP_CALL_ID)) ? "group" : "direct")
            .build();
    }

    public static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static boolean isFullScreenCallUiEnabled(Context context) {
        return prefs(context).getBoolean(PREF_FULLSCREEN_CALL_UI, true);
    }

    /** Ensure the default chat notification channel exists before JS boots. */
    public static void ensureDefaultChatChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context == null) return;
        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null || manager.getNotificationChannel(CHANNEL_CHAT) != null) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_CHAT,
            "Chat messages",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("New messages and friend requests");
        channel.enableVibration(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
    }

    public static boolean canUseFullScreenIntent(Context context) {
        if (context == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true;
        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        return manager != null && manager.canUseFullScreenIntent();
    }

    private static void ensureChannel(Context context, String channelId, boolean silent) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null || manager.getNotificationChannel(channelId) != null) return;

        NotificationChannel channel = new NotificationChannel(
            channelId,
            silent ? "Incoming calls" : "Incoming call alerts",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Voice and video call alerts");
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[]{0, 1000, 1000});
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);

        if (silent) {
            // The full-screen activity plays the looping ringtone itself.
            channel.setSound(null, null);
        } else {
            AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            Uri ringtone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            if (ringtone == null) {
                ringtone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            }
            if (ringtone != null) channel.setSound(ringtone, attributes);
        }
        manager.createNotificationChannel(channel);
    }

    private static Bundle bundleFrom(Map<String, String> data) {
        Bundle extras = new Bundle();
        if (data == null) return extras;
        for (Map.Entry<String, String> entry : data.entrySet()) {
            if (entry.getKey() != null && entry.getValue() != null) {
                extras.putString(entry.getKey(), entry.getValue());
            }
        }
        return extras;
    }

    public static void showIncomingCall(Context context, Map<String, String> data) {
        Bundle extras = bundleFrom(data);
        String callId = extras.getString(EXTRA_CALL_ID, "");
        String callType = extras.getString(EXTRA_CALL_TYPE, "voice");
        boolean video = "video".equalsIgnoreCase(callType);
        String callerName = extras.getString(EXTRA_CALLER_NAME, "Someone");
        String title = extras.getString(EXTRA_TITLE, video ? "Incoming video call" : "Incoming voice call");
        String body = extras.getString(EXTRA_BODY, callerName + " is calling…");
        String nickname = CallNicknames.forRoom(context, extras.getString(EXTRA_ROOM_ID, ""));
        if (!nickname.isEmpty()) {
            extras.putString(EXTRA_CALLER_NAME, nickname);
            if (body.equals(callerName + " is calling…")) body = nickname + " is calling…";
        }

        boolean fullScreenUiPref = isFullScreenCallUiEnabled(context);
        boolean fullScreenAllowed = fullScreenUiPref && canUseFullScreenIntent(context);
        String channelId = fullScreenAllowed ? CHANNEL_SILENT : CHANNEL_ALERT;
        ensureChannel(context, channelId, fullScreenAllowed);

        Intent fullIntent = new Intent(context, IncomingCallActivity.class);
        fullIntent.putExtras(extras);
        fullIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent fullPending = PendingIntent.getActivity(
            context,
            100,
            fullIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent ringAppIntent = new Intent(
            Intent.ACTION_VIEW,
            callUri(extras, "ring")
        );
        ringAppIntent.setClass(context, MainActivity.class);
        markCallIntent(context, ringAppIntent);
        ringAppIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        PendingIntent ringAppPending = PendingIntent.getActivity(
            context,
            103,
            ringAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        // Answer must open the app directly. Sending it through a
        // BroadcastReceiver first is a notification trampoline, which Android
        // 12+ blocks for background activity starts.
        Intent answerIntent = new Intent(
            Intent.ACTION_VIEW,
            callUri(extras, "answer")
        );
        answerIntent.setClass(context, MainActivity.class);
        markCallIntent(context, answerIntent);
        answerIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        PendingIntent answerPending = PendingIntent.getActivity(
            context,
            101,
            answerIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent declineIntent = new Intent(context, CallActionReceiver.class);
        declineIntent.setAction(ACTION_DECLINE);
        declineIntent.putExtras(extras);
        PendingIntent declinePending = PendingIntent.getBroadcast(
            context,
            102,
            declineIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        prefs(context).edit().putString(PREF_ACTIVE_CALL_ID, callId == null ? "" : callId).apply();

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.ic_menu_call)
            .setContentTitle(title)
            .setContentText(body)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setShowWhen(false)
            .setTimeoutAfter(RING_TIMEOUT_MS)
            .setContentIntent(fullScreenUiPref ? fullPending : ringAppPending)
            .addAction(0, "Decline", declinePending)
            .addAction(0, "Answer", answerPending);

        if (fullScreenAllowed) {
            try {
                builder.setFullScreenIntent(fullPending, true);
            } catch (SecurityException ignored) {
                // Full-screen intent permission not granted (Android 14+).
                // The alert notification still rings; user must enable it in
                // Settings > Apps > Special app access > Full screen apps.
            }
        }

        Notification notification = builder.build();
        if (!fullScreenAllowed) {
            // When full-screen takeover is disabled or OS restricts FSI (Android 14+),
            // keep the alert notification ringing/vibrating until acted on.
            notification.flags |= Notification.FLAG_INSISTENT;
        }

        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        try {
            manager.notify(TAG, NOTIFICATION_ID, notification);
        } catch (SecurityException ignored) {
            // Notification permission revoked: nothing else we can do natively.
        }

        final String callerAvatar = extras.getString(EXTRA_CALLER_AVATAR, "");
        if (callerAvatar != null && !callerAvatar.trim().isEmpty() && callId != null && !callId.isEmpty()) {
            final Context appContext = context.getApplicationContext();
            Thread avatarThread = new Thread(() -> {
                android.graphics.Bitmap avatar = CallAvatarLoader.loadCircularBitmap(appContext, callerAvatar, 256);
                if (avatar == null) return;
                String activeId = prefs(appContext).getString(PREF_ACTIVE_CALL_ID, "");
                if (!callId.equals(activeId)) return;
                NotificationManager mgr =
                    (NotificationManager) appContext.getSystemService(Context.NOTIFICATION_SERVICE);
                if (mgr == null) return;
                builder.setLargeIcon(avatar).setOnlyAlertOnce(true);
                Notification updated = builder.build();
                if (!fullScreenAllowed) {
                    updated.flags |= Notification.FLAG_INSISTENT;
                }
                try {
                    if (callId.equals(prefs(appContext).getString(PREF_ACTIVE_CALL_ID, ""))) {
                        mgr.notify(TAG, NOTIFICATION_ID, updated);
                    }
                } catch (SecurityException ignored) {
                    /* Notification permission revoked */
                }
            }, "jdlx-incoming-call-avatar");
            avatarThread.setDaemon(true);
            avatarThread.start();
        }
    }

    public static void cancel(Context context) {
        prefs(context).edit().remove(PREF_ACTIVE_CALL_ID).apply();
        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(TAG, NOTIFICATION_ID);
    }

    public static void dismissForCall(Context context, String callId) {
        String activeId = prefs(context).getString(PREF_ACTIVE_CALL_ID, "");
        if (callId != null && !callId.isEmpty() && !activeId.isEmpty() && !activeId.equals(callId)) {
            return;
        }
        cancel(context);
        Bundle extras = new Bundle();
        if (callId != null && !callId.isEmpty()) {
            extras.putString(EXTRA_CALL_ID, callId);
        }
        sendDismiss(context, extras);
    }

    private static void sendDismiss(Context context, Bundle extras) {
        Intent dismiss = new Intent(ACTION_DISMISS);
        dismiss.setPackage(context.getPackageName());
        if (extras != null) dismiss.putExtras(extras);
        context.sendBroadcast(dismiss);
    }

    public static void launchAnswer(Context context, Bundle extras) {
        String callId = extras.getString(EXTRA_CALL_ID, "");
        if (!validCallAction("answer", callId, prefs(context).getString(PREF_ACTIVE_CALL_ID, ""))) return;
        dismissForCall(context, callId);
        launchDeepLink(context, extras, "answer");
    }

    public static void decline(Context context, Bundle extras) {
        decline(context, extras, null);
    }

    public static void decline(Context context, Bundle extras, final android.content.BroadcastReceiver.PendingResult pendingResult) {
        final String callId = extras != null ? extras.getString(EXTRA_CALL_ID, "") : "";
        if (!validCallAction("decline", callId, prefs(context).getString(PREF_ACTIVE_CALL_ID, ""))) {
            if (pendingResult != null) pendingResult.finish();
            return;
        }
        dismissForCall(context, callId);
        final String roomId = extras != null ? extras.getString(EXTRA_ROOM_ID, "") : "";
        final boolean group = callId.equals(extras.getString(EXTRA_GROUP_CALL_ID));
        final String token = prefs(context).getString(PREF_TOKEN, "");
        final String apiBase = prefs(context).getString(PREF_API_BASE, DEFAULT_API_BASE);

        if (callId.isEmpty() || roomId.isEmpty() || token.isEmpty()) {
            if (pendingResult != null) {
                try { pendingResult.finish(); } catch (Exception ignored) { }
            }
            // Avoid background activity launch after cancelling when invoked from BroadcastReceiver.
            if (pendingResult == null) {
                launchDeepLink(context, extras, "decline");
            }
            return;
        }

        final Context appContext = context.getApplicationContext();
        new Thread(() -> {
            boolean ended = false;
            HttpURLConnection connection = null;
            try {
                String base = apiBase.endsWith("/") ? apiBase.substring(0, apiBase.length() - 1) : apiBase;
                URL url = new URL(base + declinePath(Uri.encode(roomId), Uri.encode(callId), group));
                connection = (HttpURLConnection) url.openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(8000);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setRequestProperty("X-JDLX-Platform", "apk");
                connection.setRequestProperty("Authorization", "Bearer " + token);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(new JSONObject().put("call_id", callId).toString().getBytes("UTF-8"));
                }
                int code = connection.getResponseCode();
                ended = code >= 200 && code < 300;
            } catch (Exception ignored) {
                // Fall through only for foreground callers; BroadcastReceiver avoids BAL.
            } finally {
                if (connection != null) connection.disconnect();
                if (pendingResult != null) {
                    try { pendingResult.finish(); } catch (Exception ignored) { }
                }
            }
            if (!ended && pendingResult == null) {
                launchDeepLink(appContext, extras, "decline");
            }
        }, "jdlx-call-decline").start();
    }

    private static void launchDeepLink(Context context, Bundle extras, String action) {
        Intent intent = new Intent(Intent.ACTION_VIEW, callUri(extras, action));
        intent.setClass(context, MainActivity.class);
        markCallIntent(context, intent);
        intent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        try {
            context.startActivity(intent);
        } catch (Exception ignored) {
            // Android may block background activity starts; the notification
            // remains available for the user to tap.
        }
    }
}
