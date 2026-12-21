package in.jdlxmobile.chat;

import android.Manifest;
import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.URLUtil;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Android download handler supporting http/https URLs and in-memory
 * Blob/base64 payloads.
 *
 * Destination modes (user setting, synced from JS):
 * - "gallery" (default): images/videos are saved into the public
 *   Pictures/JDLX Chat (or Movies/JDLX Chat) collection via MediaStore so
 *   they appear in the system Gallery/Photos app. Android 10+ needs no
 *   runtime permission for this; older versions use the public directory
 *   after WRITE_EXTERNAL_STORAGE is granted, else fall back gracefully.
 * - "app": images/videos are saved into the app-private external files
 *   area (JDLX Chat folder) — invisible to Gallery apps.
 * Non-media files and any failure on the gallery path keep the legacy
 * behavior (DownloadManager to public Downloads), so downloads never
 * regress below what worked before.
 */
@CapacitorPlugin(
    name = "FileDownload",
    permissions = {
        @Permission(strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }, alias = FileDownloadPlugin.ALIAS_GALLERY_WRITE)
    }
)
public class FileDownloadPlugin extends Plugin {

    static final String ALIAS_GALLERY_WRITE = "galleryWrite";

    private static final String PREFS_NAME = "jdlx_downloads";
    private static final String PREF_DESTINATION = "download_destination";
    private static final String DESTINATION_GALLERY = "gallery";
    private static final String DESTINATION_APP = "app";
    private static final String GALLERY_SUBDIR = "JDLX Chat";

    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();

    static String sanitizeFilename(String rawName, String fallback) {
        String base = rawName == null ? "" : rawName.trim();
        int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
        if (slash >= 0 && slash + 1 < base.length()) {
            base = base.substring(slash + 1);
        }
        base = base.replaceAll("[^A-Za-z0-9._-]+", "_").replaceAll("^[._]+|[._]+$", "");
        if (base.isEmpty()) {
            String fb = fallback == null ? "" : fallback.trim();
            int fbSlash = Math.max(fb.lastIndexOf('/'), fb.lastIndexOf('\\'));
            if (fbSlash >= 0 && fbSlash + 1 < fb.length()) {
                fb = fb.substring(fbSlash + 1);
            }
            fb = fb.replaceAll("[^A-Za-z0-9._-]+", "_").replaceAll("^[._]+|[._]+$", "");
            base = fb.isEmpty() ? "JDLX_File" : fb;
        }
        if (base.length() > 120) {
            int dot = base.lastIndexOf('.');
            if (dot > 0 && base.length() - dot <= 12) {
                String ext = base.substring(dot);
                base = base.substring(0, 120 - ext.length()) + ext;
            } else {
                base = base.substring(0, 120);
            }
        }
        return base;
    }

    static String resolveMimeType(String mimeType, String filename) {
        if (mimeType != null && !mimeType.trim().isEmpty() && !"application/octet-stream".equalsIgnoreCase(mimeType.trim())) {
            int semi = mimeType.indexOf(';');
            return (semi > 0 ? mimeType.substring(0, semi) : mimeType).trim().toLowerCase(Locale.US);
        }
        if (filename != null) {
            int dot = filename.lastIndexOf('.');
            if (dot >= 0 && dot + 1 < filename.length()) {
                String ext = filename.substring(dot + 1).toLowerCase(Locale.US);
                String mapped = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                if (mapped != null && !mapped.isEmpty()) {
                    return mapped;
                }
            }
        }
        return "application/octet-stream";
    }

    // ── Destination preference (shared with the WebView listener path) ──────

    static String readDestination(Context context) {
        try {
            String value = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(PREF_DESTINATION, DESTINATION_GALLERY);
            return DESTINATION_APP.equals(value) ? DESTINATION_APP : DESTINATION_GALLERY;
        } catch (Throwable ignored) {
            return DESTINATION_GALLERY;
        }
    }

    static void writeDestination(Context context, String destination) {
        try {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(PREF_DESTINATION, DESTINATION_APP.equals(destination) ? DESTINATION_APP : DESTINATION_GALLERY)
                .apply();
        } catch (Throwable ignored) {
            /* pref persistence is best-effort */
        }
    }

    private static boolean isMediaMime(String mime) {
        return mime != null && (mime.startsWith("image/") || mime.startsWith("video/"));
    }

    private static boolean isVideoMime(String mime) {
        return mime != null && mime.startsWith("video/");
    }

    private static String mediaPublicDir(String mime) {
        return isVideoMime(mime) ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES;
    }

    private static boolean hasGalleryWritePermission(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) return true;
        return ContextCompat.checkSelfPermission(
            context, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    public static String enqueueUrlDownload(
        Context context,
        String url,
        String requestedFilename,
        String mimeType,
        String userAgent,
        String contentDisposition
    ) {
        return enqueueUrlDownload(context, url, requestedFilename, mimeType, userAgent, contentDisposition, readDestination(context));
    }

    public static String enqueueUrlDownload(
        Context context,
        String url,
        String requestedFilename,
        String mimeType,
        String userAgent,
        String contentDisposition,
        String destination
    ) {
        if (context == null || url == null) {
            throw new IllegalArgumentException("Missing download URL");
        }
        Uri parsed = Uri.parse(url);
        String scheme = parsed.getScheme();
        if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) {
            throw new IllegalArgumentException("Unsupported download URL scheme");
        }

        String guessed = URLUtil.guessFileName(url, contentDisposition, mimeType);
        String safeName = sanitizeFilename(requestedFilename, guessed);
        String resolvedMime = resolveMimeType(mimeType, safeName);

        DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) {
            throw new IllegalStateException("DownloadManager unavailable");
        }

        DownloadManager.Request req = new DownloadManager.Request(parsed);
        if (userAgent != null && !userAgent.isEmpty()) {
            req.addRequestHeader("User-Agent", userAgent);
        }
        try {
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null && !cookies.isEmpty()) {
                req.addRequestHeader("Cookie", cookies);
            }
        } catch (Throwable ignored) {}

        req.setTitle(safeName);
        req.setDescription("Downloading via JDLX Chat");
        if (!"application/octet-stream".equals(resolvedMime)) {
            req.setMimeType(resolvedMime);
        }
        req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        req.setAllowedOverMetered(true);
        req.setAllowedOverRoaming(true);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            try {
                req.allowScanningByMediaScanner();
            } catch (Throwable ignored) {}
        }

        boolean media = isMediaMime(resolvedMime);
        boolean wantsApp = DESTINATION_APP.equals(destination) && media;
        boolean wantsGallery = DESTINATION_GALLERY.equals(destination) && media;
        if (wantsApp) {
            // App-private files: created by us, invisible to Gallery apps.
            req.setDestinationInExternalFilesDir(context, mediaPublicDir(resolvedMime), GALLERY_SUBDIR + "/" + safeName);
        } else if (wantsGallery) {
            try {
                req.setDestinationInExternalPublicDir(mediaPublicDir(resolvedMime), GALLERY_SUBDIR + "/" + safeName);
            } catch (SecurityException se) {
                req.setDestinationInExternalFilesDir(context, mediaPublicDir(resolvedMime), GALLERY_SUBDIR + "/" + safeName);
            }
        } else {
            try {
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeName);
            } catch (SecurityException se) {
                req.setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, safeName);
            }
        }

        dm.enqueue(req);
        return safeName;
    }

    /**
     * Streams a URL straight into the public Gallery collection (API 29+
     * MediaStore) or the public Pictures/Movies directory (pre-29, with a
     * media scan so Gallery apps pick it up). Routing every gallery-bound
     * image/video through here — instead of DownloadManager's Downloads
     * folder — is what makes downloaded media actually appear in Photos.
     * Throws on failure; callers fall back to the DownloadManager path.
     */
    private static String downloadToGallery(
        Context context,
        String url,
        String safeName,
        String mimeType,
        String userAgent
    ) throws Exception {
        String dirName = mediaPublicDir(mimeType);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = context.getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, dirName + "/" + GALLERY_SUBDIR);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri collection = isVideoMime(mimeType)
                ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
            Uri itemUri = resolver.insert(collection, values);
            if (itemUri == null) {
                throw new IllegalStateException("Could not create gallery entry");
            }
            try {
                copyUrlToStream(context, url, userAgent, resolver.openOutputStream(itemUri));
            } catch (Exception e) {
                try { resolver.delete(itemUri, null, null); } catch (Throwable ignored) {}
                throw e;
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(itemUri, values, null, null);
            return DESTINATION_GALLERY;
        }

        @SuppressWarnings("deprecation")
        File dir = new File(Environment.getExternalStoragePublicDirectory(dirName), GALLERY_SUBDIR);
        if (!dir.exists()) dir.mkdirs();
        File outFile = new File(dir, safeName);
        try (OutputStream out = new FileOutputStream(outFile)) {
            copyUrlToStream(context, url, userAgent, out);
        }
        try {
            android.media.MediaScannerConnection.scanFile(
                context, new String[] { outFile.getAbsolutePath() }, new String[] { mimeType }, null);
        } catch (Throwable ignored) {
            /* scan is best-effort; the file is saved either way */
        }
        return DESTINATION_GALLERY;
    }

    private static void copyUrlToStream(Context context, String url, String userAgent, OutputStream out) throws Exception {
        if (out == null) {
            throw new IllegalStateException("Could not open output stream");
        }
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setInstanceFollowRedirects(true);
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(120000);
        if (userAgent != null && !userAgent.isEmpty()) {
            connection.setRequestProperty("User-Agent", userAgent);
        }
        try {
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null && !cookies.isEmpty()) {
                connection.setRequestProperty("Cookie", cookies);
            }
        } catch (Throwable ignored) {}
        try {
            int code = connection.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new IllegalStateException("Download failed (HTTP " + code + ")");
            }
            try (InputStream in = connection.getInputStream()) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                }
                out.flush();
            }
        } finally {
            connection.disconnect();
        }
    }

    @PluginMethod
    public void setDownloadDestination(PluginCall call) {
        String destination = call.getString("destination", DESTINATION_GALLERY);
        String normalized = DESTINATION_APP.equals(destination) ? DESTINATION_APP : DESTINATION_GALLERY;
        writeDestination(getContext(), normalized);
        JSObject ret = new JSObject();
        ret.put("destination", normalized);
        call.resolve(ret);
    }

    @PluginMethod
    public void getDownloadDestination(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("destination", readDestination(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void requestGalleryPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            ret.put("notNeeded", true);
            call.resolve(ret);
            return;
        }
        if (getPermissionState(ALIAS_GALLERY_WRITE) == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias(ALIAS_GALLERY_WRITE, call, "galleryPermissionCallback");
    }

    @PermissionCallback
    private void galleryPermissionCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState(ALIAS_GALLERY_WRITE) == PermissionState.GRANTED);
        call.resolve(ret);
    }

    private static String normalizeSha256Hex(String rawSha) {
        if (rawSha == null) return "";
        String clean = rawSha.trim().toLowerCase(Locale.US);
        if (clean.length() != 64) return "";
        for (int i = 0; i < 64; i++) {
            char c = clean.charAt(i);
            boolean hex = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
            if (!hex) return "";
        }
        return clean;
    }

    private static String toLowerHex(byte[] digest) {
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(Character.forDigit((b >> 4) & 0xF, 16));
            sb.append(Character.forDigit(b & 0xF, 16));
        }
        return sb.toString();
    }

    private static String downloadVerifiedApk(
        Context context,
        String url,
        String safeName,
        String resolvedMime,
        String userAgent,
        String expectedSha256
    ) throws Exception {
        Uri parsed = Uri.parse(url);
        String scheme = parsed.getScheme();
        if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) {
            throw new IllegalArgumentException("Unsupported download URL scheme");
        }
        if ("http".equalsIgnoreCase(scheme)) {
            String host = parsed.getHost() != null ? parsed.getHost().toLowerCase(Locale.US) : "";
            if (!"localhost".equals(host) && !"127.0.0.1".equals(host)) {
                throw new IllegalArgumentException("Verified APK download requires HTTPS");
            }
        }

        File stagingDir = new File(context.getCacheDir(), "apk_verify");
        if (!stagingDir.exists() && !stagingDir.mkdirs()) {
            throw new IllegalStateException("Could not create APK staging directory");
        }
        File stagedFile = new File(stagingDir, safeName + ".part");
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setInstanceFollowRedirects(true);
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(120000);
        if (userAgent != null && !userAgent.isEmpty()) {
            connection.setRequestProperty("User-Agent", userAgent);
        }
        try {
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null && !cookies.isEmpty()) {
                connection.setRequestProperty("Cookie", cookies);
            }
        } catch (Throwable ignored) {}

        String actualSha;
        try {
            int code = connection.getResponseCode();
            if (code == 503) {
                throw new IllegalStateException("APK verification failed on server (HTTP 503)");
            }
            if (code < 200 || code >= 300) {
                throw new IllegalStateException("Download failed (HTTP " + code + ")");
            }
            String headerSha = normalizeSha256Hex(connection.getHeaderField("X-Content-Sha256"));
            if (!headerSha.isEmpty() && !headerSha.equals(expectedSha256)) {
                throw new SecurityException("APK checksum mismatch reported by server header");
            }

            MessageDigest md = MessageDigest.getInstance("SHA-256");
            try (DigestInputStream in = new DigestInputStream(connection.getInputStream(), md);
                 FileOutputStream fos = new FileOutputStream(stagedFile)) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    fos.write(buffer, 0, read);
                }
                fos.flush();
            }
            actualSha = toLowerHex(md.digest());
            if (!actualSha.equals(expectedSha256)) {
                throw new SecurityException("APK checksum mismatch (SHA-256 verification failed)");
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = context.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, resolvedMime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                values.put(MediaStore.Downloads.IS_PENDING, 1);

                Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (itemUri == null) {
                    throw new IllegalStateException("Could not create Downloads entry");
                }
                try (InputStream fis = new FileInputStream(stagedFile);
                     OutputStream out = resolver.openOutputStream(itemUri)) {
                    if (out == null) {
                        throw new IllegalStateException("Could not open Downloads stream");
                    }
                    byte[] buf = new byte[64 * 1024];
                    int r;
                    while ((r = fis.read(buf)) != -1) {
                        out.write(buf, 0, r);
                    }
                    out.flush();
                } catch (Exception writeErr) {
                    try { resolver.delete(itemUri, null, null); } catch (Throwable ignored) {}
                    throw writeErr;
                }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(itemUri, values, null, null);
                return actualSha;
            }

            File outDir;
            try {
                outDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (!outDir.exists() && !outDir.mkdirs()) {
                    outDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                }
            } catch (SecurityException se) {
                outDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            }
            if (outDir == null) {
                outDir = new File(context.getFilesDir(), "downloads");
            }
            if (!outDir.exists()) outDir.mkdirs();
            File destFile = new File(outDir, safeName);
            try (InputStream fis = new FileInputStream(stagedFile);
                 FileOutputStream out = new FileOutputStream(destFile)) {
                byte[] buf = new byte[64 * 1024];
                int r;
                while ((r = fis.read(buf)) != -1) {
                    out.write(buf, 0, r);
                }
                out.flush();
            }
            return actualSha;
        } finally {
            connection.disconnect();
            if (stagedFile.exists()) {
                // Never leave unverified or temporary APK bytes in cache.
                stagedFile.delete();
            }
        }
    }

    @PluginMethod
    public void downloadUrl(PluginCall call) {
        String url = call.getString("url", "").trim();
        String filename = call.getString("filename", "");
        String mimeType = call.getString("mimeType", "");
        String rawExpectedSha = call.getString("expectedSha256", "");
        String expectedSha256 = normalizeSha256Hex(rawExpectedSha);

        if (url.isEmpty()) {
            call.reject("URL is required");
            return;
        }
        if (rawExpectedSha != null && !rawExpectedSha.trim().isEmpty() && expectedSha256.isEmpty()) {
            call.reject("Download verification failed: invalid checksum metadata");
            return;
        }

        // Outer guard: nothing in this method may escape as an uncaught
        // Throwable (some OEM runtimes turn plugin exceptions into process
        // death). Any failure rejects the call and JS falls back safely.
        try {
        String destination = DESTINATION_GALLERY;
        try {
            String destinationParam = call.getString("destination", "");
            if (destinationParam != null && !destinationParam.isEmpty()) {
                destination = DESTINATION_APP.equals(destinationParam) ? DESTINATION_APP : DESTINATION_GALLERY;
                writeDestination(getContext(), destination);
            } else {
                destination = readDestination(getContext());
            }
        } catch (Throwable ignored) {
            destination = DESTINATION_GALLERY;
        }

        String userAgent = getBridge() != null && getBridge().getWebView() != null
            ? getBridge().getWebView().getSettings().getUserAgentString()
            : "";
        String guessed = URLUtil.guessFileName(url, null, mimeType);
        String safeName = sanitizeFilename(filename, guessed);
        String resolvedMime = resolveMimeType(mimeType, safeName);

        if (!expectedSha256.isEmpty() && ("application/vnd.android.package-archive".equals(resolvedMime) || safeName.toLowerCase(Locale.US).endsWith(".apk"))) {
            // Only the direct distribution uses this verified self-update path.
            // Ordinary chat attachments and gallery downloads stay independent.
            if (BuildConfig.JDLX_PLAY) {
                call.reject("This app receives updates from Google Play.");
                return;
            }
            final Context ctx = getContext();
            final String finalUrl = url;
            final String finalName = safeName;
            final String finalMime = resolvedMime;
            final String finalUa = userAgent;
            final String finalSha = expectedSha256;
            IO_EXECUTOR.execute(() -> {
                try {
                    String actualSha = downloadVerifiedApk(ctx, finalUrl, finalName, finalMime, finalUa, finalSha);
                    JSObject ret = new JSObject();
                    ret.put("filename", finalName);
                    ret.put("savedTo", "downloads");
                    ret.put("verified", true);
                    ret.put("sha256", actualSha);
                    call.resolve(ret);
                } catch (SecurityException e) {
                    call.reject("Download verification failed: " + e.getMessage());
                } catch (Exception e) {
                    String msg = e.getMessage() == null ? "Network error" : e.getMessage();
                    if (msg.toLowerCase(Locale.US).contains("checksum") || msg.toLowerCase(Locale.US).contains("integrity")) {
                        call.reject("Download verification failed: " + msg);
                    } else {
                        call.reject("Download failed: " + msg);
                    }
                }
            });
            return;
        }

        // Gallery-bound media streams into MediaStore (guaranteed visible in
        // Photos/Gallery). Any failure falls back to the DownloadManager
        // path below, so behavior is never worse than before this change.
        if (DESTINATION_GALLERY.equals(destination) && isMediaMime(resolvedMime)) {
            final Context ctx = getContext();
            final String finalMime = resolvedMime;
            final String finalUrl = url;
            final String finalName = safeName;
            final String finalUa = userAgent;
            IO_EXECUTOR.execute(() -> {
                try {
                    downloadToGallery(ctx, finalUrl, finalName, finalMime, finalUa);
                    JSObject ret = new JSObject();
                    ret.put("filename", finalName);
                    ret.put("savedTo", DESTINATION_GALLERY);
                    call.resolve(ret);
                } catch (Exception e) {
                    try {
                        String savedName = enqueueUrlDownload(ctx, finalUrl, finalName, finalMime, finalUa, null, DESTINATION_GALLERY);
                        JSObject ret = new JSObject();
                        ret.put("filename", savedName);
                        ret.put("savedTo", DESTINATION_GALLERY);
                        call.resolve(ret);
                    } catch (Exception fallbackError) {
                        call.reject("Download failed: " + fallbackError.getMessage());
                    }
                }
            });
            return;
        }

        try {
            String savedName = enqueueUrlDownload(getContext(), url, filename, mimeType, userAgent, null, destination);
            JSObject ret = new JSObject();
            ret.put("filename", savedName);
            ret.put("savedTo", DESTINATION_APP.equals(destination) && isMediaMime(resolvedMime) ? DESTINATION_APP : "downloads");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Download failed: " + e.getMessage());
        }
        } catch (Throwable t) {
            try { call.reject("Download failed: " + t.getMessage()); } catch (Throwable ignored) {}
        }
    }

    @PluginMethod
    public void saveBase64File(PluginCall call) {
        String base64 = call.getString("base64", "");
        String rawFilename = call.getString("filename", "JDLX_File");
        String rawMime = call.getString("mimeType", "");
        String destinationParam = call.getString("destination", "");
        if (destinationParam != null && destinationParam.isEmpty()) destinationParam = null;

        if (base64 == null || base64.isEmpty()) {
            call.reject("File data is empty");
            return;
        }

        final String safeName = sanitizeFilename(rawFilename, "JDLX_File");
        final String mimeType = resolveMimeType(rawMime, safeName);
        final String destination = destinationParam != null
            ? (DESTINATION_APP.equals(destinationParam) ? DESTINATION_APP : DESTINATION_GALLERY)
            : readDestination(getContext());
        writeDestination(getContext(), destination);
        final Context ctx = getContext();

        IO_EXECUTOR.execute(() -> {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                boolean media = isMediaMime(mimeType);

                // App-only mode: app-private external files (never indexed
                // by Gallery apps), no permission required on any API level.
                if (media && DESTINATION_APP.equals(destination)) {
                    File baseDir = ctx.getExternalFilesDir(mediaPublicDir(mimeType));
                    if (baseDir == null) baseDir = ctx.getFilesDir();
                    File dir = new File(baseDir, GALLERY_SUBDIR);
                    if (!dir.exists()) dir.mkdirs();
                    File outFile = new File(dir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(data);
                        fos.flush();
                    }
                    JSObject ret = new JSObject();
                    ret.put("filename", safeName);
                    ret.put("savedTo", DESTINATION_APP);
                    call.resolve(ret);
                    return;
                }

                // Gallery mode for media: public Pictures/Movies collection.
                if (media && DESTINATION_GALLERY.equals(destination)) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        ContentResolver resolver = ctx.getContentResolver();
                        ContentValues values = new ContentValues();
                        values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                        values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                        values.put(MediaStore.MediaColumns.RELATIVE_PATH, mediaPublicDir(mimeType) + "/" + GALLERY_SUBDIR);
                        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                        Uri collection = isVideoMime(mimeType)
                            ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                            : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                        Uri itemUri = resolver.insert(collection, values);
                        if (itemUri == null) {
                            throw new IllegalStateException("Could not create gallery entry");
                        }
                        try (OutputStream out = resolver.openOutputStream(itemUri)) {
                            if (out == null) {
                                throw new IllegalStateException("Could not open output stream");
                            }
                            out.write(data);
                            out.flush();
                        } catch (Exception writeErr) {
                            try { resolver.delete(itemUri, null, null); } catch (Throwable ignored) {}
                            throw writeErr;
                        }
                        values.clear();
                        values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                        resolver.update(itemUri, values, null, null);

                        JSObject ret = new JSObject();
                        ret.put("filename", safeName);
                        ret.put("savedTo", DESTINATION_GALLERY);
                        call.resolve(ret);
                        return;
                    }
                    if (hasGalleryWritePermission(ctx)) {
                        @SuppressWarnings("deprecation")
                        File dir = new File(Environment.getExternalStoragePublicDirectory(mediaPublicDir(mimeType)), GALLERY_SUBDIR);
                        if (!dir.exists()) dir.mkdirs();
                        File outFile = new File(dir, safeName);
                        try (FileOutputStream fos = new FileOutputStream(outFile)) {
                            fos.write(data);
                            fos.flush();
                        }
                        try {
                            android.media.MediaScannerConnection.scanFile(
                                ctx, new String[] { outFile.getAbsolutePath() }, new String[] { mimeType }, null);
                        } catch (Throwable ignored) {
                            /* scan is best-effort */
                        }
                        JSObject ret = new JSObject();
                        ret.put("filename", safeName);
                        ret.put("savedTo", DESTINATION_GALLERY);
                        call.resolve(ret);
                        return;
                    }
                    // No gallery permission on a pre-Android-10 device: fall
                    // through to the legacy Downloads/share behavior below.
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = ctx.getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (itemUri == null) {
                        throw new IllegalStateException("Could not create MediaStore entry");
                    }
                    try (OutputStream out = resolver.openOutputStream(itemUri)) {
                        if (out == null) {
                            throw new IllegalStateException("Could not open output stream");
                        }
                        out.write(data);
                        out.flush();
                    } catch (Exception writeErr) {
                        try { resolver.delete(itemUri, null, null); } catch (Throwable ignored) {}
                        throw writeErr;
                    }
                    values.clear();
                    values.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(itemUri, values, null, null);

                    JSObject ret = new JSObject();
                    ret.put("filename", safeName);
                    ret.put("savedTo", "downloads");
                    call.resolve(ret);
                    return;
                }

                // Android 7.0 - 9 (API 24-28): store temporarily in cache and open system save/share sheet.
                File exportDir = new File(ctx.getCacheDir(), "exports");
                if (!exportDir.exists() && !exportDir.mkdirs()) {
                    throw new IllegalStateException("Could not create export directory");
                }
                File outFile = new File(exportDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(data);
                    fos.flush();
                }
                Uri contentUri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", outFile);
                Intent share = new Intent(Intent.ACTION_SEND);
                share.setType(mimeType);
                share.putExtra(Intent.EXTRA_STREAM, contentUri);
                share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Intent chooser = Intent.createChooser(share, "Save or Share File");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(chooser);

                JSObject ret = new JSObject();
                ret.put("filename", safeName);
                ret.put("savedTo", "shared");
                call.resolve(ret);
            } catch (Throwable e) {
                try { call.reject("Could not save file: " + e.getMessage()); } catch (Throwable ignored) {}
            }
        });
    }

    // ── App Storage Inspection & Cleanup (Manage Storage) ──────────────────

    private static File resolvePrivateBucketDir(Context ctx, String bucket) {
        if ("pictures".equals(bucket)) {
            File base = ctx.getExternalFilesDir(Environment.DIRECTORY_PICTURES);
            return base != null ? new File(base, GALLERY_SUBDIR) : null;
        }
        if ("movies".equals(bucket)) {
            File base = ctx.getExternalFilesDir(Environment.DIRECTORY_MOVIES);
            return base != null ? new File(base, GALLERY_SUBDIR) : null;
        }
        if ("ext_downloads".equals(bucket)) {
            return ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        }
        if ("files_downloads".equals(bucket)) {
            return new File(ctx.getFilesDir(), "downloads");
        }
        if ("files_pictures".equals(bucket)) {
            return new File(ctx.getFilesDir(), GALLERY_SUBDIR);
        }
        return null;
    }

    private static String classifyPrivateFileKind(String name) {
        String lower = name == null ? "" : name.toLowerCase(Locale.US);
        if (lower.endsWith(".mp4") || lower.endsWith(".mov") || lower.endsWith(".webm") || lower.endsWith(".mkv")) {
            return "video";
        }
        if (lower.endsWith(".mp3") || lower.endsWith(".m4a") || lower.endsWith(".aac") || lower.endsWith(".ogg") || lower.endsWith(".wav")) {
            return "audio";
        }
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".png") || lower.endsWith(".webp") || lower.endsWith(".gif") || lower.endsWith(".avif") || lower.endsWith(".heic")) {
            return "image";
        }
        return "document";
    }

    private static long[] measureDirectoryTree(File dir, int depth) {
        long bytes = 0L;
        long count = 0L;
        if (dir == null || !dir.exists() || depth > 8) return new long[] { 0L, 0L };
        File[] children = dir.listFiles();
        if (children == null) return new long[] { 0L, 0L };
        for (File child : children) {
            if (child.isFile()) {
                bytes += Math.max(0L, child.length());
                count += 1L;
            } else if (child.isDirectory()) {
                long[] sub = measureDirectoryTree(child, depth + 1);
                bytes += sub[0];
                count += sub[1];
            }
        }
        return new long[] { bytes, count };
    }

    private static long clearDirectoryContents(File dir, int depth) {
        long freed = 0L;
        if (dir == null || !dir.exists() || depth > 8) return 0L;
        File[] children = dir.listFiles();
        if (children == null) return 0L;
        for (File child : children) {
            if (child.isDirectory()) {
                freed += clearDirectoryContents(child, depth + 1);
                try { child.delete(); } catch (Throwable ignored) {}
            } else if (child.isFile()) {
                long len = Math.max(0L, child.length());
                try {
                    if (child.delete()) freed += len;
                } catch (Throwable ignored) {}
            }
        }
        return freed;
    }

    @PluginMethod
    public void getStorageBreakdown(PluginCall call) {
        final Context ctx = getContext();
        IO_EXECUTOR.execute(() -> {
            try {
                long privateBytes = 0L;
                int privateCount = 0;
                JSArray privateFiles = new JSArray();
                String[] buckets = new String[] { "pictures", "movies", "ext_downloads", "files_downloads", "files_pictures" };
                for (String bucket : buckets) {
                    File dir = resolvePrivateBucketDir(ctx, bucket);
                    if (dir == null || !dir.isDirectory()) continue;
                    File[] children = dir.listFiles();
                    if (children == null) continue;
                    for (File f : children) {
                        if (!f.isFile()) continue;
                        long len = Math.max(0L, f.length());
                        privateBytes += len;
                        privateCount += 1;
                        JSObject item = new JSObject();
                        item.put("id", bucket + ":" + f.getName());
                        item.put("bucket", bucket);
                        item.put("name", f.getName());
                        item.put("bytes", len);
                        item.put("kind", classifyPrivateFileKind(f.getName()));
                        item.put("lastModified", f.lastModified());
                        privateFiles.put(item);
                    }
                }

                long[] intCache = measureDirectoryTree(ctx.getCacheDir(), 0);
                long[] extCache = measureDirectoryTree(ctx.getExternalCacheDir(), 0);
                long cacheBytes = intCache[0] + extCache[0];
                long cacheCount = intCache[1] + extCache[1];

                long deviceFreeBytes = 0L;
                long deviceTotalBytes = 0L;
                try {
                    StatFs stat = new StatFs(ctx.getFilesDir().getAbsolutePath());
                    deviceFreeBytes = stat.getAvailableBytes();
                    deviceTotalBytes = stat.getTotalBytes();
                } catch (Throwable ignored) {}

                JSObject ret = new JSObject();
                ret.put("privateFilesBytes", privateBytes);
                ret.put("privateFilesCount", privateCount);
                ret.put("privateFiles", privateFiles);
                ret.put("cacheBytes", cacheBytes);
                ret.put("cacheCount", cacheCount);
                ret.put("deviceFreeBytes", deviceFreeBytes);
                ret.put("deviceTotalBytes", deviceTotalBytes);
                ret.put("downloadDestination", readDestination(ctx));
                call.resolve(ret);
            } catch (Throwable e) {
                try { call.reject("Could not inspect storage: " + e.getMessage()); } catch (Throwable ignored) {}
            }
        });
    }

    @PluginMethod
    public void deleteAppPrivateFiles(PluginCall call) {
        final Context ctx = getContext();
        final JSArray items = call.getArray("items");
        if (items == null || items.length() == 0) {
            JSObject empty = new JSObject();
            empty.put("deletedCount", 0);
            empty.put("freedBytes", 0L);
            call.resolve(empty);
            return;
        }
        IO_EXECUTOR.execute(() -> {
            try {
                int deletedCount = 0;
                long freedBytes = 0L;
                for (int i = 0; i < items.length(); i++) {
                    Object rawObj = items.opt(i);
                    if (!(rawObj instanceof org.json.JSONObject)) continue;
                    org.json.JSONObject entry = (org.json.JSONObject) rawObj;
                    String bucket = entry.optString("bucket", "");
                    String name = entry.optString("name", "");
                    if (name.isEmpty() || ".".equals(name) || "..".equals(name) || name.contains("/") || name.contains("\\")) continue;
                    File dir = resolvePrivateBucketDir(ctx, bucket);
                    if (dir == null || !dir.isDirectory()) continue;
                    File target = new File(dir, name);
                    String dirCanon = dir.getCanonicalPath();
                    String targetCanon = target.getCanonicalPath();
                    if (!targetCanon.startsWith(dirCanon + File.separator) || !target.isFile()) continue;
                    long len = Math.max(0L, target.length());
                    if (target.delete()) {
                        deletedCount += 1;
                        freedBytes += len;
                    }
                }
                JSObject ret = new JSObject();
                ret.put("deletedCount", deletedCount);
                ret.put("freedBytes", freedBytes);
                call.resolve(ret);
            } catch (Throwable e) {
                try { call.reject("Could not delete files: " + e.getMessage()); } catch (Throwable ignored) {}
            }
        });
    }

    @PluginMethod
    public void clearAppCache(PluginCall call) {
        final Context ctx = getContext();
        IO_EXECUTOR.execute(() -> {
            try {
                long freed = 0L;
                freed += clearDirectoryContents(ctx.getCacheDir(), 0);
                freed += clearDirectoryContents(ctx.getExternalCacheDir(), 0);
                JSObject ret = new JSObject();
                ret.put("freedBytes", freed);
                call.resolve(ret);
            } catch (Throwable e) {
                try { call.reject("Could not clear app cache: " + e.getMessage()); } catch (Throwable ignored) {}
            }
        });
    }
}
