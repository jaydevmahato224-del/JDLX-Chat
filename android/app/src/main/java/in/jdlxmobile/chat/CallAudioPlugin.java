package in.jdlxmobile.chat;

import android.app.Activity;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;

/**
 * Voice/video call audio routing for the WebView.
 *
 * Switches output between the loudspeaker ("loud"), earpiece ("ear"), and an
 * attached wired or Bluetooth headset ("headset") when present. Also manages
 * call audio focus, volume stream, and the proximity screen-off lock while in
 * earpiece ("ear") mode so cheek touches cannot hang up or mute a call.
 */
@CapacitorPlugin(name = "CallAudio")
public class CallAudioPlugin extends Plugin {

    private static final long ROUTE_RESYNC_DELAY_MS = 350L;
    private static final String ROUTE_LOUD = CallAudioRoute.LOUD;
    private static final String ROUTE_EAR = CallAudioRoute.EAR;
    private static final String ROUTE_HEADSET = CallAudioRoute.HEADSET;

    private AudioManager audioManager;
    private PowerManager powerManager;
    private PowerManager.WakeLock proximityWakeLock;
    private PowerManager.WakeLock partialWakeLock;
    private AudioManager.OnAudioFocusChangeListener focusListener;
    private AudioFocusRequest audioFocusRequest;
    private AudioDeviceCallback audioDeviceCallback;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private Runnable pendingRouteSync;
    private boolean callActive = false;
    private boolean callIsVideo = false;
    private boolean scoStarted = false;
    private final CallAudioRoute route = new CallAudioRoute();
    private final Runnable refreshDevices = this::refreshAudioDevices;
    // Live instance so notification shade actions (Speaker / Mute / Hang up)
    // can drive hardware audio routing immediately and notify the WebView.
    static volatile CallAudioPlugin instance;

    @Override
    public void load() {
        instance = this;
        Context context = getContext();
        audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        powerManager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        // No-op listener: the OS call volume/mode is what matters here.
        focusListener = focusChange -> { };
        registerDeviceCallback();
    }

    static void dispatchNotificationAction(Context context, String action) {
        CallAudioPlugin plugin = instance;
        if (plugin == null || !plugin.callActive) {
            if ("end".equals(action)) {
                CallForegroundService.stop(context);
            }
            return;
        }
        plugin.mainHandler.post(() -> {
            if (!plugin.callActive) {
                if ("end".equals(action)) {
                    CallForegroundService.stop(context);
                }
                return;
            }
            if ("end".equals(action) && !plugin.hasListeners("callNotificationAction")) {
                plugin.cleanupAudioState();
                return;
            }
            JSObject data = new JSObject();
            data.put("action", action);
            plugin.notifyListeners("callNotificationAction", data);
        });
    }

    static void toggleRouteFromNotification(Context context) {
        CallAudioPlugin plugin = instance;
        if (plugin == null || !plugin.callActive) return;
        plugin.mainHandler.post(() -> {
            if (!plugin.callActive || plugin.audioManager == null) return;
            String headsetType = plugin.detectConnectedHeadsetType();
            String nextRoute = CallAudioRoute.nextRoute(plugin.route.mode(), headsetType);
            plugin.route.select(nextRoute, headsetType);
            plugin.applySelectedRoute();
            plugin.notifyListeners("audioRoutesChanged", plugin.buildAudioStatePayload());
        });
    }

    private void runOnMainThread(Runnable task) {
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(task);
        } else {
            mainHandler.post(task);
        }
    }

    private void cancelPendingRouteSync() {
        if (pendingRouteSync != null) {
            mainHandler.removeCallbacks(pendingRouteSync);
            pendingRouteSync = null;
        }
    }

    private void scheduleRouteSync() {
        cancelPendingRouteSync();
        pendingRouteSync = () -> {
            pendingRouteSync = null;
            if (callActive && audioManager != null) {
                route.devicesChanged(detectConnectedHeadsetType());
                applySelectedRoute();
                notifyListeners("audioRoutesChanged", buildAudioStatePayload());
            }
        };
        mainHandler.postDelayed(pendingRouteSync, ROUTE_RESYNC_DELAY_MS);
    }

    private void registerDeviceCallback() {
        if (audioManager == null || audioDeviceCallback != null) return;
        audioDeviceCallback = new AudioDeviceCallback() {
            @Override
            public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
                handleAudioDevicesChanged();
            }

            @Override
            public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
                handleAudioDevicesChanged();
            }
        };
        audioManager.registerAudioDeviceCallback(audioDeviceCallback, mainHandler);
    }

    private void unregisterDeviceCallback() {
        if (audioManager != null && audioDeviceCallback != null) {
            try {
                audioManager.unregisterAudioDeviceCallback(audioDeviceCallback);
            } catch (Exception ignored) { }
            audioDeviceCallback = null;
        }
    }

    private void handleAudioDevicesChanged() {
        if (audioManager == null) return;
        refreshAudioDevices();
        // Some devices announce the output before the communication profile.
        mainHandler.removeCallbacks(refreshDevices);
        if (callActive) mainHandler.postDelayed(refreshDevices, ROUTE_RESYNC_DELAY_MS);
    }

    private void refreshAudioDevices() {
        if (callActive) {
            if (route.devicesChanged(detectConnectedHeadsetType())) {
                applySelectedRoute();
            } else {
                syncNotificationRoute();
            }
        }
        notifyListeners("audioRoutesChanged", buildAudioStatePayload());
    }

    private void syncNotificationRoute() {
        String headsetType = detectConnectedHeadsetType();
        CallForegroundService.updateAudioRoute(
            route.mode(),
            headsetType != null,
            headsetType != null ? headsetType : ""
        );
    }

    private String normalizeRoute(String mode) {
        if (ROUTE_EAR.equalsIgnoreCase(mode)) return ROUTE_EAR;
        if (ROUTE_HEADSET.equalsIgnoreCase(mode)) return ROUTE_HEADSET;
        return ROUTE_LOUD;
    }

    private String resolveRequestedRoute(PluginCall call, String fallback) {
        String mode = call.getString("mode");
        if (mode != null && !mode.isEmpty()) {
            return normalizeRoute(mode);
        }
        Boolean speaker = call.getBoolean("speaker");
        if (speaker != null) return speaker ? ROUTE_LOUD : ROUTE_EAR;
        Boolean enabled = call.getBoolean("enabled");
        if (enabled != null) return enabled ? ROUTE_LOUD : ROUTE_EAR;
        return fallback;
    }

    private boolean isBluetoothHeadsetDevice(AudioDeviceInfo device) {
        int type = device.getType();
        if (type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) return true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && type == AudioDeviceInfo.TYPE_HEARING_AID) {
            return true;
        }
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && type == AudioDeviceInfo.TYPE_BLE_HEADSET;
    }

    private boolean isWiredHeadsetDevice(AudioDeviceInfo device) {
        int type = device.getType();
        if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES) {
            return true;
        }
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && type == AudioDeviceInfo.TYPE_USB_HEADSET;
    }

    private String detectConnectedHeadsetType() {
        if (audioManager == null) return null;
        try {
            return findConnectedHeadsetType();
        } catch (RuntimeException unavailable) {
            return null;
        }
    }

    private String findConnectedHeadsetType() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            List<AudioDeviceInfo> commDevices = audioManager.getAvailableCommunicationDevices();
            for (AudioDeviceInfo device : commDevices) {
                if (isBluetoothHeadsetDevice(device)) return "bluetooth";
            }
            for (AudioDeviceInfo device : commDevices) {
                if (isWiredHeadsetDevice(device)) return "wired";
            }
        }
        AudioDeviceInfo[] outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            for (AudioDeviceInfo device : outputs) {
                if (isBluetoothHeadsetDevice(device)) return "bluetooth";
            }
        }
        // Headphones without a mic can be present only in the output list.
        for (AudioDeviceInfo device : outputs) {
            if (isWiredHeadsetDevice(device)) return "wired";
        }
        return null;
    }

    private AudioDeviceInfo findCommunicationDeviceByType(int targetType) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || audioManager == null) return null;
        List<AudioDeviceInfo> devices = audioManager.getAvailableCommunicationDevices();
        for (AudioDeviceInfo device : devices) {
            if (device.getType() == targetType) return device;
        }
        return null;
    }

    private AudioDeviceInfo findHeadsetCommunicationDevice() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || audioManager == null) return null;
        List<AudioDeviceInfo> devices = audioManager.getAvailableCommunicationDevices();
        for (AudioDeviceInfo device : devices) {
            if (isBluetoothHeadsetDevice(device)) return device;
        }
        for (AudioDeviceInfo device : devices) {
            if (isWiredHeadsetDevice(device)) return device;
        }
        return null;
    }

    private void stopBluetoothScoIfNeeded() {
        if (audioManager == null || !scoStarted) return;
        try {
            audioManager.stopBluetoothSco();
            audioManager.setBluetoothScoOn(false);
        } catch (Exception ignored) { }
        scoStarted = false;
    }

    private void requestCallAudioFocus() {
        abandonCallAudioFocus();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
            audioFocusRequest = new AudioFocusRequest.Builder(
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE
            )
                .setAudioAttributes(attributes)
                .setOnAudioFocusChangeListener(focusListener)
                .build();
            audioManager.requestAudioFocus(audioFocusRequest);
        } else {
            audioManager.requestAudioFocus(
                focusListener,
                AudioManager.STREAM_VOICE_CALL,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE
            );
        }
    }

    private void abandonCallAudioFocus() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (audioFocusRequest != null) {
                audioManager.abandonAudioFocusRequest(audioFocusRequest);
                audioFocusRequest = null;
            }
        } else {
            audioManager.abandonAudioFocus(focusListener);
        }
    }

    private void applySelectedRoute() {
        try {
            applyAudioRoute(route.mode());
        } catch (RuntimeException unavailable) {
            // A device can leave between discovery and setCommunicationDevice.
            // Keep the call alive and do not leave a failed headset selected.
            if (ROUTE_HEADSET.equals(route.mode())) {
                route.fallback();
                try { applyAudioRoute(route.mode()); } catch (RuntimeException ignored) { }
            }
        }
        updateProximityLock();
        if (callActive) syncNotificationRoute();
    }

    private void applyAudioRoute(String effectiveRoute) {
        audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AudioDeviceInfo targetDevice = null;
            if (ROUTE_LOUD.equals(effectiveRoute)) {
                targetDevice = findCommunicationDeviceByType(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER);
            } else if (ROUTE_HEADSET.equals(effectiveRoute)) {
                targetDevice = findHeadsetCommunicationDevice();
            } else {
                targetDevice = findCommunicationDeviceByType(AudioDeviceInfo.TYPE_BUILTIN_EARPIECE);
            }

            if (targetDevice != null && audioManager.setCommunicationDevice(targetDevice)) {
                return;
            }
            if (ROUTE_HEADSET.equals(effectiveRoute)) {
                audioManager.clearCommunicationDevice();
                if ("wired".equals(detectConnectedHeadsetType())) {
                    audioManager.setSpeakerphoneOn(false);
                    return;
                }
                route.fallback();
                applyAudioRoute(route.mode());
                return;
            }

            if (ROUTE_LOUD.equals(effectiveRoute)) {
                audioManager.clearCommunicationDevice();
                audioManager.setSpeakerphoneOn(true);
            } else {
                audioManager.clearCommunicationDevice();
                audioManager.setSpeakerphoneOn(false);
            }
            return;
        }

        if (ROUTE_LOUD.equals(effectiveRoute)) {
            stopBluetoothScoIfNeeded();
            audioManager.setSpeakerphoneOn(true);
        } else if (ROUTE_HEADSET.equals(effectiveRoute)) {
            audioManager.setSpeakerphoneOn(false);
            if ("bluetooth".equals(detectConnectedHeadsetType())) {
                if (!scoStarted) {
                    audioManager.startBluetoothSco();
                    scoStarted = true;
                }
                audioManager.setBluetoothScoOn(true);
            } else {
                stopBluetoothScoIfNeeded();
            }
        } else {
            stopBluetoothScoIfNeeded();
            audioManager.setSpeakerphoneOn(false);
        }
    }

    private void updateProximityLock() {
        boolean shouldHold = callActive && ROUTE_EAR.equals(route.mode());
        if (!shouldHold) {
            releaseProximityLock();
            return;
        }
        if (powerManager == null) return;
        try {
            if (proximityWakeLock == null
                && powerManager.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) {
                proximityWakeLock = powerManager.newWakeLock(
                    PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK,
                    "jdlxchat:CallProximity"
                );
                proximityWakeLock.setReferenceCounted(false);
            }
            if (proximityWakeLock != null && !proximityWakeLock.isHeld()) {
                proximityWakeLock.acquire();
            }
        } catch (Exception ignored) {
            // Devices without a proximity sensor or restricted power states skip cleanly.
        }
    }

    private void releaseProximityLock() {
        if (proximityWakeLock != null && proximityWakeLock.isHeld()) {
            try {
                proximityWakeLock.release();
            } catch (Exception ignored) { }
        }
    }

    // Partial wakelock for the whole call (every audio route): without it the
    // CPU suspends as soon as the screen locks or the app is backgrounded in
    // loudspeaker/video mode, the WebView's WebRTC threads stall, and the peer
    // hears the call cut. Timed acquire so a JS-side death can never leak the
    // lock forever (the backend also retires active rows after four hours).
    private void acquirePartialWakeLock() {
        if (powerManager == null) return;
        try {
            if (partialWakeLock == null) {
                partialWakeLock = powerManager.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "jdlxchat:CallActive"
                );
                partialWakeLock.setReferenceCounted(false);
            }
            if (!partialWakeLock.isHeld()) {
                partialWakeLock.acquire(4L * 60L * 60L * 1000L);
            }
        } catch (Exception ignored) {
            // Restricted device: the foreground service still protects the call.
        }
    }

    private void releasePartialWakeLock() {
        if (partialWakeLock != null && partialWakeLock.isHeld()) {
            try {
                partialWakeLock.release();
            } catch (Exception ignored) { }
        }
    }

    private void setVolumeStream(int streamType) {
        Activity activity = getActivity();
        if (activity != null) {
            activity.setVolumeControlStream(streamType);
        }
    }

    private JSObject buildAudioStatePayload() {
        String headsetType = detectConnectedHeadsetType();
        String activeRoute = route.mode();
        boolean loud = ROUTE_LOUD.equals(activeRoute);
        JSObject ret = new JSObject();
        ret.put("mode", activeRoute);
        ret.put("routeManaged", callActive);
        ret.put("enabled", loud);
        ret.put("speakerOn", loud);
        ret.put("hasHeadset", headsetType != null);
        ret.put("headsetType", headsetType != null ? headsetType : "");
        return ret;
    }

    @PluginMethod
    public void getAudioRoutes(PluginCall call) {
        runOnMainThread(() -> call.resolve(buildAudioStatePayload()));
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (audioManager == null) {
            call.reject("Audio manager unavailable");
            return;
        }
        boolean isVideo = Boolean.TRUE.equals(call.getBoolean("video", false));
        String requested = resolveRequestedRoute(call, ROUTE_LOUD);
        boolean manual = Boolean.TRUE.equals(call.getBoolean("manual", false));
        String peerName = call.getString("peerName");
        String peerAvatar = call.getString("peerAvatar");
        Boolean muted = call.getBoolean("muted");
        String callState = call.getString("callState");
        Boolean isGroup = call.getBoolean("isGroup");
        long connectedAtMs = call.getData() != null ? call.getData().optLong("connectedAt", 0L) : 0L;

        runOnMainThread(() -> {
            try {
                requestCallAudioFocus();
                String headsetType = detectConnectedHeadsetType();
                route.start(isVideo, requested, manual, headsetType);
                callActive = true;
                setVolumeStream(AudioManager.STREAM_VOICE_CALL);
                applySelectedRoute();
                // Keep the process alive in the background for the whole call
                // (Home button, app switch, screen lock). Both are
                // best-effort: a refusal degrades to the previous behaviour.
                acquirePartialWakeLock();
                String activeHeadset = detectConnectedHeadsetType();
                callIsVideo = CallForegroundService.start(
                    getContext(),
                    isVideo,
                    peerName,
                    muted,
                    callState,
                    isGroup,
                    connectedAtMs,
                    route.mode(),
                    activeHeadset != null,
                    activeHeadset != null ? activeHeadset : "",
                    peerAvatar
                ) && isVideo;
                // WebView WebRTC audio startup can reset the route right after
                // start(); re-assert once so the chosen route sticks.
                scheduleRouteSync();
                call.resolve(buildAudioStatePayload());
            } catch (Exception e) {
                call.reject("Failed to start call audio: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void updateCallNotification(PluginCall call) {
        String peerName = call.getString("peerName");
        String peerAvatar = call.getString("peerAvatar");
        Boolean isVideo = call.getBoolean("isVideo");
        Boolean isGroup = call.getBoolean("isGroup");
        Boolean muted = call.getBoolean("muted");
        String callState = call.getString("callState");
        long connectedAtMs = call.getData() != null ? call.getData().optLong("connectedAt", 0L) : 0L;

        runOnMainThread(() -> {
            String activeRoute = null;
            Boolean hasHeadset = null;
            String headsetType = null;
            if (callActive) {
                String detected = detectConnectedHeadsetType();
                activeRoute = route.mode();
                hasHeadset = detected != null;
                headsetType = detected != null ? detected : "";
            }
            if (callActive && Boolean.TRUE.equals(isVideo) && !callIsVideo) {
                // Turning the camera on during a group voice call must re-invoke
                // startForeground with microphone|camera on Android 14+.
                callIsVideo = CallForegroundService.start(
                    getContext(),
                    true,
                    peerName,
                    muted,
                    callState,
                    isGroup,
                    connectedAtMs,
                    activeRoute,
                    hasHeadset,
                    headsetType,
                    peerAvatar
                );
            } else {
                CallForegroundService.updateMetadata(
                    peerName,
                    isVideo,
                    isGroup,
                    muted,
                    callState,
                    connectedAtMs,
                    activeRoute,
                    hasHeadset,
                    headsetType,
                    peerAvatar
                );
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setSpeakerMode(PluginCall call) {
        updateSpeakerRoute(call);
    }

    @PluginMethod
    public void setSpeakerphoneOn(PluginCall call) {
        updateSpeakerRoute(call);
    }

    private void updateSpeakerRoute(PluginCall call) {
        if (audioManager == null) {
            call.reject("Audio manager unavailable");
            return;
        }
        runOnMainThread(() -> {
            try {
                if (Boolean.TRUE.equals(call.getBoolean("reassert", false))) {
                    // Playback may have started before the JS route state caught up.
                    if (callActive) route.devicesChanged(detectConnectedHeadsetType());
                } else {
                    route.select(resolveRequestedRoute(call, route.mode()), detectConnectedHeadsetType());
                }
                if (callActive) applySelectedRoute();
                JSObject state = buildAudioStatePayload();
                call.resolve(state);
                if (callActive) notifyListeners("audioRoutesChanged", state);
            } catch (Exception e) {
                call.reject("Failed to switch audio route: " + e.getMessage());
            }
        });
    }

    private void cleanupAudioState() {
        cancelPendingRouteSync();
        mainHandler.removeCallbacks(refreshDevices);
        callActive = false;
        callIsVideo = false;
        route.start(false, ROUTE_LOUD, false, null);
        releaseProximityLock();
        releasePartialWakeLock();
        CallForegroundService.stop(getContext());
        stopBluetoothScoIfNeeded();
        if (audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try { audioManager.clearCommunicationDevice(); } catch (Exception ignored) {}
        }
        try { audioManager.setSpeakerphoneOn(false); } catch (Exception ignored) {}
        try { audioManager.setMode(AudioManager.MODE_NORMAL); } catch (Exception ignored) {}
        try { abandonCallAudioFocus(); } catch (Exception ignored) {}
        try { setVolumeStream(AudioManager.USE_DEFAULT_STREAM_TYPE); } catch (Exception ignored) {}
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (audioManager == null) {
            call.reject("Audio manager unavailable");
            return;
        }
        runOnMainThread(() -> {
            try {
                cleanupAudioState();
                call.resolve(new JSObject());
            } catch (Exception e) {
                call.reject("Failed to stop call audio: " + e.getMessage());
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        try {
            unregisterDeviceCallback();
            cleanupAudioState();
        } catch (Exception ignored) {
            // Activity teardown: nothing actionable.
        }
        super.handleOnDestroy();
    }
}
