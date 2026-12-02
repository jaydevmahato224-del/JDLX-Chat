package in.jdlxmobile.chat;

import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.URLUtil;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Android download handler supporting http/https URLs via DownloadManager
 * and in-memory Blob/base64 payloads via MediaStore.Downloads (API 29+) or FileProvider.
 */
@CapacitorPlugin(name = "FileDownload")
public class FileDownloadPlugin extends Plugin {

    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();

    static String sanitizeFilename(String rawName, String fallback) {
        String base = rawName == null ? "" : rawName.trim();
        int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
        if (slash >= 0 && slash + 1 < base.length()) {
            base = base.substring(slash + 1);
        }
        base = base.replaceAll("[^A-Za-z0-9._-]+", "_").replaceAll("^[._]+|[._]+$", "");
        if (base.isEmpty()) {
            base = (fallback == null || fallback.isEmpty()) ? "JDLX_File" : fallback;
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

    public static String enqueueUrlDownload(
        Context context,
        String url,
        String requestedFilename,
        String mimeType,
        String userAgent,
        String contentDisposition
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

        try {
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeName);
        } catch (SecurityException se) {
            req.setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, safeName);
        }

        dm.enqueue(req);
        return safeName;
    }

    @PluginMethod
    public void downloadUrl(PluginCall call) {
        String url = call.getString("url", "").trim();
        String filename = call.getString("filename", "");
        String mimeType = call.getString("mimeType", "");

        if (url.isEmpty()) {
            call.reject("URL is required");
            return;
        }

        try {
            String userAgent = getBridge() != null && getBridge().getWebView() != null
                ? getBridge().getWebView().getSettings().getUserAgentString()
                : "";
            String savedName = enqueueUrlDownload(getContext(), url, filename, mimeType, userAgent, null);
            JSObject ret = new JSObject();
            ret.put("filename", savedName);
            ret.put("savedTo", "downloads");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Download failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void saveBase64File(PluginCall call) {
        String base64 = call.getString("base64", "");
        String rawFilename = call.getString("filename", "JDLX_File");
        String rawMime = call.getString("mimeType", "");

        if (base64 == null || base64.isEmpty()) {
            call.reject("File data is empty");
            return;
        }

        final String safeName = sanitizeFilename(rawFilename, "JDLX_File");
        final String mimeType = resolveMimeType(rawMime, safeName);
        final Context ctx = getContext();

        IO_EXECUTOR.execute(() -> {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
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
            } catch (Exception e) {
                call.reject("Could not save file: " + e.getMessage());
            }
        });
    }
}
