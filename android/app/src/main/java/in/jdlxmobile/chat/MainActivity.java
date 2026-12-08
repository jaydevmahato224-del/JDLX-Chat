package in.jdlxmobile.chat;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebView;
import android.widget.Toast;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ScreenProtectionPlugin.class);
        registerPlugin(CallAudioPlugin.class);
        registerPlugin(CallBridgePlugin.class);
        registerPlugin(AppPermissionsPlugin.class);
        registerPlugin(ContactsPlugin.class);
        registerPlugin(FileDownloadPlugin.class);
        super.onCreate(savedInstanceState);
        CallNotificationHelper.ensureDefaultChatChannel(this);
        configureWebViewDownloads();
        dismissCallNotification(getIntent());
    }

    private void configureWebViewDownloads() {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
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
            } catch (Exception e) {
                Toast.makeText(this, "Could not start download", Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    public void onNewIntent(Intent intent) {
        setIntent(intent);
        super.onNewIntent(intent);
        dismissCallNotification(intent);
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

    @Override
    public void onResume() {
        super.onResume();
        AppVisibility.setForeground(true);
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
