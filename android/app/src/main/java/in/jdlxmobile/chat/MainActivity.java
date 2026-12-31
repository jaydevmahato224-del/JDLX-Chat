package in.jdlxmobile.chat;

import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebView;
import android.widget.Toast;
import com.getcapacitor.BridgeActivity;
import java.util.Collections;

public class MainActivity extends BridgeActivity {
    private Rect vibePipSource;
    private boolean inVibePip;
    private int vibePipLayoutSeq;
    private Runnable vibePipRevealFallback;
    private static final int VIBE_PIP_BOUNDS_TOLERANCE_PX = 4;
    private static final long VIBE_PIP_REVEAL_FALLBACK_MS = 350L;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        NativeCrashReporter.install(this);
        filterCallIntent(getIntent());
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
        filterCallIntent(intent);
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

    private void filterCallIntent(Intent intent) {
        // Validate before Capacitor forwards a link to the WebView or the
        // activity changes its lock-screen visibility.
        if (isCallDeepLink(intent) && !CallNotificationHelper.isTrustedCallIntent(this, intent)) {
            intent.setData(null);
        }
    }

    private static boolean isCallDeepLink(Intent intent) {
        if (intent == null) return false;
        Uri data = intent.getData();
        return data != null
            && "jdlxchat".equalsIgnoreCase(data.getScheme())
            && "call".equalsIgnoreCase(data.getHost());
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
        CallNotificationHelper.dismissForCall(this, data.getLastPathSegment());
    }

    // Pure helper for unit tests: keeps sourceRectHint strictly inside the
    // WebView while tolerating small DPR rounding overshoots on full-width video.
    static int[] clampVibePipSourceBounds(
            int left, int top, int right, int bottom,
            int webWidth, int webHeight, int offsetX, int offsetY) {
        if (webWidth <= 0 || webHeight <= 0 || right <= left || bottom <= top) return null;
        if (left < -VIBE_PIP_BOUNDS_TOLERANCE_PX || top < -VIBE_PIP_BOUNDS_TOLERANCE_PX
                || right > webWidth + VIBE_PIP_BOUNDS_TOLERANCE_PX
                || bottom > webHeight + VIBE_PIP_BOUNDS_TOLERANCE_PX) {
            return null;
        }
        int clampedLeft = Math.max(0, left);
        int clampedTop = Math.max(0, top);
        int clampedRight = Math.min(webWidth, right);
        int clampedBottom = Math.min(webHeight, bottom);
        if (clampedRight <= clampedLeft || clampedBottom <= clampedTop) return null;
        return new int[] {
            clampedLeft + offsetX,
            clampedTop + offsetY,
            clampedRight + offsetX,
            clampedBottom + offsetY,
        };
    }

    void setVibePipSource(int left, int top, int right, int bottom) {
        if (isFinishing() || isDestroyed()) return;
        WebView web = getBridge() == null ? null : getBridge().getWebView();
        Rect source = null;
        if (web != null) {
            int[] offset = new int[2];
            web.getLocationInWindow(offset);
            int[] bounds = clampVibePipSourceBounds(
                left, top, right, bottom, web.getWidth(), web.getHeight(), offset[0], offset[1]);
            if (bounds != null) {
                source = new Rect(bounds[0], bounds[1], bounds[2], bounds[3]);
            }
        }
        if (java.util.Objects.equals(source, vibePipSource)) return;
        vibePipSource = source;
        refreshPipParams();
    }

    private PictureInPictureParams pipParams() {
        if (CallBridgePlugin.isPipCallActive()) return CallBridgePlugin.buildCallPipParams(this);
        // Explicitly clear the previous call's mute and hang-up actions.
        PictureInPictureParams.Builder params = new PictureInPictureParams.Builder()
            .setActions(Collections.emptyList())
            .setAspectRatio(new Rational(16, 9))
            .setSourceRectHint(vibePipSource);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            params.setAutoEnterEnabled(vibePipSource != null).setSeamlessResizeEnabled(true);
        }
        return params.build();
    }

    void refreshPipParams() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || isFinishing() || isDestroyed()
                || !getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return;
        try {
            setPictureInPictureParams(pipParams());
        } catch (RuntimeException ignored) {
            // Device policy can disable system PiP. Leave in-app controls available.
        }
    }

    void dismissCallPipIfActive() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || isFinishing() || isDestroyed()) {
            return;
        }
        if (CallBridgePlugin.shouldDismissCallPipOnEnd(
                true,
                CallBridgePlugin.isPipCallActive(),
                isInPictureInPictureMode(),
                inVibePip)) {
            moveTaskToBack(true);
        }
    }

    // Android 12+ enters automatically via the params above.
    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && (CallBridgePlugin.isPipCallActive() || vibePipSource != null)
                && !isInPictureInPictureMode()) {
            try {
                enterPictureInPictureMode(pipParams());
            } catch (Exception ignored) {
                /* PiP unavailable (OEM policy): the in-app call simply continues */
            }
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        // Keep ownership through exit even if playback ended or a call
        // arrived while PiP was open. Never send music events to CallScreen.
        if (inVibePip || (isInPictureInPictureMode && !CallBridgePlugin.isPipCallActive())) {
            inVibePip = isInPictureInPictureMode;
            setVibePipLayout(inVibePip);
            return;
        }
        try {
            CallBridgePlugin plugin = CallBridgePlugin.instance;
            if (plugin != null) {
                plugin.publishPipModeChanged(isInPictureInPictureMode);
            }
        } catch (Exception ignored) {
            /* JS sync is best-effort; native PiP itself already happened */
        }
    }

    private void setVibePipLayout(boolean active) {
        WebView web = getBridge() == null ? null : getBridge().getWebView();
        if (web == null) return;
        final int seq = ++vibePipLayoutSeq;
        if (vibePipRevealFallback != null) {
            web.removeCallbacks(vibePipRevealFallback);
            vibePipRevealFallback = null;
        }
        // Keep the WebView concealed until the video-only layout is painted.
        // Reparenting the embedded frame would restart the video.
        if (active) {
            web.setAlpha(0f);
            Runnable fallback = () -> {
                if (inVibePip && seq == vibePipLayoutSeq) web.setAlpha(1f);
            };
            vibePipRevealFallback = fallback;
            web.postDelayed(fallback, VIBE_PIP_REVEAL_FALLBACK_MS);
        }
        web.evaluateJavascript("document.documentElement.toggleAttribute('data-vibe-pip'," + active + ")", result -> {
            if (!active || !inVibePip || seq != vibePipLayoutSeq) return;
            web.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                @Override public void onComplete(long id) {
                    if (inVibePip && seq == vibePipLayoutSeq) {
                        if (vibePipRevealFallback != null) {
                            web.removeCallbacks(vibePipRevealFallback);
                            vibePipRevealFallback = null;
                        }
                        web.setAlpha(1f);
                    }
                }
            });
        });
        if (!active) web.setAlpha(1f);
    }

    @Override
    public void onStop() {
        // Home into a visible PiP pauses the activity but does not stop it.
        // Closing the window or locking the screen stops visible playback.
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().triggerWindowJSEvent("jdlx:vibe-video-hidden");
        }
        super.onStop();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && inVibePip && !isInPictureInPictureMode()) {
            inVibePip = false;
            setVibePipLayout(false);
        }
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
