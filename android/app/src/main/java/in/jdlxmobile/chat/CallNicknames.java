package in.jdlxmobile.chat;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

// The encrypted room-to-nickname snapshot lets a cold incoming call render
// before the WebView can open its vault. Bind it to the signed-in account.
final class CallNicknames {
    static final String PREF_USER = "call_nickname_user";
    static final String PREF_DATA = "call_nickname_snapshot";
    private static final String KEY_ALIAS = "jdlx_call_nicknames";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String CIPHER = "AES/GCM/NoPadding";

    private CallNicknames() {}

    private static SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(KEY_ALIAS, null);
        if (existing != null || !create) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return generator.generateKey();
    }

    static void save(Context context, String userId, String nicknames) throws Exception {
        if (userId.isEmpty()) return;
        SharedPreferences prefs = CallNotificationHelper.prefs(context);
        if ("{}".equals(nicknames)) {
            prefs.edit().remove(PREF_DATA).apply();
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, key(true));
            cipher.updateAAD(userId.getBytes(StandardCharsets.UTF_8));
            byte[] encrypted = cipher.doFinal(nicknames.getBytes(StandardCharsets.UTF_8));
            String snapshot = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + "." +
                Base64.encodeToString(encrypted, Base64.NO_WRAP);
            prefs.edit().putString(PREF_DATA, snapshot).apply();
        } catch (Exception e) {
            prefs.edit().remove(PREF_DATA).apply();
            throw e;
        }
    }

    static String forRoom(Context context, String roomId) {
        SharedPreferences prefs = CallNotificationHelper.prefs(context);
        String owner = prefs.getString(PREF_USER, "");
        String snapshot = prefs.getString(PREF_DATA, "");
        if (roomId.isEmpty() || owner.isEmpty() || snapshot.isEmpty()) return "";
        try {
            String[] parts = snapshot.split("\\.", 2);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key(false),
                new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            cipher.updateAAD(owner.getBytes(StandardCharsets.UTF_8));
            byte[] json = cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP));
            return new JSONObject(new String(json, StandardCharsets.UTF_8)).optString(roomId, "");
        } catch (Exception ignored) {
            // Changed account, unavailable keystore or invalid snapshot. Ring normally.
            return "";
        }
    }
}
