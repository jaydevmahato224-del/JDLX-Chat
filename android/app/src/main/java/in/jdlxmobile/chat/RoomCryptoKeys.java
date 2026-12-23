package in.jdlxmobile.chat;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * AndroidKeyStore-protected snapshots for notification display names and derived
 * per-room AES-256-GCM keys, so background/killed APK notifications can show
 * saved nicknames, decrypt previews, and encrypt Direct Replies without ever
 * touching the user's ECDH identity private key.
 */
final class RoomCryptoKeys {

    static final String PREF_ROOM_KEYS_DATA = "chat_room_keys_snapshot";
    static final String PREF_DISPLAY_NAMES_DATA = "chat_display_names_snapshot";
    static final String PREF_LOCKED_ROOMS_DATA = "chat_locked_rooms_snapshot";
    static final String PREF_NOTIFICATION_PREVIEW = "notification_preview_enabled";

    private static final String KEY_ALIAS = "jdlx_chat_room_keys_v1";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String CIPHER_MODE = "AES/GCM/NoPadding";
    private static final SecureRandom RANDOM = new SecureRandom();

    static final class RoomKey {
        final String mode;
        final byte[] keyBytes;

        RoomKey(String mode, byte[] keyBytes) {
            this.mode = mode;
            this.keyBytes = keyBytes;
        }
    }

    private RoomCryptoKeys() { }

    private static SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(KEY_ALIAS, null);
        if (existing != null || !create) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return generator.generateKey();
    }

    private static void saveEncrypted(Context context, String prefKey, String userId, String json) throws Exception {
        if (context == null || userId == null || userId.isEmpty()) return;
        SharedPreferences prefs = CallNotificationHelper.prefs(context);
        if (json == null || json.isEmpty() || "{}".equals(json)) {
            prefs.edit().remove(prefKey).apply();
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance(CIPHER_MODE);
            cipher.init(Cipher.ENCRYPT_MODE, key(true));
            cipher.updateAAD(userId.getBytes(StandardCharsets.UTF_8));
            byte[] encrypted = cipher.doFinal(json.getBytes(StandardCharsets.UTF_8));
            String snapshot = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP)
                + "."
                + Base64.encodeToString(encrypted, Base64.NO_WRAP);
            prefs.edit().putString(prefKey, snapshot).apply();
        } catch (Exception e) {
            prefs.edit().remove(prefKey).apply();
            throw e;
        }
    }

    private static JSONObject loadEncrypted(Context context, String prefKey, String expectedRecipientId) {
        if (context == null) return null;
        SharedPreferences prefs = CallNotificationHelper.prefs(context);
        String owner = prefs.getString(CallNicknames.PREF_USER, "");
        if (owner.isEmpty()) return null;
        if (expectedRecipientId != null && !expectedRecipientId.isEmpty() && !owner.equals(expectedRecipientId)) {
            return null;
        }
        String snapshot = prefs.getString(prefKey, "");
        if (snapshot.isEmpty()) return null;
        try {
            String[] parts = snapshot.split("\\.", 2);
            if (parts.length != 2) return null;
            SecretKey secretKey = key(false);
            if (secretKey == null) return null;
            Cipher cipher = Cipher.getInstance(CIPHER_MODE);
            cipher.init(
                Cipher.DECRYPT_MODE,
                secretKey,
                new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP))
            );
            cipher.updateAAD(owner.getBytes(StandardCharsets.UTF_8));
            byte[] plain = cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP));
            return new JSONObject(new String(plain, StandardCharsets.UTF_8));
        } catch (Exception ignored) {
            return null;
        }
    }

    static void saveRoomKeys(Context context, String userId, String roomKeysJson) throws Exception {
        saveEncrypted(context, PREF_ROOM_KEYS_DATA, userId, roomKeysJson);
    }

    static void saveDisplayNames(Context context, String userId, String displayNamesJson) throws Exception {
        saveEncrypted(context, PREF_DISPLAY_NAMES_DATA, userId, displayNamesJson);
    }

    static void saveLockedRooms(Context context, String userId, String lockedRoomsJson) throws Exception {
        saveEncrypted(context, PREF_LOCKED_ROOMS_DATA, userId, lockedRoomsJson);
    }

    static boolean isRoomLocked(Context context, String roomId, String recipientId) {
        if (roomId == null || roomId.isEmpty()) return false;
        JSONObject map = loadEncrypted(context, PREF_LOCKED_ROOMS_DATA, recipientId);
        if (map == null) return false;
        return map.optBoolean(roomId, false);
    }

    static boolean isNotificationPreviewEnabled(Context context) {
        if (context == null) return true;
        return CallNotificationHelper.prefs(context).getBoolean(PREF_NOTIFICATION_PREVIEW, true);
    }

    static void setNotificationPreviewEnabled(Context context, boolean enabled) {
        if (context == null) return;
        CallNotificationHelper.prefs(context)
            .edit()
            .putBoolean(PREF_NOTIFICATION_PREVIEW, enabled)
            .apply();
    }

    static String displayNameFor(Context context, String roomId, String senderId, String recipientId) {
        JSONObject map = loadEncrypted(context, PREF_DISPLAY_NAMES_DATA, recipientId);
        if (map == null) return "";
        if (roomId != null && !roomId.isEmpty()) {
            String byRoom = map.optString("r:" + roomId, "");
            if (!byRoom.isEmpty()) return byRoom;
        }
        if (senderId != null && !senderId.isEmpty()) {
            String byUser = map.optString("u:" + senderId, "");
            if (!byUser.isEmpty()) return byUser;
        }
        return "";
    }

    static RoomKey forRoomKey(Context context, String roomId, String recipientId) {
        if (roomId == null || roomId.isEmpty()) return null;
        JSONObject map = loadEncrypted(context, PREF_ROOM_KEYS_DATA, recipientId);
        if (map == null) return null;
        JSONObject entry = map.optJSONObject(roomId);
        if (entry == null) return null;
        String mode = entry.optString("m", "");
        String keyB64 = entry.optString("k", "");
        if (mode.isEmpty() || keyB64.isEmpty()) return null;
        try {
            byte[] keyBytes = Base64.decode(keyB64, Base64.NO_WRAP);
            if (keyBytes.length != 32) return null;
            return new RoomKey(mode, keyBytes);
        } catch (Exception ignored) {
            return null;
        }
    }

    static String decryptMessage(Context context, String roomId, String cipherMessage, String recipientId) {
        if (cipherMessage == null || cipherMessage.isEmpty() || roomId == null || roomId.isEmpty()) {
            return null;
        }
        RoomKey rk = forRoomKey(context, roomId, recipientId);
        if (rk == null) return null;

        try {
            String[] parts = cipherMessage.split(":");
            if (parts.length < 4 || !"enc".equals(parts[0])) {
                return null;
            }
            String ivHex;
            String cipherHex;
            String aadVersion = null;
            if (parts.length == 5 && "aad".equals(parts[2])) {
                ivHex = parts[3];
                cipherHex = parts[4];
                aadVersion = parts[1];
            } else if (parts.length == 4) {
                if (!parts[1].equals(rk.mode) || "v2".equals(rk.mode)) {
                    // v2 room envelopes require AAD; never accept downgraded non-AAD ciphertext.
                    return null;
                }
                ivHex = parts[2];
                cipherHex = parts[3];
            } else {
                return null;
            }

            if (aadVersion != null && !aadVersion.equals(rk.mode)) {
                return null;
            }

            byte[] iv = hexToBytes(ivHex);
            byte[] cipherBytes = hexToBytes(cipherHex);
            if (iv.length == 0 || cipherBytes.length == 0) return null;

            SecretKeySpec keySpec = new SecretKeySpec(rk.keyBytes, "AES");
            Cipher cipher = Cipher.getInstance(CIPHER_MODE);
            cipher.init(Cipher.DECRYPT_MODE, keySpec, new GCMParameterSpec(128, iv));
            if (aadVersion != null) {
                byte[] aad = ("JDLX-CHAT|" + aadVersion + "|room:" + roomId).getBytes(StandardCharsets.UTF_8);
                cipher.updateAAD(aad);
            }
            byte[] plain = cipher.doFinal(cipherBytes);
            String text = new String(plain, StandardCharsets.UTF_8).trim();
            return text.isEmpty() ? null : text;
        } catch (Exception ignored) {
            return null;
        }
    }

    static String encryptReply(Context context, String roomId, String plaintext, String expectedRecipientId) {
        if (plaintext == null || plaintext.trim().isEmpty() || roomId == null || roomId.isEmpty()) {
            return null;
        }
        RoomKey rk = forRoomKey(context, roomId, expectedRecipientId);
        if (rk == null) return null;

        try {
            byte[] iv = new byte[12];
            RANDOM.nextBytes(iv);
            SecretKeySpec keySpec = new SecretKeySpec(rk.keyBytes, "AES");
            Cipher cipher = Cipher.getInstance(CIPHER_MODE);
            cipher.init(Cipher.ENCRYPT_MODE, keySpec, new GCMParameterSpec(128, iv));
            byte[] aad = ("JDLX-CHAT|" + rk.mode + "|room:" + roomId).getBytes(StandardCharsets.UTF_8);
            cipher.updateAAD(aad);
            byte[] encrypted = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            return "enc:" + rk.mode + ":aad:" + bytesToHex(iv) + ":" + bytesToHex(encrypted);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static byte[] hexToBytes(String hex) {
        if (hex == null || (hex.length() % 2) != 0) return new byte[0];
        int len = hex.length();
        byte[] out = new byte[len / 2];
        for (int i = 0; i < len; i += 2) {
            int hi = Character.digit(hex.charAt(i), 16);
            int lo = Character.digit(hex.charAt(i + 1), 16);
            if (hi < 0 || lo < 0) return new byte[0];
            out[i / 2] = (byte) ((hi << 4) | lo);
        }
        return out;
    }

    private static String bytesToHex(byte[] bytes) {
        char[] hexChars = "0123456789abcdef".toCharArray();
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xFF;
            out[i * 2] = hexChars[v >>> 4];
            out[i * 2 + 1] = hexChars[v & 0x0F];
        }
        return new String(out);
    }
}
