package in.jdlxmobile.chat;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;

/**
 * Coordinates runtime Android permissions (Contacts, Mic, Camera, Notifications,
 * and media-audio access when the in-app audio picker is opened)
 * from a single place on app open and from the in-app Permissions/Contacts UI.
 */
@CapacitorPlugin(
    name = "AppPermissions",
    permissions = {
        @Permission(strings = { Manifest.permission.READ_CONTACTS }, alias = AppPermissionsPlugin.ALIAS_CONTACTS),
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = AppPermissionsPlugin.ALIAS_MICROPHONE),
        @Permission(strings = { Manifest.permission.CAMERA }, alias = AppPermissionsPlugin.ALIAS_CAMERA),
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = AppPermissionsPlugin.ALIAS_NOTIFICATIONS),
        @Permission(strings = { Manifest.permission.READ_MEDIA_AUDIO }, alias = AppPermissionsPlugin.ALIAS_MEDIA_AUDIO)
    }
)
public class AppPermissionsPlugin extends Plugin {

    static final String ALIAS_CONTACTS = "contacts";
    static final String ALIAS_MICROPHONE = "microphone";
    static final String ALIAS_CAMERA = "camera";
    static final String ALIAS_NOTIFICATIONS = "notifications";
    static final String ALIAS_MEDIA_AUDIO = "mediaAudio";

    private static final String PREFS_NAME = "jdlx_app_permissions";
    private static final String KEY_ASKED_PREFIX = "asked_";
    private static final String KEY_FULL_SCREEN_SETUP = "full_screen_setup_completed";
    private static final String KEY_FULL_SCREEN_TRACKED = "full_screen_setup_tracked";

    private static final String[] STARTUP_ALIASES = new String[] {
        ALIAS_CONTACTS,
        ALIAS_MICROPHONE,
        ALIAS_CAMERA,
        ALIAS_NOTIFICATIONS
    };

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    static boolean hasPriorAskedPermission(SharedPreferences sp) {
        if (sp == null) return false;
        for (String alias : STARTUP_ALIASES) {
            if (sp.getBoolean(KEY_ASKED_PREFIX + alias, false)) {
                return true;
            }
        }
        return false;
    }

    static boolean resolveFullScreenSetupCompleted(
        boolean previouslyCompleted,
        boolean currentlyAllowed,
        boolean isLegacyUpgrade
    ) {
        return previouslyCompleted || currentlyAllowed || isLegacyUpgrade;
    }

    private static boolean isInPlacePackageUpgrade(Context context) {
        if (context == null) return false;
        try {
            PackageManager pm = context.getPackageManager();
            if (pm == null) return false;
            PackageInfo info;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                info = pm.getPackageInfo(context.getPackageName(), PackageManager.PackageInfoFlags.of(0));
            } else {
                info = pm.getPackageInfo(context.getPackageName(), 0);
            }
            return info != null && (info.lastUpdateTime - info.firstInstallTime) > 5_000L;
        } catch (Exception ignored) {
            return false;
        }
    }

    static boolean syncFullScreenSetupState(Context context, boolean currentlyAllowed, boolean allowLegacyUpgradeCheck) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            return currentlyAllowed;
        }
        SharedPreferences sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean completed = sp.getBoolean(KEY_FULL_SCREEN_SETUP, false);
        boolean tracked = sp.getBoolean(KEY_FULL_SCREEN_TRACKED, false);
        boolean legacyUpgrade = allowLegacyUpgradeCheck
            && !tracked
            && !completed
            && isInPlacePackageUpgrade(context)
            && hasPriorAskedPermission(sp);
        boolean resolved = resolveFullScreenSetupCompleted(completed, currentlyAllowed, legacyUpgrade);
        if ((resolved && !completed) || !tracked) {
            SharedPreferences.Editor editor = sp.edit();
            if (resolved && !completed) {
                editor.putBoolean(KEY_FULL_SCREEN_SETUP, true);
            }
            if (!tracked) {
                editor.putBoolean(KEY_FULL_SCREEN_TRACKED, true);
            }
            editor.apply();
        }
        return resolved;
    }

    static void recordFullScreenSetupIfAllowed(Context context, boolean currentlyAllowed) {
        if (context == null || !currentlyAllowed || Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            return;
        }
        SharedPreferences sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!sp.getBoolean(KEY_FULL_SCREEN_SETUP, false) || !sp.getBoolean(KEY_FULL_SCREEN_TRACKED, false)) {
            sp.edit()
                .putBoolean(KEY_FULL_SCREEN_SETUP, true)
                .putBoolean(KEY_FULL_SCREEN_TRACKED, true)
                .apply();
        }
    }

    @Override
    public void load() {
        super.load();
        boolean allowed = CallNotificationHelper.canUseFullScreenIntent(getContext());
        syncFullScreenSetupState(getContext(), allowed, true);
    }

    private String resolveAliasState(String alias) {
        if (ALIAS_MEDIA_AUDIO.equals(alias) && (BuildConfig.JDLX_PLAY || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU)) {
            // READ_MEDIA_AUDIO does not exist before Android 13; device audio
            // files reach the picker through SAF per-file grants instead.
            return "unsupported";
        }
        if (ALIAS_NOTIFICATIONS.equals(alias) && Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return NotificationManagerCompat.from(getContext()).areNotificationsEnabled() ? "granted" : "denied";
        }
        PermissionState state = getPermissionState(alias);
        return state == null ? "prompt" : state.toString();
    }

    private boolean isAliasGranted(String alias) {
        if (ALIAS_MEDIA_AUDIO.equals(alias) && (BuildConfig.JDLX_PLAY || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU)) {
            return false;
        }
        if (ALIAS_NOTIFICATIONS.equals(alias) && Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
        }
        return getPermissionState(alias) == PermissionState.GRANTED;
    }

    static boolean canRequestAtStartup(String alias, int sdk, boolean force) {
        if (ALIAS_NOTIFICATIONS.equals(alias)) return sdk >= Build.VERSION_CODES.TIRAMISU;
        // The WebView requests capture access when a voice note or call starts.
        // Keep all four aliases above for the legacy setup history check.
        // Contact discovery also needs an explicit per-account upload choice.
        return force && !ALIAS_CONTACTS.equals(alias);
    }

    private JSObject buildStatus() {
        JSObject result = new JSObject();
        result.put(ALIAS_CONTACTS, resolveAliasState(ALIAS_CONTACTS));
        result.put(ALIAS_MICROPHONE, resolveAliasState(ALIAS_MICROPHONE));
        result.put(ALIAS_CAMERA, resolveAliasState(ALIAS_CAMERA));
        result.put(ALIAS_NOTIFICATIONS, resolveAliasState(ALIAS_NOTIFICATIONS));
        result.put(ALIAS_MEDIA_AUDIO, resolveAliasState(ALIAS_MEDIA_AUDIO));
        boolean allowed = CallNotificationHelper.canUseFullScreenIntent(getContext());
        result.put("fullScreenIntent", allowed);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            // Remember completed setup across APK updates. A later revocation
            // still takes effect immediately in CallNotificationHelper.
            boolean setupCompleted = syncFullScreenSetupState(getContext(), allowed, false);
            result.put("fullScreenSetupCompleted", setupCompleted);
        }
        return result;
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void requestStartupPermissions(PluginCall call) {
        boolean force = Boolean.TRUE.equals(call.getBoolean("force", false));
        SharedPreferences sp = prefs();
        List<String> toRequest = new ArrayList<>();

        for (String alias : STARTUP_ALIASES) {
            if (!canRequestAtStartup(alias, Build.VERSION.SDK_INT, force)) continue;
            if (isAliasGranted(alias)) continue;
            if (force || !sp.getBoolean(KEY_ASKED_PREFIX + alias, false)) {
                toRequest.add(alias);
            }
        }

        if (toRequest.isEmpty()) {
            call.resolve(buildStatus());
            return;
        }

        SharedPreferences.Editor editor = sp.edit();
        for (String alias : toRequest) {
            editor.putBoolean(KEY_ASKED_PREFIX + alias, true);
        }
        editor.apply();

        requestPermissionForAliases(
            toRequest.toArray(new String[0]),
            call,
            "permissionsCallback"
        );
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        String alias = call.getString("alias", "");
        if (!ALIAS_CONTACTS.equals(alias)
            && !ALIAS_MICROPHONE.equals(alias)
            && !ALIAS_CAMERA.equals(alias)
            && !ALIAS_NOTIFICATIONS.equals(alias)
            && !ALIAS_MEDIA_AUDIO.equals(alias)) {
            call.reject("Unsupported permission alias: " + alias);
            return;
        }

        if (isAliasGranted(alias)
            || (ALIAS_MEDIA_AUDIO.equals(alias) && (BuildConfig.JDLX_PLAY || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU))
            || (ALIAS_NOTIFICATIONS.equals(alias) && Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU)) {
            call.resolve(buildStatus());
            return;
        }

        prefs().edit().putBoolean(KEY_ASKED_PREFIX + alias, true).apply();
        requestPermissionForAlias(alias, call, "permissionsCallback");
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context is unavailable");
            return;
        }
        try {
            Intent intent = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + context.getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            call.resolve();
        } catch (Throwable failed) {
            // Settings shortcut is best-effort: reject the call (JS already
            // handles rejection) instead of letting the failure escape.
            try {
                call.reject("Could not open app settings: " + failed.getMessage());
            } catch (Throwable ignored) {
                // Bridge already gone.
            }
        }
    }
}
