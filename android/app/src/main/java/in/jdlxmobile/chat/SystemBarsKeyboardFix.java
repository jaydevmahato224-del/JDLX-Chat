package in.jdlxmobile.chat;

import android.content.pm.PackageInfo;
import android.os.Build;
import android.view.View;
import android.webkit.WebView;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

/**
 * Capacitor 8's SystemBars plugin applies IME bottom padding to the decor view
 * on every Android version. That padding duplicates keyboard resizing on:
 *  - Android <= 14, where the window already resizes (adjustResize / consumed IME insets)
 *  - Android 15+, where WebView 139+ resizes its own visual viewport for the IME
 *
 * Leaving that padding in place double-subtracts the keyboard height, collapsing
 * the WebView (and the image-preview caption sheet with it) while the keyboard is up.
 * SystemBars' normal top/left/right and closed-keyboard bottom padding stay untouched.
 */
final class SystemBarsKeyboardFix {

    static final int EDGE_TO_EDGE_MIN_SDK = 35;
    static final int WEBVIEW_AUTO_IME_MIN_MAJOR = 139;

    private SystemBarsKeyboardFix() {}

    static void install(View decorView, View webRoot) {
        if (decorView == null || webRoot == null) return;
        ViewCompat.setOnApplyWindowInsetsListener(webRoot, (v, insets) -> {
            boolean keyboardVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
            int webViewMajor = keyboardVisible && Build.VERSION.SDK_INT >= EDGE_TO_EDGE_MIN_SDK
                ? getWebViewMajorVersion()
                : 0;
            if (shouldSuppressDecorImePadding(Build.VERSION.SDK_INT, webViewMajor, keyboardVisible)) {
                if (decorView.getPaddingBottom() != 0) {
                    decorView.setPadding(
                        decorView.getPaddingLeft(),
                        decorView.getPaddingTop(),
                        decorView.getPaddingRight(),
                        0
                    );
                }
            }
            return insets;
        });
    }

    static boolean shouldSuppressDecorImePadding(int sdkInt, int webViewMajorVersion, boolean keyboardVisible) {
        if (!keyboardVisible) return false;
        if (sdkInt < EDGE_TO_EDGE_MIN_SDK) return true;
        return webViewMajorVersion >= WEBVIEW_AUTO_IME_MIN_MAJOR;
    }

    static int getWebViewMajorVersion() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return 0;
        try {
            PackageInfo info = WebView.getCurrentWebViewPackage();
            if (info == null || info.versionName == null) return 0;
            String[] parts = info.versionName.split("\\.");
            return Integer.parseInt(parts[0]);
        } catch (Exception ignored) {
            return 0;
        }
    }
}
