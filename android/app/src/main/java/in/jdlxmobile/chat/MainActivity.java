package in.jdlxmobile.chat;

import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebView;
import android.widget.Toast;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        NativeCrashReporter.install(this);
        registerPlugin(ScreenProtectionPlugin.class);
        registerPlugin(CallAudioPlugin.class);
        registerPlugin(CallBridgePlugin.class);
        registerPlugin(AppPermissionsPlugin.class);
        registerPlugin(ContactsPlugin.class);
        registerPlugin(FileDownloadPlugin.class);
        registerPlugin(StartAdsPlugin.class);
        registerPlugin(ShareIntentPlugin.class);
        super.onCreate(savedInstanceState);
        if (isCallDeepLink(getIntent())) {
            // Answering from the lock-screen call UI must show the call screen
            // immediately, without waiting for the user to unlock the device.
            applyCallLockScreenMode(true);
        }
        CallNotificationHelper.ensureDefaultChatChannel(this);
        configureWebViewDownloads();
        configureKeyboardInsets();
        dismissCallNotification(getIntent());
        ShareIntentPlugin.captureIntent(this, getIntent());
    }

    private void configureKeyboardInsets() {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null || !(webView.getParent() instanceof View)) return;
        Window window = getWindow();
        if (window == null) return;
        SystemBarsKeyboardFix.install(window.getDecorView(), (View) webView.getParent());
    }

    private void configureWebViewDownloads() {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        // App-like fixed layout inside the APK: no pinch or double-tap page
        // zoom (web/desktop builds keep their normal zoom behavior).
        try {
            webView.getSettings().setSupportZoom(false);
            webView.getSettings().setBuiltInZoomControls(false);
            webView.getSettings().setDisplayZoomControls(false);
            // Allow direct playback when tapping a track in JDLX Vibe (including
            // YouTube IFrame embeds whose API resolves asynchronously after the tap).
            webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
        } catch (Exception ignored) {
            /* zoom settings are best-effort */
        }
        // Enable first- and third-party HttpOnly cookies so the WebView persists
        // the chat_refresh_token cookie across app restarts without localStorage.
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);
        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (url == null || (!url.startsWith("http://") && !url.startsWith("https://"))) {
                return;
            }
            try {
                String savedName = FileDownloadPlugin.enqueueUrlDownload(
                    this, url, null, mimetype, userAgent, contentDisposition
                );
                Toast.makeText(this, "Downloading " + savedName, Toast.LENGTH_SHORT).show();
            } catch (Throwable e) {
                Toast.makeText(this, "Could not start download", Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    public void onNewIntent(Intent intent) {
        setIntent(intent);
        super.onNewIntent(intent);
        if (isCallDeepLink(intent)) {
            // The native call screen launched us over the keyguard; keep the
            // call UI visible on the lock screen while it connects.
            applyCallLockScreenMode(true);
        }
        dismissCallNotification(intent);
        ShareIntentPlugin.captureIntent(this, intent);
    }

    private static boolean isCallDeepLink(Intent intent) {
        if (intent == null) return false;
        Uri data = intent.getData();
        return data != null
            && "jdlxchat".equals(data.getScheme())
            && "call".equals(data.getHost());
    }

    /**
     * Keeps the WebView call UI above the keyguard after answering from the
     * lock-screen incoming-call screen, so the call connects without the user
     * having to unlock first. Released by JS (CallBridge.setCallLockScreenMode)
     * once the call ends so the app does not stay exposed over the lock screen.
     */
    public void setCallLockScreenMode(boolean enabled) {
        if (isFinishing() || isDestroyed()) return;
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            applyCallLockScreenMode(enabled);
        });
    }

    private void applyCallLockScreenMode(boolean enabled) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(enabled);
            setTurnScreenOn(enabled);
            return;
        }
        Window window = getWindow();
        if (window == null) return;
        if (enabled) {
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            );
        } else {
            window.clearFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            );
        }
    }

    /** Answering/declining via the notification opens this activity directly. */
    private void dismissCallNotification(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data == null || !"jdlxchat".equals(data.getScheme())) return;
        if ("room".equals(data.getHost())) {
            String path = data.getPath();
            String roomId = path != null ? path.replaceFirst("^/+", "") : "";
            ChatNotificationHelper.cancelForRoom(this, roomId);
            return;
        }
        if ("reconnect".equals(data.getHost())) {
            String path = data.getPath();
            String roomId = path != null ? path.replaceFirst("^/+", "") : "";
            ReconnectNotificationHelper.cancelForRoom(this, roomId);
            return;
        }
        if ("capsule".equals(data.getHost())) {
            String path = data.getPath();
            String roomId = path != null ? path.replaceFirst("^/+", "") : "";
            ReconnectNotificationHelper.cancelCapsuleForRoom(this, roomId);
            return;
        }
        if (!"call".equals(data.getHost())) return;
        CallNotificationHelper.cancel(this);
        Intent dismiss = new Intent(CallNotificationHelper.ACTION_DISMISS);
        dismiss.setPackage(getPackageName());
        sendBroadcast(dismiss);
    }

    /**
     * System PiP (floating call outside the app): when the user leaves via
     * Home/recents during an active call, shrink into PiP so the call window
     * floats over other apps. On Android 12+ the auto-enter PiP params set by
     * CallBridgePlugin.syncCallPip handle the gesture case; this manual entry
     * covers the Home button and pre-12 devices. In-app minimized call state
     * is synced back by JS via the pipModeChanged event.
     */
    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && CallBridgePlugin.isPipCallActive()
                && !isInPictureInPictureMode()) {
            try {
                enterPictureInPictureMode(CallBridgePlugin.buildCallPipParams(this));
            } catch (Exception ignored) {
                /* PiP unavailable (OEM policy): the in-app call simply continues */
            }
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        try {
            CallBridgePlugin plugin = CallBridgePlugin.instance;
            if (plugin != null) {
                plugin.publishPipModeChanged(isInPictureInPictureMode);
            }
        } catch (Exception ignored) {
            /* JS sync is best-effort; native PiP itself already happened */
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        AppVisibility.setForeground(true);
        AppPermissionsPlugin.recordFullScreenSetupIfAllowed(
            this,
            CallNotificationHelper.canUseFullScreenIntent(this)
        );
    }

    @Override
    public void onPause() {
        AppVisibility.setForeground(false);
        try {
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {
            /* ignore cookie flush error */
        }
        super.onPause();
    }
}
