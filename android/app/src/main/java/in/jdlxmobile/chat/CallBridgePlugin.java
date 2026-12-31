package in.jdlxmobile.chat;

import android.app.Activity;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ResolveInfo;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Rational;

import androidx.core.content.ContextCompat;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.CookieManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Small bridge between the WebView session and native call handling.
 *
 * The native decline action can run while the WebView is dead, so it needs the
 * current chat token and API base stored natively. The token is refreshed by
 * the app whenever the session changes.
 */
@CapacitorPlugin(name = "CallBridge")
public class CallBridgePlugin extends Plugin {

    // ── System PiP (floating video call outside the app) ────────────────────
    // JS keeps these in sync via syncCallPip while a call is on screen;
    // MainActivity reads them in onUserLeaveHint to enter PiP when the user
    // leaves the app (Home / recents) mid-call. Video calls only — see
    // shouldArmSystemPip; voice calls rely on the ongoing-call notification.
    static volatile boolean pipCallActive = false;
    static volatile boolean pipIsVideo = false;
    static volatile boolean pipMuted = false;

    static final String ACTION_PIP_TOGGLE_MUTE = "in.jdlxmobile.chat.PIP_TOGGLE_MUTE";
    static final String ACTION_PIP_END_CALL = "in.jdlxmobile.chat.PIP_END_CALL";

    private BroadcastReceiver pipActionReceiver;
    private boolean pipReceiverRegistered = false;

    // Live instance for MainActivity's PiP-mode forwarding (Capacitor 8 has
    // no stable PluginHandle accessor for this from the activity side).
    static volatile CallBridgePlugin instance;

    public static boolean isPipCallActive() {
        return pipCallActive;
    }

    /**
     * System PiP (the floating window outside the app) is video-only. A voice
     * call that leaves the app shows just the ongoing-call notification from
     * the foreground service and keeps running in the background — the PiP
     * window, its actions and the JS PiP surface are all part of the video
     * experience. Gating belongs here as well as in JS so no bundle version
     * can re-arm auto-enter PiP for a voice call.
     */
    static boolean shouldArmSystemPip(boolean active, boolean isVideo) {
        return active && isVideo;
    }

    static boolean shouldDismissCallPipOnEnd(
        boolean wasActive,
        boolean nextActive,
        boolean inPip,
        boolean inVibePip
    ) {
        return wasActive && !nextActive && inPip && !inVibePip;
    }

    static boolean shouldPauseVibeForAction(String action) {
        return Intent.ACTION_SCREEN_OFF.equals(action);
    }

    private void notifyVibeVideoHidden() {
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().triggerWindowJSEvent("jdlx:vibe-video-hidden");
        }
    }

    public static PictureInPictureParams buildCallPipParams(Context context) {
        PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder();
        builder.setAspectRatio(pipIsVideo ? new Rational(9, 16) : new Rational(16, 9));
        builder.setSourceRectHint(null);
        String muteTitle = pipMuted ? "Unmute" : "Mute";
        RemoteAction muteAction = buildPipAction(
            context, ACTION_PIP_TOGGLE_MUTE, muteTitle, android.R.drawable.ic_lock_silent_mode_off, 7101);
        RemoteAction endAction = buildPipAction(
            context, ACTION_PIP_END_CALL, "End call", android.R.drawable.ic_menu_call, 7102);
        builder.setActions(java.util.Arrays.asList(muteAction, endAction));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Auto-enter on the Home gesture (Android 12+); manual entry in
            // MainActivity covers the Home button and pre-12 fallbacks.
            builder.setAutoEnterEnabled(pipCallActive);
            builder.setSeamlessResizeEnabled(true);
        }
        return builder.build();
    }

    private static RemoteAction buildPipAction(Context context, String action, String title, int iconRes, int requestCode) {
        Intent intent = new Intent(action).setPackage(context.getPackageName());
        PendingIntent pendingIntent = PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Icon icon = Icon.createWithResource(context, iconRes);
        return new RemoteAction(icon, title, title, pendingIntent);
    }

    private synchronized void registerPipReceiver() {
        if (pipReceiverRegistered || getContext() == null) return;
        pipActionReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null) return;
                String action = intent.getAction();
                if (shouldPauseVibeForAction(action)) {
                    // A visible PiP can remain started when the screen locks.
                    // Pause only Vibe video, never the call or an audio track.
                    notifyVibeVideoHidden();
                } else if (ACTION_PIP_TOGGLE_MUTE.equals(action)) {
                    publishPipAction("mute");
                } else if (ACTION_PIP_END_CALL.equals(action)) {
                    publishPipAction("end");
                }
            }
        };
        IntentFilter filter = new IntentFilter();
        filter.addAction(ACTION_PIP_TOGGLE_MUTE);
        filter.addAction(ACTION_PIP_END_CALL);
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        try {
            ContextCompat.registerReceiver(
                getContext(), pipActionReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
            pipReceiverRegistered = true;
        } catch (Exception ignored) {
            pipReceiverRegistered = false;
        }
    }

    private synchronized void unregisterPipReceiver() {
        if (!pipReceiverRegistered || pipActionReceiver == null || getContext() == null) return;
        try {
            getContext().unregisterReceiver(pipActionReceiver);
        } catch (Exception ignored) {
            /* already unregistered */
        }
        pipReceiverRegistered = false;
        pipActionReceiver = null;
    }

    public void publishPipModeChanged(boolean inPip) {
        JSObject data = new JSObject();
        data.put("inPip", inPip);
        notifyListeners("pipModeChanged", data);
    }

    private void publishPipAction(String action) {
        JSObject data = new JSObject();
        data.put("action", action);
        notifyListeners("pipAction", data);
    }

    @Override
    public void load() {
        super.load();
        instance = this;
        registerPipReceiver();
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        unregisterPipReceiver();
        super.handleOnDestroy();
    }

    /**
     * JS -> native call state for system PiP. Updates the params the system
     * uses when the user leaves the app mid-call: aspect ratio follows the
     * call type, actions follow the mic state. Safe to call frequently;
     * no-ops below Android 8 (PiP) and when the WebView is gone.
     */
    @PluginMethod
    public void syncCallPip(PluginCall call) {
        boolean wasActive = pipCallActive;
        boolean requestedActive = Boolean.TRUE.equals(call.getBoolean("active", false));
        pipIsVideo = Boolean.TRUE.equals(call.getBoolean("isVideo", false));
        pipMuted = Boolean.TRUE.equals(call.getBoolean("muted", false));
        boolean nextActive = shouldArmSystemPip(requestedActive, pipIsVideo);
        pipCallActive = nextActive;
        Activity activity = getActivity();
        if (activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            activity.runOnUiThread(() -> {
                if (activity instanceof MainActivity) {
                    MainActivity main = (MainActivity) activity;
                    main.refreshPipParams();
                    if (wasActive && !nextActive) {
                        main.dismissCallPipIfActive();
                    }
                }
            });
        }
        call.resolve();
    }

    // System PiP is shared by the activity. Vibe supplies only the visible
    // video rectangle, never a media URL, track metadata or a chat identifier.
    @PluginMethod
    public void syncVibePip(PluginCall call) {
        Activity activity = getActivity();
        if (activity instanceof MainActivity && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            final int left = safeInt(call, "left");
            final int top = safeInt(call, "top");
            final int right = safeInt(call, "right");
            final int bottom = safeInt(call, "bottom");
            activity.runOnUiThread(() -> {
                if (activity.isFinishing() || activity.isDestroyed()) return;
                ((MainActivity) activity).setVibePipSource(left, top, right, bottom);
            });
        }
        call.resolve();
    }

    private static int safeInt(PluginCall call, String key) {
        Integer value = call.getInt(key, 0);
        return value != null ? value : 0;
    }

    @PluginMethod
    public void configure(PluginCall call) {
        String token = call.getString("token", "");
        String apiBaseUrl = call.getString("apiBaseUrl", "");
        Boolean fullScreenCallUi = call.getBoolean("fullScreenCallUi");
        Boolean lockScreenCall = call.getBoolean("lockScreenCall");
        Boolean notificationPreview = call.getBoolean("notificationPreview");
        String chatTheme = call.getString("chatTheme");
        SharedPreferences.Editor editor = CallNotificationHelper.prefs(getContext()).edit();
        editor.putString(CallNotificationHelper.PREF_TOKEN, token == null ? "" : token);
        editor.putString(CallNicknames.PREF_USER, call.getString("userId", ""));
        if (apiBaseUrl != null && !apiBaseUrl.isEmpty()) {
            editor.putString(CallNotificationHelper.PREF_API_BASE, apiBaseUrl);
        }
        if (fullScreenCallUi != null) {
            editor.putBoolean(CallNotificationHelper.PREF_FULLSCREEN_CALL_UI, fullScreenCallUi);
        }
        if (lockScreenCall != null) {
            editor.putBoolean("lockscreen_call_enabled", lockScreenCall);
        }
        if (notificationPreview != null) {
            editor.putBoolean(RoomCryptoKeys.PREF_NOTIFICATION_PREVIEW, notificationPreview);
        }
        if ("light".equals(chatTheme) || "dark".equals(chatTheme)) {
            editor.putString(CallNotificationHelper.PREF_CHAT_THEME, chatTheme);
        }
        editor.apply();
        call.resolve();
    }

    @PluginMethod
    public void setCallNicknames(PluginCall call) {
        try {
            CallNicknames.save(getContext(), call.getString("userId", ""), call.getString("nicknames", "{}"));
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not save call nicknames", e);
        }
    }

    @PluginMethod
    public void setNotificationPreview(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        RoomCryptoKeys.setNotificationPreviewEnabled(getContext(), enabled);
        call.resolve();
    }

    @PluginMethod
    public void setNotificationDisplayNames(PluginCall call) {
        try {
            RoomCryptoKeys.saveDisplayNames(
                getContext(),
                call.getString("userId", ""),
                call.getString("displayNames", "{}")
            );
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not save display names", e);
        }
    }

    @PluginMethod
    public void setRoomCryptoKeys(PluginCall call) {
        try {
            RoomCryptoKeys.saveRoomKeys(
                getContext(),
                call.getString("userId", ""),
                call.getString("roomKeys", "{}")
            );
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not save room crypto keys", e);
        }
    }

    @PluginMethod
    public void setLockedRooms(PluginCall call) {
        try {
            RoomCryptoKeys.saveLockedRooms(
                getContext(),
                call.getString("userId", ""),
                call.getString("lockedRooms", "{}")
            );
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not save locked rooms", e);
        }
    }

    @PluginMethod
    public void setFullScreenCallUi(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        CallNotificationHelper.prefs(getContext())
            .edit()
            .putBoolean(CallNotificationHelper.PREF_FULLSCREEN_CALL_UI, enabled)
            .apply();
        call.resolve();
    }

    @PluginMethod
    public void setCallLockScreenMode(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        android.app.Activity activity = getActivity();
        if (activity instanceof MainActivity) {
            ((MainActivity) activity).setCallLockScreenMode(enabled);
        }
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        SharedPreferences.Editor editor = CallNotificationHelper.prefs(getContext()).edit();
        editor.remove(CallNotificationHelper.PREF_TOKEN);
        editor.remove(CallNicknames.PREF_USER);
        if (!Boolean.TRUE.equals(call.getBoolean("keepNicknameSnapshot", false))) {
            editor.remove(CallNicknames.PREF_DATA);
            editor.remove(RoomCryptoKeys.PREF_DISPLAY_NAMES_DATA);
            editor.remove(RoomCryptoKeys.PREF_ROOM_KEYS_DATA);
            editor.remove(RoomCryptoKeys.PREF_LOCKED_ROOMS_DATA);
        }
        editor.apply();
        call.resolve();
    }

    @PluginMethod
    public void canUseFullScreenIntent(PluginCall call) {
        boolean allowed = CallNotificationHelper.canUseFullScreenIntent(getContext());
        AppPermissionsPlugin.recordFullScreenSetupIfAllowed(getContext(), allowed);
        JSObject result = new JSObject();
        result.put("allowed", allowed);
        call.resolve(result);
    }

    @PluginMethod
    public void openFullScreenIntentSettings(PluginCall call) {
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
        } else {
            intent = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName())
            );
        }
        Activity activity = getActivity();
        try {
            if (activity != null) {
                activity.startActivity(intent);
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
        } catch (Exception ignored) {
            Intent fallback = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName())
            );
            if (activity != null) {
                try {
                    activity.startActivity(fallback);
                } catch (Exception unused) {
                    try {
                        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        getContext().startActivity(fallback);
                    } catch (Exception ignored2) {
                        call.reject("Could not open app settings");
                        return;
                    }
                }
            } else {
                try {
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(fallback);
                } catch (Exception ignored2) {
                    call.reject("Could not open app settings");
                    return;
                }
            }
        }
        call.resolve();
    }

    private static final String KEYSTORE_ALIAS = "jdlx_chat_refresh_aes_key";
    private static final String PREF_REFRESH_TOKEN = "chat_refresh_token_enc";
    private static final String PREFIX_KEYSTORE = "v1:";
    private static final String PREFIX_PLAIN = "raw:";

    private static synchronized SecretKey getOrCreateKeystoreSecretKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEYSTORE_ALIAS)) {
            KeyStore.Entry entry = keyStore.getEntry(KEYSTORE_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        keyGen.init(
            new KeyGenParameterSpec.Builder(
                KEYSTORE_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return keyGen.generateKey();
    }

    private static String encryptRefreshToken(String token) {
        try {
            SecretKey key = getOrCreateKeystoreSecretKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
            return PREFIX_KEYSTORE
                + Base64.encodeToString(iv, Base64.NO_WRAP)
                + ":"
                + Base64.encodeToString(encrypted, Base64.NO_WRAP);
        } catch (Exception ignored) {
            // Fail closed: never persist a long-lived refresh token in plaintext.
            return null;
        }
    }

    private static String decryptRefreshToken(String stored) {
        if (stored == null || stored.isEmpty()) return null;
        if (stored.startsWith(PREFIX_PLAIN)) {
            return stored.substring(PREFIX_PLAIN.length());
        }
        if (stored.startsWith(PREFIX_KEYSTORE)) {
            try {
                String rest = stored.substring(PREFIX_KEYSTORE.length());
                int sep = rest.indexOf(':');
                if (sep <= 0) return null;
                byte[] iv = Base64.decode(rest.substring(0, sep), Base64.NO_WRAP);
                byte[] cipherBytes = Base64.decode(rest.substring(sep + 1), Base64.NO_WRAP);
                SecretKey key = getOrCreateKeystoreSecretKey();
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
                byte[] plain = cipher.doFinal(cipherBytes);
                return new String(plain, StandardCharsets.UTF_8);
            } catch (Exception ignored) {
                return null;
            }
        }
        return stored;
    }

    private static void flushWebViewCookies() {
        try {
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    static final Object NATIVE_REFRESH_LOCK = new Object();

    static String readStoredRefreshToken(android.content.Context context) {
        if (context == null) return null;
        synchronized (NATIVE_REFRESH_LOCK) {
            String stored = CallNotificationHelper.prefs(context).getString(PREF_REFRESH_TOKEN, null);
            return decryptRefreshToken(stored);
        }
    }

    static boolean saveStoredRefreshToken(android.content.Context context, String token) {
        if (context == null || token == null || token.trim().isEmpty()) return false;
        String trimmed = token.trim();
        synchronized (NATIVE_REFRESH_LOCK) {
            for (int attempt = 0; attempt < 2; attempt++) {
                String encoded = encryptRefreshToken(trimmed);
                if (encoded != null && CallNotificationHelper.prefs(context)
                        .edit()
                        .putString(PREF_REFRESH_TOKEN, encoded)
                        .commit()) {
                    return true;
                }
                if (attempt == 0) {
                    try {
                        Thread.sleep(100);
                    } catch (InterruptedException ignored) {
                        Thread.currentThread().interrupt();
                        return false;
                    }
                }
            }
            // The previous value was rotated. Do not let quick replies submit
            // it after the replay grace period if the replacement write failed.
            CallNotificationHelper.prefs(context).edit().remove(PREF_REFRESH_TOKEN).commit();
            return false;
        }
    }

    @PluginMethod
    public void saveRefreshToken(PluginCall call) {
        String token = call.getString("token", "");
        if (token == null || token.trim().isEmpty()) {
            call.reject("Refresh token is empty");
            return;
        }
        boolean saved = saveStoredRefreshToken(getContext(), token);
        // Keep the server-issued HttpOnly cookie durable as a fallback too.
        flushWebViewCookies();
        if (!saved) {
            call.reject("Device secure storage is unavailable");
            return;
        }
        JSObject result = new JSObject();
        result.put("saved", true);
        call.resolve(result);
    }

    @PluginMethod
    public void getRefreshToken(PluginCall call) {
        String stored;
        String token;
        synchronized (NATIVE_REFRESH_LOCK) {
            stored = CallNotificationHelper.prefs(getContext()).getString(PREF_REFRESH_TOKEN, null);
            token = decryptRefreshToken(stored);
        }
        // Distinguish a transient KeyStore decrypt failure from an empty store
        // so JS treats it as transient instead of sending a token-less refresh
        // request that returns 400 and wipes the stored credential.
        if (stored != null && !stored.isEmpty() && token == null) {
            call.reject("Secure storage temporarily unavailable");
            return;
        }
        JSObject result = new JSObject();
        result.put("token", token);
        call.resolve(result);
    }

    @PluginMethod
    public void clearRefreshToken(PluginCall call) {
        synchronized (NATIVE_REFRESH_LOCK) {
            CallNotificationHelper.prefs(getContext())
                .edit()
                .remove(PREF_REFRESH_TOKEN)
                .commit();
            flushWebViewCookies();
        }
        call.resolve();
    }

    @PluginMethod
    public void setActiveRoom(PluginCall call) {
        String roomId = call.getString("roomId", "");
        boolean isTeamUpdates = Boolean.TRUE.equals(call.getBoolean("isTeamUpdates", false));
        AppVisibility.setActiveRoom(roomId, isTeamUpdates);
        call.resolve();
    }

    /**
     * Crash-report handoff to JS: returns sanitized native crash reports
     * saved on-device (see NativeCrashReporter). Always resolves — an
     * empty list on any failure — so the JS flush path can never error.
     */
    @PluginMethod
    public void getPendingCrashReports(PluginCall call) {
        try {
            JSArray reports = new JSArray();
            for (String report : NativeCrashReporter.readPendingReports(getContext())) {
                reports.put(report);
            }
            JSObject ret = new JSObject();
            ret.put("reports", reports);
            call.resolve(ret);
        } catch (Throwable ignored) {
            try {
                JSObject ret = new JSObject();
                ret.put("reports", new JSArray());
                call.resolve(ret);
            } catch (Throwable ignoredAgain) {
                // Bridge is gone; nothing sensible left to do.
            }
        }
    }

    @PluginMethod
    public void clearPendingCrashReports(PluginCall call) {
        try {
            NativeCrashReporter.clearPendingReports(getContext());
        } catch (Throwable ignored) {
            // Clearing is best-effort.
        }
        try {
            call.resolve();
        } catch (Throwable ignored) {
            // Bridge is gone; nothing sensible left to do.
        }
    }

    /**
     * Map apps installed on this device that can open a geo: location, for
     * the chat location picker's chooser. Always resolves (empty list on any
     * failure) so the JS picker can fall back to web maps.
     */
    @PluginMethod
    public void listMapApps(PluginCall call) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0"));
            List<ResolveInfo> resolved = getContext().getPackageManager()
                .queryIntentActivities(intent, 0);
            JSArray apps = new JSArray();
            Set<String> seen = new HashSet<>();
            for (ResolveInfo info : resolved) {
                String pkg = info.activityInfo != null ? info.activityInfo.packageName : null;
                if (pkg == null || pkg.isEmpty() || !seen.add(pkg)) continue;
                String label = "";
                try {
                    CharSequence loaded = info.loadLabel(getContext().getPackageManager());
                    label = loaded != null ? loaded.toString() : "";
                } catch (Throwable ignored) {
                    label = "";
                }
                JSObject app = new JSObject();
                app.put("packageName", pkg);
                app.put("label", label.isEmpty() ? pkg : label);
                apps.put(app);
            }
            JSObject ret = new JSObject();
            ret.put("apps", apps);
            call.resolve(ret);
        } catch (Throwable ignored) {
            try {
                JSObject ret = new JSObject();
                ret.put("apps", new JSArray());
                call.resolve(ret);
            } catch (Throwable ignoredAgain) {
                // Bridge is gone; nothing sensible left to do.
            }
        }
    }

    /**
     * Open a location in a maps app: the specific package the user picked
     * from listMapApps, or the system geo: chooser when no package is given.
     */
    @PluginMethod
    public void openMapApp(PluginCall call) {
        try {
            Double lat = call.getDouble("lat");
            Double lng = call.getDouble("lng");
            if (lat == null || lng == null || !Double.isFinite(lat) || !Double.isFinite(lng)
                    || lat < -90.0 || lat > 90.0 || lng < -180.0 || lng > 180.0) {
                call.reject("Missing coordinates");
                return;
            }
            String label = call.getString("label", "");
            String pkg = call.getString("packageName", "");
            String query = lat + "," + lng;
            if (label != null && !label.isEmpty()) {
                query += "(" + Uri.encode(label) + ")";
            }
            Intent intent = new Intent(
                Intent.ACTION_VIEW,
                Uri.parse("geo:" + lat + "," + lng + "?q=" + query)
            );
            if (pkg != null && !pkg.isEmpty()) {
                intent.setPackage(pkg);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Throwable err) {
            call.reject("Could not open maps app: " + err.getMessage());
        }
    }
}
