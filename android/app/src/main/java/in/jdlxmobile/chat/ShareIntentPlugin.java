package in.jdlxmobile.chat;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Receives external Android share intents (ACTION_SEND / ACTION_SEND_MULTIPLE)
 * so JDLX Chat appears in the system Share Sheet like WhatsApp for photos,
 * videos, audio, PDFs/documents, and text/links.
 *
 * Security & lifecycle invariants:
 * - Copies only content:// URIs immediately into app-private
 *   cacheDir/shared_incoming/ before temporary URI read grants expire.
 * - Rejects external file:// URIs to prevent confused-deputy local file reads.
 * - Caps batch count (10) and per-file size (60 MB) with canonical path checks.
 * - Scrubs the handled Intent so rotation/relaunch never replays a share.
 * - Never logs shared text, URLs, filenames, credentials, or user data.
 */
@CapacitorPlugin(name = "ShareIntent")
public class ShareIntentPlugin extends Plugin {

    private static final String SHARE_DIR_NAME = "shared_incoming";
    private static final int MAX_SHARED_FILES = 10;
    private static final long MAX_SHARED_FILE_BYTES = 60L * 1024L * 1024L;
    private static final long MAX_SHARED_TOTAL_BYTES = 100L * 1024L * 1024L;
    private static final long STALE_FILE_AGE_MS = 2L * 60L * 60L * 1000L;

    private static final ExecutorService COPY_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Object LOCK = new Object();
    private static final AtomicInteger IN_FLIGHT_COPIES = new AtomicInteger(0);

    private static volatile ShareIntentPlugin instance;
    private static JSObject pendingShare;

    @Override
    public void load() {
        super.load();
        instance = this;
        Context ctx = getContext();
        if (ctx != null) {
            COPY_EXECUTOR.execute(() -> cleanupStaleFilesInternal(ctx.getApplicationContext()));
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) {
            instance = null;
        }
        super.handleOnDestroy();
    }

    /**
     * Entry point called from MainActivity.onCreate() and onNewIntent().
     * Captures ACTION_SEND / ACTION_SEND_MULTIPLE, scrubs the intent, and
     * stages content:// streams on a background thread.
     */
    public static void captureIntent(Activity activity, Intent intent) {
        if (activity == null || intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return;
        }

        final Context appCtx = activity.getApplicationContext();
        final ContentResolver resolver = appCtx.getContentResolver();
        final String fallbackMime = normalizeMime(intent.getType());
        final String rawSubject = readSafeExtraString(intent, Intent.EXTRA_SUBJECT);
        final String rawText = readSafeExtraString(intent, Intent.EXTRA_TEXT);
        final List<Uri> contentUris = extractContentUris(intent, action);

        // Scrub immediately so orientation changes or Recents relaunches do not replay it.
        intent.setAction(Intent.ACTION_MAIN);
        intent.removeExtra(Intent.EXTRA_STREAM);
        intent.removeExtra(Intent.EXTRA_TEXT);
        intent.removeExtra(Intent.EXTRA_SUBJECT);
        intent.setClipData(null);

        if (contentUris.isEmpty() && rawText.isEmpty() && rawSubject.isEmpty()) {
            return;
        }

        final String shareId = UUID.randomUUID().toString();
        IN_FLIGHT_COPIES.incrementAndGet();
        COPY_EXECUTOR.execute(() -> {
            JSObject payload = null;
            try {
                File shareDir = new File(appCtx.getCacheDir(), SHARE_DIR_NAME);
                if (!shareDir.exists() && !shareDir.mkdirs()) {
                    shareDir = appCtx.getCacheDir();
                }
                String canonicalDir = shareDir.getCanonicalPath();

                JSArray filesArray = new JSArray();
                int skippedOversized = 0;
                int skippedBatchLimit = 0;
                int skippedUnsupported = 0;
                long totalCopiedBytes = 0L;

                int limit = Math.min(contentUris.size(), MAX_SHARED_FILES);
                int skippedCount = Math.max(0, contentUris.size() - limit);
                for (int i = 0; i < limit; i++) {
                    long remainingBytes = MAX_SHARED_TOTAL_BYTES - totalCopiedBytes;
                    if (remainingBytes <= 0L) {
                        skippedBatchLimit += 1;
                        continue;
                    }
                    Uri uri = contentUris.get(i);
                    CopyResult copied = copyContentUri(
                        resolver, uri, shareDir, canonicalDir, fallbackMime, shareId, i, remainingBytes
                    );
                    if (copied.oversized) {
                        skippedOversized += 1;
                    } else if (copied.batchLimited) {
                        skippedBatchLimit += 1;
                    } else if (copied.fileObj != null) {
                        totalCopiedBytes += copied.byteSize;
                        filesArray.put(copied.fileObj);
                    } else {
                        skippedUnsupported += 1;
                    }
                }

                boolean hasSkippedItems = skippedOversized > 0 || skippedBatchLimit > 0
                    || skippedCount > 0 || skippedUnsupported > 0;
                if (filesArray.length() == 0 && rawText.isEmpty() && rawSubject.isEmpty() && !hasSkippedItems) {
                    return;
                }

                payload = new JSObject();
                payload.put("id", shareId);
                if (!rawSubject.isEmpty()) payload.put("title", rawSubject);
                if (!rawText.isEmpty()) payload.put("text", rawText);
                payload.put("files", filesArray);
                if (skippedOversized > 0) payload.put("skippedOversized", skippedOversized);
                if (skippedBatchLimit > 0) payload.put("skippedBatchLimit", skippedBatchLimit);
                if (skippedCount > 0) payload.put("skippedCount", skippedCount);
                if (skippedUnsupported > 0) payload.put("skippedUnsupported", skippedUnsupported);

                synchronized (LOCK) {
                    // Replace any unconsumed previous share and drop its temp files safely.
                    if (pendingShare != null) {
                        deleteShareFilesInternal(appCtx, pendingShare);
                    }
                    pendingShare = payload;
                }
            } catch (Throwable ignored) {
                /* best-effort; never crash activity startup on malformed external intents */
            } finally {
                IN_FLIGHT_COPIES.decrementAndGet();
                ShareIntentPlugin live = instance;
                if (live != null && payload != null) {
                    JSObject eventData = new JSObject();
                    eventData.put("id", payload.getString("id"));
                    live.notifyListeners("shareReceived", eventData, true);
                }
            }
        });
    }

    @PluginMethod
    public void getPendingShare(PluginCall call) {
        COPY_EXECUTOR.execute(() -> {
            JSObject result = new JSObject();
            synchronized (LOCK) {
                result.put("share", pendingShare);
                result.put("copying", IN_FLIGHT_COPIES.get() > 0);
            }
            call.resolve(result);
        });
    }

    @PluginMethod
    public void clearPendingShare(PluginCall call) {
        final String targetId = call.getString("id");
        final boolean deleteFiles = Boolean.TRUE.equals(call.getBoolean("deleteFiles", false));
        final Context appCtx = getContext() != null ? getContext().getApplicationContext() : null;
        COPY_EXECUTOR.execute(() -> {
            synchronized (LOCK) {
                if (pendingShare != null) {
                    String currentId = pendingShare.getString("id");
                    if (targetId == null || targetId.isEmpty() || targetId.equals(currentId)) {
                        if (deleteFiles && appCtx != null) {
                            deleteShareFilesInternal(appCtx, pendingShare);
                        }
                        pendingShare = null;
                    }
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void deleteStagedFiles(PluginCall call) {
        JSArray paths = call.getArray("paths");
        Context ctx = getContext();
        if (ctx == null || paths == null) {
            call.resolve();
            return;
        }
        final Context appCtx = ctx.getApplicationContext();
        final List<String> pathList = new ArrayList<>();
        try {
            for (int i = 0; i < paths.length(); i++) {
                String p = paths.optString(i, null);
                if (p != null && !p.isEmpty()) pathList.add(p);
            }
        } catch (Throwable ignored) {
            /* ignore malformed path entries */
        }
        COPY_EXECUTOR.execute(() -> {
            deleteExplicitPathsInternal(appCtx, pathList);
            call.resolve();
        });
    }

    private static String readSafeExtraString(Intent intent, String key) {
        try {
            CharSequence cs = intent.getCharSequenceExtra(key);
            if (cs == null) return "";
            String text = cs.toString().trim();
            return text.length() > 12_000 ? text.substring(0, 12_000) : text;
        } catch (Throwable ignored) {
            return "";
        }
    }

    private static List<Uri> extractContentUris(Intent intent, String action) {
        Set<Uri> unique = new LinkedHashSet<>();
        try {
            if (Intent.ACTION_SEND.equals(action)) {
                Uri stream = getParcelableUri(intent, Intent.EXTRA_STREAM);
                if (isAllowedContentUri(stream)) unique.add(stream);
            } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
                List<Uri> streams = getParcelableUriList(intent, Intent.EXTRA_STREAM);
                if (streams != null) {
                    for (Uri u : streams) {
                        if (isAllowedContentUri(u)) unique.add(u);
                    }
                }
            }
            ClipData clip = intent.getClipData();
            if (clip != null) {
                int count = Math.min(clip.getItemCount(), MAX_SHARED_FILES + 5);
                for (int i = 0; i < count; i++) {
                    ClipData.Item item = clip.getItemAt(i);
                    Uri u = item != null ? item.getUri() : null;
                    if (isAllowedContentUri(u)) unique.add(u);
                }
            }
        } catch (Throwable ignored) {
            /* ignore unreadable external extras */
        }
        return new ArrayList<>(unique);
    }

    @SuppressWarnings("deprecation")
    private static Uri getParcelableUri(Intent intent, String key) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(key, Uri.class);
        }
        return intent.getParcelableExtra(key);
    }

    @SuppressWarnings("deprecation")
    private static List<Uri> getParcelableUriList(Intent intent, String key) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableArrayListExtra(key, Uri.class);
        }
        return intent.getParcelableArrayListExtra(key);
    }

    private static boolean isAllowedContentUri(Uri uri) {
        return uri != null && ContentResolver.SCHEME_CONTENT.equalsIgnoreCase(uri.getScheme());
    }

    private static String normalizeMime(String raw) {
        if (raw == null) return "";
        int semi = raw.indexOf(';');
        String clean = (semi > 0 ? raw.substring(0, semi) : raw).trim().toLowerCase(Locale.US);
        if (clean.isEmpty() || clean.equals("*/*") || clean.endsWith("/*")) return "";
        return clean;
    }

    private static String queryDisplayName(ContentResolver resolver, Uri uri) {
        try (Cursor c = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = c.getString(idx);
                    if (name != null && !name.trim().isEmpty()) return name.trim();
                }
            }
        } catch (Throwable ignored) {
            /* fallback below */
        }
        String last = uri.getLastPathSegment();
        return last == null ? "" : last;
    }

    private static String ensureExtension(String filename, String mimeType) {
        if (filename.indexOf('.') > 0) return filename;
        if (mimeType == null || mimeType.isEmpty()) return filename;
        String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType);
        if (ext == null || ext.isEmpty()) return filename;
        return filename + "." + ext.toLowerCase(Locale.US);
    }

    private static final class CopyResult {
        final JSObject fileObj;
        final boolean oversized;
        final boolean batchLimited;
        final long byteSize;

        CopyResult(JSObject fileObj, boolean oversized, boolean batchLimited, long byteSize) {
            this.fileObj = fileObj;
            this.oversized = oversized;
            this.batchLimited = batchLimited;
            this.byteSize = byteSize;
        }
    }

    private static CopyResult copyContentUri(
        ContentResolver resolver,
        Uri uri,
        File shareDir,
        String canonicalDir,
        String fallbackMime,
        String shareId,
        int index,
        long remainingBatchBytes
    ) {
        String rawMime = "";
        try {
            rawMime = normalizeMime(resolver.getType(uri));
        } catch (Throwable ignored) {
            /* fallback below */
        }
        String rawName = queryDisplayName(resolver, uri);
        String resolvedMime = FileDownloadPlugin.resolveMimeType(
            !rawMime.isEmpty() ? rawMime : fallbackMime,
            rawName
        );
        String fallbackBase = resolvedMime.startsWith("image/") ? "shared_image_" + (index + 1)
            : resolvedMime.startsWith("video/") ? "shared_video_" + (index + 1)
            : resolvedMime.startsWith("audio/") ? "shared_audio_" + (index + 1)
            : "shared_file_" + (index + 1);
        String safeName = FileDownloadPlugin.sanitizeFilename(ensureExtension(rawName, resolvedMime), fallbackBase);
        safeName = ensureExtension(safeName, resolvedMime);

        File target = new File(shareDir, shareId + "_" + index + "_" + safeName);
        try {
            String canonicalTarget = target.getCanonicalPath();
            if (!canonicalTarget.startsWith(canonicalDir + File.separator)) {
                return new CopyResult(null, false, false, 0L);
            }
        } catch (Throwable ignored) {
            return new CopyResult(null, false, false, 0L);
        }

        long totalBytes = 0L;
        boolean oversized = false;
        boolean batchLimited = false;
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) return new CopyResult(null, false, false, 0L);
            try (FileOutputStream out = new FileOutputStream(target)) {
                byte[] buffer = new byte[16 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    totalBytes += read;
                    if (totalBytes > MAX_SHARED_FILE_BYTES) {
                        oversized = true;
                        break;
                    }
                    if (totalBytes > remainingBatchBytes) {
                        batchLimited = true;
                        break;
                    }
                    out.write(buffer, 0, read);
                }
                out.flush();
            }
        } catch (Throwable ignored) {
            //noinspection ResultOfMethodCallIgnored
            target.delete();
            return new CopyResult(null, false, false, 0L);
        }

        if (oversized || batchLimited || totalBytes <= 0L) {
            //noinspection ResultOfMethodCallIgnored
            target.delete();
            return new CopyResult(null, oversized, batchLimited, 0L);
        }

        JSObject fileObj = new JSObject();
        fileObj.put("id", shareId + "_" + index);
        fileObj.put("name", safeName);
        fileObj.put("mimeType", resolvedMime);
        fileObj.put("size", totalBytes);
        fileObj.put("path", target.getAbsolutePath());
        return new CopyResult(fileObj, false, false, totalBytes);
    }

    private static void deleteShareFilesInternal(Context appCtx, JSObject shareObj) {
        if (shareObj == null) return;
        org.json.JSONArray files = shareObj.optJSONArray("files");
        if (files == null) return;
        List<String> paths = new ArrayList<>();
        for (int i = 0; i < files.length(); i++) {
            try {
                org.json.JSONObject item = files.optJSONObject(i);
                if (item != null) {
                    String p = item.optString("path", "");
                    if (!p.isEmpty()) paths.add(p);
                }
            } catch (Throwable ignored) {
                /* ignore */
            }
        }
        deleteExplicitPathsInternal(appCtx, paths);
    }

    private static void deleteExplicitPathsInternal(Context appCtx, List<String> paths) {
        if (appCtx == null || paths == null || paths.isEmpty()) return;
        try {
            File shareDir = new File(appCtx.getCacheDir(), SHARE_DIR_NAME);
            String canonicalDir = shareDir.getCanonicalPath() + File.separator;
            for (String p : paths) {
                if (p == null || p.isEmpty()) continue;
                try {
                    File f = new File(p);
                    if (f.getCanonicalPath().startsWith(canonicalDir) && f.isFile()) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                } catch (Throwable ignored) {
                    /* ignore */
                }
            }
        } catch (Throwable ignored) {
            /* ignore */
        }
    }

    private static void cleanupStaleFilesInternal(Context appCtx) {
        try {
            File shareDir = new File(appCtx.getCacheDir(), SHARE_DIR_NAME);
            if (!shareDir.isDirectory()) return;
            File[] children = shareDir.listFiles();
            if (children == null) return;
            long cutoff = System.currentTimeMillis() - STALE_FILE_AGE_MS;
            for (File child : children) {
                if (child.isFile() && child.lastModified() < cutoff) {
                    //noinspection ResultOfMethodCallIgnored
                    child.delete();
                }
            }
        } catch (Throwable ignored) {
            /* ignore */
        }
    }
}
