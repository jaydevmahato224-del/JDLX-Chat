package in.jdlxmobile.chat;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/**
 * Best-effort delivery receipt acknowledgment executed on the FCM worker
 * thread after a background/killed-app chat notification is shown, so the
 * sender gets a WhatsApp-style double tick as soon as the message reaches
 * the recipient's device.
 *
 * Uses the backend's scoped HMAC `delivery_token` when present (zero auth
 * token rotation races, works even if the access token expired while closed),
 * and falls back to the stored Bearer token only when needed.
 */
final class ChatDeliveryAck {

    private static final int CONNECT_TIMEOUT_MS = 4000;
    private static final int READ_TIMEOUT_MS = 5000;

    private ChatDeliveryAck() { }

    private static int postDelivered(
        String base,
        String roomId,
        String bodyJson,
        String bearerToken
    ) throws Exception {
        HttpURLConnection connection = null;
        try {
            URL url = new URL(base + "/chat/rooms/" + Uri.encode(roomId) + "/delivered");
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("X-JDLX-Platform", "apk");
            if (bearerToken != null && !bearerToken.isEmpty()) {
                connection.setRequestProperty("Authorization", "Bearer " + bearerToken);
            }
            try (OutputStream out = connection.getOutputStream()) {
                out.write(bodyJson.getBytes(StandardCharsets.UTF_8));
            }
            return connection.getResponseCode();
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    static void acknowledgeFromPush(Context context, String roomId, Map<String, String> data) {
        if (context == null || data == null || roomId == null || roomId.isEmpty()) return;

        String rawMsgId = data.get("message_id");
        if (rawMsgId == null || rawMsgId.trim().isEmpty()) return;
        long messageId;
        try {
            messageId = Long.parseLong(rawMsgId.trim());
        } catch (NumberFormatException ignored) {
            return;
        }
        if (messageId <= 0) return;

        Context appContext = context.getApplicationContext();
        SharedPreferences prefs = CallNotificationHelper.prefs(appContext);
        String owner = prefs.getString(CallNicknames.PREF_USER, "");
        String recipientId = data.get("recipient_id");
        if (recipientId != null) recipientId = recipientId.trim();
        // Never acknowledge pushes addressed to a previously signed-out account.
        if (!owner.isEmpty() && recipientId != null && !recipientId.isEmpty() && !owner.equals(recipientId)) {
            return;
        }

        String deliveryToken = data.get("delivery_token");
        if (deliveryToken != null) deliveryToken = deliveryToken.trim();

        String apiBase = prefs.getString(CallNotificationHelper.PREF_API_BASE, CallNotificationHelper.DEFAULT_API_BASE);
        String base = apiBase.endsWith("/") ? apiBase.substring(0, apiBase.length() - 1) : apiBase;

        try {
            JSONObject body = new JSONObject();
            body.put("max_id", messageId);
            if (deliveryToken != null && !deliveryToken.isEmpty()) {
                body.put("delivery_token", deliveryToken);
                int code = postDelivered(base, roomId, body.toString(), null);
                if (code >= 200 && code < 300) return;
                if (code != 401) return;
            }
            String token = prefs.getString(CallNotificationHelper.PREF_TOKEN, "");
            JSONObject authBody = new JSONObject();
            authBody.put("max_id", messageId);
            int code = token.isEmpty() ? 401 : postDelivered(base, roomId, authBody.toString(), token);
            if (code == 401) {
                String freshToken = ChatReplyReceiver.refreshAccessToken(appContext, base, token);
                if (freshToken != null && !freshToken.isEmpty()) {
                    postDelivered(base, roomId, authBody.toString(), freshToken);
                }
            }
        } catch (Exception ignored) {
            /* Best-effort only: never crash or delay FCM notification handling. */
        }
    }
}
