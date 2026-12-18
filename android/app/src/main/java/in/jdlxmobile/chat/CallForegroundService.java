package in.jdlxmobile.chat;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Ongoing-call foreground service.
 *
 * A WebRTC call lives in the WebView, so when the user presses Home, switches
 * apps or locks the screen the OS is free to freeze/throttle (and eventually
 * kill) the process — and the call drops even though both phones are fine.
 * Running as a foreground service with a microphone (and, for video calls,
 * camera) service type keeps the process important enough to keep its CPU
 * and network threads alive for the duration of the call, exactly like a
 * native dialer. Started/stopped by CallAudioPlugin alongside the existing
 * call-audio lifecycle; every failure here is caught there so a restricted
 * background start degrades to the previous behaviour instead of crashing.
 */
public class CallForegroundService extends Service {

    private static final String CHANNEL_ID = "call_ongoing";
    private static final int NOTIFICATION_ID = 48150;

    public static boolean start(Context context, boolean isVideo) {
        if (context == null) return false;
        try {
            Intent intent = new Intent(context, CallForegroundService.class);
            intent.putExtra("isVideo", isVideo);
            ContextCompat.startForegroundService(context, intent);
            return true;
        } catch (Exception ignored) {
            // Android 12+ background-start restrictions / OEM policies: the
            // call continues without the service rather than failing.
            return false;
        }
    }

    public static void stop(Context context) {
        if (context == null) return;
        try {
            context.stopService(new Intent(context, CallForegroundService.class));
        } catch (Exception ignored) {
            /* best-effort teardown */
        }
    }

    private void ensureChannel(NotificationManager manager) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Ongoing call",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Shown while a voice or video call is in progress");
        channel.setSound(null, null);
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }

    private Notification buildNotification(boolean isVideo) {
        NotificationManager manager =
            (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) ensureChannel(manager);

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pendingIntent = PendingIntent.getActivity(this, NOTIFICATION_ID, openIntent, pendingFlags);

        int icon = getApplicationInfo().icon;
        CharSequence appLabel = getApplicationInfo().loadLabel(getPackageManager());
        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(icon != 0 ? icon : android.R.drawable.ic_menu_call)
            .setContentTitle(appLabel != null && appLabel.length() > 0 ? appLabel : "JDLX Chat")
            .setContentText(isVideo ? "Video call in progress" : "Call in progress")
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .build();
        // The ongoing-call notification must survive until the call actually
        // disconnects: it is removed only when the service stops
        // (stopForeground(REMOVE) in onDestroy), not by swipe or Clear-all.
        notification.flags |= Notification.FLAG_ONGOING_EVENT | Notification.FLAG_NO_CLEAR;
        return notification;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        boolean isVideo = intent != null && intent.getBooleanExtra("isVideo", false);
        Notification notification = buildNotification(isVideo);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                if (isVideo) {
                    type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
                }
                startForeground(NOTIFICATION_ID, notification, type);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception ignored) {
            // If the typed start is refused (e.g. camera type unavailable on
            // this device), retry microphone-only — that alone keeps the
            // process and the audio path alive — before the plain form.
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                    );
                } else {
                    startForeground(NOTIFICATION_ID, notification);
                }
            } catch (Exception ignoredAgain) {
                try {
                    startForeground(NOTIFICATION_ID, notification);
                } catch (Exception ignoredLast) {
                    stopSelf();
                }
            }
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
