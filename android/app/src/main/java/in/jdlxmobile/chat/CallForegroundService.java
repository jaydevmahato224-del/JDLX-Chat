package in.jdlxmobile.chat;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.drawable.IconCompat;

/**
 * Ongoing-call foreground service.
 *
 * A WebRTC call lives in the WebView, so when the user presses Home, switches
 * apps or locks the screen the OS is free to freeze/throttle (and eventually
 * kill) the process — and the call drops even though both phones are fine.
 * Running as a foreground service with a microphone (and, for video calls,
 * camera) service type keeps the process important enough to keep its CPU
 * and network threads alive for the duration of the call, exactly like a
 * native dialer.
 *
 * The notification uses Android's official CallStyle.forOngoingCall template
 * so Android 14+ treats it as a non-dismissible active call (with live call
 * timer, caller name, current audio route, Mute/Unmute, Speaker/Handset/
 * Bluetooth/Headset toggle, and Hang up). A debounced deleteIntent repost
 * guards against OEM skins that still permit swiping or Clear-all.
 */
public class CallForegroundService extends Service {

    private static final String LEGACY_CHANNEL_ID = "call_ongoing";
    private static final String CHANNEL_ID = "call_ongoing_v2";
    private static final int NOTIFICATION_ID = 48150;
    private static final int ACCENT_COLOR_AMBER = 0xFFF59E0B;
    private static final int AVATAR_SIZE_PX = 256;
    private static final long REPOST_DEBOUNCE_MS = 800L;

    public static final String ACTION_ONGOING_MUTE = "in.jdlxmobile.chat.ONGOING_CALL_MUTE";
    public static final String ACTION_ONGOING_SPEAKER = "in.jdlxmobile.chat.ONGOING_CALL_SPEAKER";
    public static final String ACTION_ONGOING_HANG_UP = "in.jdlxmobile.chat.ONGOING_CALL_HANG_UP";
    public static final String ACTION_ONGOING_REPOST = "in.jdlxmobile.chat.ONGOING_CALL_REPOST";

    private static final String EXTRA_IS_VIDEO = "isVideo";
    private static final String EXTRA_IS_GROUP = "isGroup";
    private static final String EXTRA_PEER_NAME = "peerName";
    private static final String EXTRA_PEER_AVATAR = "peerAvatar";
    private static final String EXTRA_MUTED = "muted";
    private static final String EXTRA_CALL_STATE = "callState";
    private static final String EXTRA_CONNECTED_AT = "connectedAt";
    private static final String EXTRA_ROUTE_MODE = "routeMode";
    private static final String EXTRA_HAS_HEADSET = "hasHeadset";
    private static final String EXTRA_HEADSET_TYPE = "headsetType";

    private static final int REQ_OPEN = NOTIFICATION_ID;
    private static final int REQ_MUTE = NOTIFICATION_ID + 1;
    private static final int REQ_SPEAKER = NOTIFICATION_ID + 2;
    private static final int REQ_HANG_UP = NOTIFICATION_ID + 3;
    private static final int REQ_REPOST = NOTIFICATION_ID + 4;

    private static final Object STATE_LOCK = new Object();
    private static volatile CallForegroundService activeInstance;
    private static volatile boolean running = false;
    private static long lastRepostMs = 0L;

    private static String statePeerName = "";
    private static String statePeerAvatarUrl = "";
    private static String stateAvatarLoadedUrl = "";
    private static String stateAvatarInFlightUrl = "";
    private static String stateAvatarFailedUrl = "";
    private static Bitmap stateAvatarBitmap = null;
    private static int avatarGeneration = 0;
    private static boolean stateIsVideo = false;
    private static boolean stateIsGroup = false;
    private static boolean stateMuted = false;
    private static String stateCallState = "active";
    private static long stateConnectedAtMs = 0L;
    private static String stateRouteMode = CallAudioRoute.LOUD;
    private static boolean stateHasHeadset = false;
    private static String stateHeadsetType = "";

    private static final class Snapshot {
        final String peerName;
        final Bitmap avatarBitmap;
        final boolean isVideo;
        final boolean isGroup;
        final boolean muted;
        final String callState;
        final long connectedAtMs;
        final String routeMode;
        final boolean hasHeadset;
        final String headsetType;

        Snapshot(
            String peerName,
            Bitmap avatarBitmap,
            boolean isVideo,
            boolean isGroup,
            boolean muted,
            String callState,
            long connectedAtMs,
            String routeMode,
            boolean hasHeadset,
            String headsetType
        ) {
            this.peerName = peerName;
            this.avatarBitmap = avatarBitmap;
            this.isVideo = isVideo;
            this.isGroup = isGroup;
            this.muted = muted;
            this.callState = callState;
            this.connectedAtMs = connectedAtMs;
            this.routeMode = routeMode;
            this.hasHeadset = hasHeadset;
            this.headsetType = headsetType;
        }
    }

    private static Snapshot snapshotState() {
        synchronized (STATE_LOCK) {
            return new Snapshot(
                statePeerName,
                stateAvatarBitmap,
                stateIsVideo,
                stateIsGroup,
                stateMuted,
                stateCallState,
                stateConnectedAtMs,
                stateRouteMode,
                stateHasHeadset,
                stateHeadsetType
            );
        }
    }

    private static void resetAvatarStateLocked() {
        avatarGeneration++;
        statePeerAvatarUrl = "";
        stateAvatarLoadedUrl = "";
        stateAvatarInFlightUrl = "";
        stateAvatarFailedUrl = "";
        stateAvatarBitmap = null;
    }

    private static void applyPeerAvatarLocked(String peerAvatar, boolean clearWhenEmpty) {
        String trimmed = peerAvatar == null ? "" : peerAvatar.trim();
        if (trimmed.isEmpty()) {
            if (clearWhenEmpty) resetAvatarStateLocked();
            return;
        }
        if (trimmed.equals(statePeerAvatarUrl)) return;
        avatarGeneration++;
        statePeerAvatarUrl = trimmed;
        stateAvatarLoadedUrl = "";
        stateAvatarInFlightUrl = "";
        stateAvatarFailedUrl = "";
        stateAvatarBitmap = null;
    }

    private static void resetStateLocked() {
        statePeerName = "";
        resetAvatarStateLocked();
        stateIsVideo = false;
        stateIsGroup = false;
        stateMuted = false;
        stateCallState = "active";
        stateConnectedAtMs = 0L;
        stateRouteMode = CallAudioRoute.LOUD;
        stateHasHeadset = false;
        stateHeadsetType = "";
        lastRepostMs = 0L;
    }

    private static void scheduleAvatarLoadIfNeeded(Context context) {
        if (context == null) return;
        final String targetUrl;
        final int gen;
        synchronized (STATE_LOCK) {
            if (statePeerAvatarUrl.isEmpty()
                || statePeerAvatarUrl.equals(stateAvatarLoadedUrl)
                || statePeerAvatarUrl.equals(stateAvatarInFlightUrl)
                || statePeerAvatarUrl.equals(stateAvatarFailedUrl)) {
                return;
            }
            targetUrl = statePeerAvatarUrl;
            stateAvatarInFlightUrl = targetUrl;
            gen = ++avatarGeneration;
        }
        final Context appContext = context.getApplicationContext();
        Thread worker = new Thread(() -> {
            Bitmap loaded = CallAvatarLoader.loadCircularBitmap(appContext, targetUrl, AVATAR_SIZE_PX);
            boolean shouldRefresh = false;
            synchronized (STATE_LOCK) {
                if (gen != avatarGeneration || !targetUrl.equals(statePeerAvatarUrl)) {
                    return;
                }
                stateAvatarInFlightUrl = "";
                if (loaded != null) {
                    stateAvatarBitmap = loaded;
                    stateAvatarLoadedUrl = targetUrl;
                    stateAvatarFailedUrl = "";
                    shouldRefresh = true;
                } else {
                    stateAvatarFailedUrl = targetUrl;
                }
            }
            if (shouldRefresh) {
                refreshRunningInstance();
            }
        }, "jdlx-call-avatar");
        worker.setDaemon(true);
        worker.start();
    }

    private static String normalizeRouteOrDefault(String routeMode) {
        if (CallAudioRoute.EAR.equalsIgnoreCase(routeMode)) return CallAudioRoute.EAR;
        if (CallAudioRoute.HEADSET.equalsIgnoreCase(routeMode)) return CallAudioRoute.HEADSET;
        return CallAudioRoute.LOUD;
    }

    public static boolean start(Context context, boolean isVideo) {
        return start(
            context,
            isVideo,
            null,
            null,
            null,
            null,
            0L,
            null,
            null,
            null
        );
    }

    public static boolean start(
        Context context,
        boolean isVideo,
        String peerName,
        Boolean muted,
        String callState,
        Boolean isGroup,
        long connectedAtMs,
        String routeMode,
        Boolean hasHeadset,
        String headsetType
    ) {
        return start(
            context,
            isVideo,
            peerName,
            muted,
            callState,
            isGroup,
            connectedAtMs,
            routeMode,
            hasHeadset,
            headsetType,
            null
        );
    }

    public static boolean start(
        Context context,
        boolean isVideo,
        String peerName,
        Boolean muted,
        String callState,
        Boolean isGroup,
        long connectedAtMs,
        String routeMode,
        Boolean hasHeadset,
        String headsetType,
        String peerAvatar
    ) {
        if (context == null) return false;
        try {
            synchronized (STATE_LOCK) {
                boolean freshCall = !running;
                stateIsVideo = isVideo;
                if (peerName != null && !peerName.trim().isEmpty()) {
                    statePeerName = peerName.trim();
                }
                applyPeerAvatarLocked(peerAvatar, freshCall);
                if (muted != null) stateMuted = muted;
                if (isGroup != null) stateIsGroup = isGroup;
                if (callState != null && !callState.trim().isEmpty()) {
                    stateCallState = callState.trim();
                }
                stateConnectedAtMs = CallOngoingNotificationFormatter.resolveConnectedAtMs(
                    stateCallState,
                    stateConnectedAtMs,
                    connectedAtMs
                );
                if (routeMode != null && !routeMode.isEmpty()) {
                    stateRouteMode = normalizeRouteOrDefault(routeMode);
                }
                if (hasHeadset != null) stateHasHeadset = hasHeadset;
                if (headsetType != null) stateHeadsetType = headsetType;
            }
            scheduleAvatarLoadIfNeeded(context);
            Intent intent = new Intent(context, CallForegroundService.class);
            intent.putExtra(EXTRA_IS_VIDEO, isVideo);
            if (peerName != null && !peerName.trim().isEmpty()) {
                intent.putExtra(EXTRA_PEER_NAME, peerName.trim());
            }
            if (peerAvatar != null && !peerAvatar.trim().isEmpty()) {
                intent.putExtra(EXTRA_PEER_AVATAR, peerAvatar.trim());
            }
            if (muted != null) intent.putExtra(EXTRA_MUTED, muted);
            if (isGroup != null) intent.putExtra(EXTRA_IS_GROUP, isGroup);
            if (callState != null && !callState.trim().isEmpty()) {
                intent.putExtra(EXTRA_CALL_STATE, callState.trim());
            }
            if (connectedAtMs > 0L) intent.putExtra(EXTRA_CONNECTED_AT, connectedAtMs);
            if (routeMode != null && !routeMode.isEmpty()) {
                intent.putExtra(EXTRA_ROUTE_MODE, normalizeRouteOrDefault(routeMode));
            }
            if (hasHeadset != null) intent.putExtra(EXTRA_HAS_HEADSET, hasHeadset);
            if (headsetType != null) intent.putExtra(EXTRA_HEADSET_TYPE, headsetType);
            ContextCompat.startForegroundService(context, intent);
            return true;
        } catch (Exception ignored) {
            // Android 12+ background-start restrictions / OEM policies: the
            // call continues without the service rather than failing.
            return false;
        }
    }

    /**
     * Update cached ongoing-call metadata and refresh the live notification
     * in place when the service is already running. Never starts the service.
     */
    public static void updateMetadata(
        String peerName,
        Boolean isVideo,
        Boolean isGroup,
        Boolean muted,
        String callState,
        long connectedAtMs,
        String routeMode,
        Boolean hasHeadset,
        String headsetType
    ) {
        updateMetadata(
            peerName,
            isVideo,
            isGroup,
            muted,
            callState,
            connectedAtMs,
            routeMode,
            hasHeadset,
            headsetType,
            null
        );
    }

    public static void updateMetadata(
        String peerName,
        Boolean isVideo,
        Boolean isGroup,
        Boolean muted,
        String callState,
        long connectedAtMs,
        String routeMode,
        Boolean hasHeadset,
        String headsetType,
        String peerAvatar
    ) {
        synchronized (STATE_LOCK) {
            if (peerName != null && !peerName.trim().isEmpty()) {
                statePeerName = peerName.trim();
            }
            applyPeerAvatarLocked(peerAvatar, false);
            if (isVideo != null) stateIsVideo = isVideo;
            if (isGroup != null) stateIsGroup = isGroup;
            if (muted != null) stateMuted = muted;
            if (callState != null && !callState.trim().isEmpty()) {
                stateCallState = callState.trim();
            }
            stateConnectedAtMs = CallOngoingNotificationFormatter.resolveConnectedAtMs(
                stateCallState,
                stateConnectedAtMs,
                connectedAtMs
            );
            if (routeMode != null && !routeMode.isEmpty()) {
                stateRouteMode = normalizeRouteOrDefault(routeMode);
            }
            if (hasHeadset != null) stateHasHeadset = hasHeadset;
            if (headsetType != null) stateHeadsetType = headsetType;
        }
        CallForegroundService service = activeInstance;
        if (service != null) {
            scheduleAvatarLoadIfNeeded(service);
        }
        refreshRunningInstance();
    }

    /** Keep the notification route label/button aligned with AudioManager. */
    public static void updateAudioRoute(String routeMode, boolean hasHeadset, String headsetType) {
        synchronized (STATE_LOCK) {
            if (routeMode != null && !routeMode.isEmpty()) {
                stateRouteMode = normalizeRouteOrDefault(routeMode);
            }
            stateHasHeadset = hasHeadset;
            stateHeadsetType = headsetType != null ? headsetType : "";
        }
        refreshRunningInstance();
    }

    /** Re-post the notification if an OEM still allowed swipe/Clear-all mid-call. */
    public static void repostIfActive(Context context) {
        CallForegroundService service = activeInstance;
        if (!running || service == null) return;
        long now = System.currentTimeMillis();
        synchronized (STATE_LOCK) {
            if (now - lastRepostMs < REPOST_DEBOUNCE_MS) return;
            lastRepostMs = now;
        }
        service.refreshNotification();
    }

    private static void refreshRunningInstance() {
        CallForegroundService service = activeInstance;
        if (!running || service == null) return;
        service.refreshNotification();
    }

    public static void stop(Context context) {
        running = false;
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
        try {
            if (manager.getNotificationChannel(LEGACY_CHANNEL_ID) != null) {
                manager.deleteNotificationChannel(LEGACY_CHANNEL_ID);
            }
        } catch (Exception ignored) {
            /* old channel cleanup is best-effort */
        }
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Ongoing call",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription("Shown while a voice or video call is in progress");
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setShowBadge(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
    }

    private PendingIntent actionBroadcast(String action, int requestCode) {
        Intent intent = new Intent(this, CallActionReceiver.class);
        intent.setAction(action);
        intent.setPackage(getPackageName());
        return PendingIntent.getBroadcast(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private Notification buildNotification(Snapshot s) {
        NotificationManager manager =
            (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) ensureChannel(manager);

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent openPending = PendingIntent.getActivity(this, REQ_OPEN, openIntent, pendingFlags);

        PendingIntent mutePending = actionBroadcast(ACTION_ONGOING_MUTE, REQ_MUTE);
        PendingIntent speakerPending = actionBroadcast(ACTION_ONGOING_SPEAKER, REQ_SPEAKER);
        PendingIntent hangUpPending = actionBroadcast(ACTION_ONGOING_HANG_UP, REQ_HANG_UP);
        PendingIntent repostPending = actionBroadcast(ACTION_ONGOING_REPOST, REQ_REPOST);

        String displayName = CallOngoingNotificationFormatter.displayName(
            s.peerName, s.isVideo, s.isGroup
        );
        String contentText = CallOngoingNotificationFormatter.contentText(
            s.callState,
            s.isVideo,
            s.isGroup,
            s.routeMode,
            s.hasHeadset,
            s.headsetType,
            s.muted
        );

        String connectedHeadset = CallOngoingNotificationFormatter.connectedHeadsetOrNull(
            s.hasHeadset, s.headsetType
        );
        String effectiveRoute = s.routeMode;
        if (CallAudioRoute.HEADSET.equals(effectiveRoute) && connectedHeadset == null) {
            effectiveRoute = s.isVideo ? CallAudioRoute.LOUD : CallAudioRoute.EAR;
        }
        String nextRoute = CallAudioRoute.nextRoute(effectiveRoute, connectedHeadset);

        int muteIcon = s.muted ? R.drawable.ic_notif_mic : R.drawable.ic_notif_mic_off;
        String muteLabel = CallOngoingNotificationFormatter.muteActionLabel(s.muted);

        int routeIcon;
        if (CallAudioRoute.LOUD.equals(nextRoute)) {
            routeIcon = R.drawable.ic_notif_volume_up;
        } else if (CallAudioRoute.HEADSET.equals(nextRoute)) {
            routeIcon = "bluetooth".equals(connectedHeadset)
                ? R.drawable.ic_notif_bluetooth
                : R.drawable.ic_notif_headset;
        } else {
            routeIcon = R.drawable.ic_notif_call;
        }
        String routeActionLabel = CallOngoingNotificationFormatter.nextRouteActionLabel(
            nextRoute, connectedHeadset
        );

        NotificationCompat.Action muteAction = new NotificationCompat.Action.Builder(
            muteIcon,
            muteLabel,
            mutePending
        )
            .setShowsUserInterface(false)
            .setAuthenticationRequired(false)
            .build();

        NotificationCompat.Action routeAction = new NotificationCompat.Action.Builder(
            routeIcon,
            routeActionLabel,
            speakerPending
        )
            .setShowsUserInterface(false)
            .setAuthenticationRequired(false)
            .build();

        Person.Builder callerBuilder = new Person.Builder()
            .setName(displayName)
            .setImportant(true);
        if (s.avatarBitmap != null) {
            callerBuilder.setIcon(IconCompat.createWithBitmap(s.avatarBitmap));
        }
        Person caller = callerBuilder.build();

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(s.isVideo ? R.drawable.ic_notif_videocam : R.drawable.ic_notif_call)
            .setColor(ACCENT_COLOR_AMBER)
            .setContentTitle(displayName)
            .setContentText(contentText)
            .setContentIntent(openPending)
            .setDeleteIntent(repostPending)
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(caller, hangUpPending))
            .addAction(muteAction)
            .addAction(routeAction)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);

        if (s.avatarBitmap != null) {
            builder.setLargeIcon(s.avatarBitmap);
        }

        if (s.connectedAtMs > 0L) {
            builder.setWhen(s.connectedAtMs)
                .setShowWhen(true)
                .setUsesChronometer(true);
        } else {
            builder.setShowWhen(false)
                .setUsesChronometer(false);
        }

        Notification notification = builder.build();
        // Keep the ongoing-call notification pinned until the call actually
        // disconnects (stopForeground(REMOVE) in onDestroy), not cleared by
        // swipe or Clear-all.
        notification.flags |= Notification.FLAG_ONGOING_EVENT | Notification.FLAG_NO_CLEAR;
        return notification;
    }

    private void refreshNotification() {
        NotificationManager manager =
            (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        try {
            Notification notification = buildNotification(snapshotState());
            manager.notify(NOTIFICATION_ID, notification);
        } catch (Exception ignored) {
            /* Notification permission revoked or service tearing down */
        }
    }

    private void applyIntentExtras(Intent intent) {
        if (intent == null) return;
        synchronized (STATE_LOCK) {
            if (intent.hasExtra(EXTRA_IS_VIDEO)) {
                stateIsVideo = intent.getBooleanExtra(EXTRA_IS_VIDEO, stateIsVideo);
            }
            if (intent.hasExtra(EXTRA_IS_GROUP)) {
                stateIsGroup = intent.getBooleanExtra(EXTRA_IS_GROUP, stateIsGroup);
            }
            if (intent.hasExtra(EXTRA_PEER_NAME)) {
                String peerName = intent.getStringExtra(EXTRA_PEER_NAME);
                if (peerName != null && !peerName.trim().isEmpty()) {
                    statePeerName = peerName.trim();
                }
            }
            if (intent.hasExtra(EXTRA_PEER_AVATAR)) {
                applyPeerAvatarLocked(intent.getStringExtra(EXTRA_PEER_AVATAR), false);
            }
            if (intent.hasExtra(EXTRA_MUTED)) {
                stateMuted = intent.getBooleanExtra(EXTRA_MUTED, stateMuted);
            }
            if (intent.hasExtra(EXTRA_CALL_STATE)) {
                String callState = intent.getStringExtra(EXTRA_CALL_STATE);
                if (callState != null && !callState.trim().isEmpty()) {
                    stateCallState = callState.trim();
                }
            }
            long requestedConnectedAt = intent.getLongExtra(EXTRA_CONNECTED_AT, 0L);
            stateConnectedAtMs = CallOngoingNotificationFormatter.resolveConnectedAtMs(
                stateCallState,
                stateConnectedAtMs,
                requestedConnectedAt
            );
            if (intent.hasExtra(EXTRA_ROUTE_MODE)) {
                stateRouteMode = normalizeRouteOrDefault(intent.getStringExtra(EXTRA_ROUTE_MODE));
            }
            if (intent.hasExtra(EXTRA_HAS_HEADSET)) {
                stateHasHeadset = intent.getBooleanExtra(EXTRA_HAS_HEADSET, stateHasHeadset);
            }
            if (intent.hasExtra(EXTRA_HEADSET_TYPE)) {
                String headsetType = intent.getStringExtra(EXTRA_HEADSET_TYPE);
                stateHeadsetType = headsetType != null ? headsetType : "";
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        applyIntentExtras(intent);
        Snapshot snapshot = snapshotState();
        Notification notification = buildNotification(snapshot);
        boolean started = false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                if (snapshot.isVideo) {
                    type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
                }
                startForeground(NOTIFICATION_ID, notification, type);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            started = true;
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
                started = true;
            } catch (Exception ignoredAgain) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    // API 34+ requires an explicit foreground service type; an untyped
                    // startForeground() always throws MissingForegroundServiceTypeException.
                    stopSelf();
                } else {
                    try {
                        startForeground(NOTIFICATION_ID, notification);
                        started = true;
                    } catch (Exception ignoredLast) {
                        stopSelf();
                    }
                }
            }
        }
        if (started) {
            activeInstance = this;
            running = true;
            scheduleAvatarLoadIfNeeded(this);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        if (activeInstance == this) {
            activeInstance = null;
        }
        synchronized (STATE_LOCK) {
            resetStateLocked();
        }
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
