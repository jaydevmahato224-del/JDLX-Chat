package in.jdlxmobile.chat;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.RemoteInput;

import java.util.Map;

/**
 * Native Android chat notification builder with:
 *   - Custom contact nickname / display name resolution (no @username)
 *   - Respect for the user's Message Preview & Quick Reply toggle
 *   - Local E2EE decryption & inline Direct Reply (RemoteInput)
 */
public final class ChatNotificationHelper {

    public static final String TAG_PREFIX = "chat-room-";
    public static final String ACTION_REPLY = "in.jdlxmobile.chat.CHAT_DIRECT_REPLY";
    public static final String KEY_TEXT_REPLY = "key_text_reply";
    public static final String EXTRA_ROOM_ID = "room_id";
    public static final String EXTRA_RECIPIENT_ID = "recipient_id";

    private static final int BASE_REQUEST_CODE = 9100;

    private ChatNotificationHelper() { }

    private static int requestCodeForRoom(String roomId) {
        if (roomId == null || roomId.isEmpty()) return BASE_REQUEST_CODE;
        return BASE_REQUEST_CODE + ((roomId.hashCode() & 0x7fffffff) % 500);
    }

    private static String formatMediaLabel(String messageType) {
        if (messageType == null) return "📎 Attachment";
        String lower = messageType.trim().toLowerCase();
        if ("image".equals(lower) || "photo".equals(lower)) return "📷 Photo";
        if ("voice".equals(lower) || "audio".equals(lower)) return "🎤 Voice message";
        if ("video".equals(lower)) return "🎥 Video";
        if ("document".equals(lower) || "file".equals(lower)) return "📄 Document";
        return "📎 Attachment";
    }

    public static void showChatMessageNotification(Context context, Map<String, String> data) {
        if (context == null || data == null) return;
        CallNotificationHelper.ensureDefaultChatChannel(context);

        String roomId = data.get("room_id");
        if (roomId == null) roomId = "";
        roomId = roomId.trim();

        String senderId = data.get("sender_id");
        if (senderId == null) senderId = "";
        String recipientId = data.get("recipient_id");
        if (recipientId == null) recipientId = "";
        boolean isGroup = "1".equals(data.get("is_group")) || "true".equalsIgnoreCase(data.get("is_group"));

        // A locked chat must never show its sender, group name, decrypted
        // preview or a Reply action until the user unlocks it in the app.
        boolean roomLocked = !roomId.isEmpty()
            && RoomCryptoKeys.isRoomLocked(context, roomId, recipientId);
        boolean previewEnabled = RoomCryptoKeys.isNotificationPreviewEnabled(context);

        String title;
        String body;
        if (roomLocked) {
            title = "JDLX Chat";
            body = isGroup ? "New group message" : "New chat message";
        } else {
            String senderName = "";
            if (!isGroup) {
                senderName = CallNicknames.forRoom(context, roomId);
            }
            if (senderName.isEmpty()) {
                senderName = RoomCryptoKeys.displayNameFor(context, isGroup ? "" : roomId, senderId, recipientId);
            }
            if (senderName.isEmpty()) {
                String rawSender = data.get("sender_name");
                if (rawSender != null && !rawSender.trim().isEmpty()) {
                    senderName = rawSender.trim();
                } else {
                    String fallbackTitle = data.get("title");
                    senderName = (fallbackTitle != null && !fallbackTitle.trim().isEmpty()) ? fallbackTitle.trim() : "Friend";
                }
            }

            String roomTitle = data.get("room_title");
            title = isGroup
                ? ((roomTitle != null && !roomTitle.trim().isEmpty()) ? roomTitle.trim() : "Group")
                : senderName;

            String cipherMessage = data.get("cipher_message");
            boolean hasMedia = "1".equals(data.get("has_media")) || "true".equalsIgnoreCase(data.get("has_media"));
            // FCM reserves the data key `message_type`, so the server sends it as
            // `chat_message_type`; the old key is still read for safety.
            String messageType = data.get("chat_message_type");
            if (messageType == null || messageType.trim().isEmpty()) {
                messageType = data.get("message_type");
            }

            if (!previewEnabled) {
                body = isGroup ? (senderName + ": Sent you a chat") : "Sent you a chat";
            } else {
                String plain = RoomCryptoKeys.decryptMessage(context, roomId, cipherMessage, recipientId);
                if (plain != null && !plain.isEmpty()) {
                    String clipped = plain.length() > 220 ? (plain.substring(0, 217) + "…") : plain;
                    body = isGroup ? (senderName + ": " + clipped) : clipped;
                } else if (hasMedia) {
                    String mediaLabel = formatMediaLabel(messageType);
                    body = isGroup ? (senderName + ": " + mediaLabel) : mediaLabel;
                } else {
                    String rawBody = data.get("body");
                    if ((cipherMessage == null || cipherMessage.isEmpty())
                        && rawBody != null
                        && !rawBody.trim().isEmpty()
                        && !"Sent you a chat".equals(rawBody.trim())
                        && !"Sent an encrypted message".equals(rawBody.trim())) {
                        body = rawBody.trim();
                    } else {
                        body = isGroup ? (senderName + ": Sent you a chat") : "Sent you a chat";
                    }
                }
            }
        }

        int reqBase = requestCodeForRoom(roomId) * 10;

        Intent openIntent = new Intent(
            Intent.ACTION_VIEW,
            Uri.parse("jdlxchat://room/" + Uri.encode(roomId))
        );
        openIntent.setClass(context, MainActivity.class);
        openIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        PendingIntent openPending = PendingIntent.getActivity(
            context,
            reqBase + 1,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CallNotificationHelper.CHANNEL_CHAT)
            .setSmallIcon(android.R.drawable.sym_action_chat)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openPending);

        if (roomLocked || !previewEnabled) {
            String publicTitle = roomLocked ? "JDLX Chat" : title;
            String publicText = roomLocked ? "New chat message" : "Sent you a chat";
            builder.setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
            Notification publicVersion = new NotificationCompat.Builder(context, CallNotificationHelper.CHANNEL_CHAT)
                .setSmallIcon(android.R.drawable.sym_action_chat)
                .setContentTitle(publicTitle)
                .setContentText(publicText)
                .build();
            builder.setPublicVersion(publicVersion);
        } else {
            builder.setVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        }

        if (!roomLocked && previewEnabled && !roomId.isEmpty() && !recipientId.isEmpty() && RoomCryptoKeys.forRoomKey(context, roomId, recipientId) != null) {
            RemoteInput remoteInput = new RemoteInput.Builder(KEY_TEXT_REPLY)
                .setLabel("Reply")
                .build();
            Intent replyIntent = new Intent(context, ChatReplyReceiver.class);
            replyIntent.setAction(ACTION_REPLY);
            // Distinct URI per room prevents PendingIntent identity collisions when
            // two rooms share the same hashCode() % 500 bucket.
            replyIntent.setData(Uri.parse("jdlxchat://room/" + Uri.encode(roomId)));
            replyIntent.putExtra(EXTRA_ROOM_ID, roomId);
            replyIntent.putExtra(EXTRA_RECIPIENT_ID, recipientId);
            int replyFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                replyFlags |= PendingIntent.FLAG_MUTABLE;
            }
            PendingIntent replyPending = PendingIntent.getBroadcast(
                context,
                reqBase + 2,
                replyIntent,
                replyFlags
            );
            NotificationCompat.Action replyAction = new NotificationCompat.Action.Builder(
                android.R.drawable.ic_menu_send,
                "Reply",
                replyPending
            ).addRemoteInput(remoteInput).setAllowGeneratedReplies(true).build();
            builder.addAction(replyAction);
        }

        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        String tag = roomId.isEmpty() ? "chat-general" : (TAG_PREFIX + roomId);
        try {
            manager.notify(tag, 0, builder.build());
        } catch (SecurityException ignored) {
            /* Notification permission revoked */
        }
    }

    public static void showReplyFailedNotification(Context context, String roomId) {
        if (context == null || roomId == null || roomId.isEmpty()) return;
        CallNotificationHelper.ensureDefaultChatChannel(context);

        Intent openIntent = new Intent(
            Intent.ACTION_VIEW,
            Uri.parse("jdlxchat://room/" + Uri.encode(roomId))
        );
        openIntent.setClass(context, MainActivity.class);
        openIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        int reqBase = requestCodeForRoom(roomId) * 10;
        PendingIntent openPending = PendingIntent.getActivity(
            context,
            reqBase + 3,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CallNotificationHelper.CHANNEL_CHAT)
            .setSmallIcon(android.R.drawable.sym_action_chat)
            .setContentTitle("Reply not sent")
            .setContentText("Tap to open JDLX Chat and send your message.")
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(openPending);

        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        try {
            manager.notify(TAG_PREFIX + roomId, 0, builder.build());
        } catch (SecurityException ignored) {
            /* Notification permission revoked */
        }
    }

    public static void cancelForRoom(Context context, String roomId) {
        if (context == null || roomId == null || roomId.isEmpty()) return;
        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.cancel(TAG_PREFIX + roomId, 0);
        }
    }
}
