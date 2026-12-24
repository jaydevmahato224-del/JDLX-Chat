package in.jdlxmobile.chat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

import androidx.core.app.RemoteInput;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/**
 * Handles inline Direct Reply from Android lock-screen / notification shade.
 * Encrypts the reply text with the room's AndroidKeyStore-protected E2EE key
 * before sending so plaintext never leaves the device, and refreshes expired
 * short-lived access tokens transparently if needed.
 */
public class ChatReplyReceiver extends BroadcastReceiver {

    private static int postEncryptedMessage(String base, String token, String roomId, String bodyJson) throws Exception {
        HttpURLConnection connection = null;
        try {
            URL url = new URL(base + "/chat/rooms/" + Uri.encode(roomId) + "/messages");
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(10000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("X-JDLX-Platform", "apk");
            try (OutputStream out = connection.getOutputStream()) {
                out.write(bodyJson.getBytes(StandardCharsets.UTF_8));
            }
            return connection.getResponseCode();
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String refreshAccessToken(Context appContext, String base, String failedToken) {
        synchronized (CallBridgePlugin.NATIVE_REFRESH_LOCK) {
            String currentToken = CallNotificationHelper.prefs(appContext)
                .getString(CallNotificationHelper.PREF_TOKEN, "");
            if (currentToken != null && !currentToken.isEmpty() && !currentToken.equals(failedToken)) {
                return currentToken;
            }
            String refreshToken = CallBridgePlugin.readStoredRefreshToken(appContext);
            if (refreshToken == null || refreshToken.isEmpty()) return null;
            HttpURLConnection connection = null;
            try {
                URL url = new URL(base + "/chat/auth/refresh");
                connection = (HttpURLConnection) url.openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(30000);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setRequestProperty("X-JDLX-Platform", "apk");
                JSONObject payload = new JSONObject();
                payload.put("refresh_token", refreshToken);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(payload.toString().getBytes(StandardCharsets.UTF_8));
                }
                int code = connection.getResponseCode();
                if (code < 200 || code >= 300) return null;

                StringBuilder sb = new StringBuilder();
                try (InputStream is = connection.getInputStream();
                     BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                }
                JSONObject json = new JSONObject(sb.toString());
                JSONObject data = json.optJSONObject("data");
                if (data == null) return null;
                String newAccess = data.optString("chat_token", "");
                String newRefresh = data.optString("refresh_token", "");
                if (newRefresh.isEmpty() || !CallBridgePlugin.saveStoredRefreshToken(appContext, newRefresh)) {
                    return null;
                }
                if (!newAccess.isEmpty()) {
                    CallNotificationHelper.prefs(appContext)
                        .edit()
                        .putString(CallNotificationHelper.PREF_TOKEN, newAccess)
                        .commit();
                    return newAccess;
                }
                return null;
            } catch (Exception ignored) {
                return null;
            } finally {
                if (connection != null) connection.disconnect();
            }
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!ChatNotificationHelper.ACTION_REPLY.equals(intent.getAction())) return;

        Bundle remoteInput = RemoteInput.getResultsFromIntent(intent);
        if (remoteInput == null) return;
        CharSequence rawReply = remoteInput.getCharSequence(ChatNotificationHelper.KEY_TEXT_REPLY);
        String replyText = rawReply != null ? rawReply.toString().trim() : "";
        String roomId = intent.getStringExtra(ChatNotificationHelper.EXTRA_ROOM_ID);
        String recipientId = intent.getStringExtra(ChatNotificationHelper.EXTRA_RECIPIENT_ID);
        if (replyText.isEmpty() || roomId == null || roomId.trim().isEmpty()) return;

        final String cleanRoomId = roomId.trim();
        final String cleanRecipientId = recipientId != null ? recipientId.trim() : null;
        final Context appContext = context.getApplicationContext();
        // A locked chat never accepts an inline reply from the notification shade.
        if (RoomCryptoKeys.isRoomLocked(appContext, cleanRoomId, cleanRecipientId)) {
            ChatNotificationHelper.cancelForRoom(appContext, cleanRoomId);
            return;
        }
        final PendingResult pendingResult = goAsync();

        new Thread(() -> {
            boolean sentOk = false;
            try {
                String token = CallNotificationHelper.prefs(appContext)
                    .getString(CallNotificationHelper.PREF_TOKEN, "");
                String apiBase = CallNotificationHelper.prefs(appContext)
                    .getString(CallNotificationHelper.PREF_API_BASE, CallNotificationHelper.DEFAULT_API_BASE);
                String base = apiBase.endsWith("/")
                    ? apiBase.substring(0, apiBase.length() - 1)
                    : apiBase;

                String encryptedPayload = RoomCryptoKeys.encryptReply(
                    appContext, cleanRoomId, replyText, cleanRecipientId
                );

                if (encryptedPayload != null && !encryptedPayload.isEmpty()) {
                    JSONObject body = new JSONObject();
                    body.put("message", encryptedPayload);
                    body.put("message_type", "text");
                    body.put("client_message_id", "nr_" + UUID.randomUUID().toString());
                    String bodyJson = body.toString();

                    int code = token.isEmpty() ? 401 : postEncryptedMessage(base, token, cleanRoomId, bodyJson);
                    if (code == 401) {
                        String freshToken = refreshAccessToken(appContext, base, token);
                        if (freshToken != null && !freshToken.isEmpty()) {
                            code = postEncryptedMessage(base, freshToken, cleanRoomId, bodyJson);
                        }
                    }
                    sentOk = code >= 200 && code < 300;
                }
            } catch (Exception ignored) {
                sentOk = false;
            } finally {
                if (sentOk) {
                    ChatNotificationHelper.cancelForRoom(appContext, cleanRoomId);
                } else {
                    ChatNotificationHelper.showReplyFailedNotification(appContext, cleanRoomId);
                }
                pendingResult.finish();
            }
        }, "jdlx-chat-direct-reply").start();
    }
}
