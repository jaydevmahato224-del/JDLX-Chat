package in.jdlxmobile.chat;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Rect;
import android.graphics.RectF;
import android.net.Uri;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/**
 * Safely resolves, downloads, center-crops, and circular-masks a caller or
 * group avatar for native Android call notifications (ongoing CallStyle and
 * incoming call alerts). Enforces scheme/host checks, bounded byte reads,
 * validated redirects, and /api/media-proxy fallback for /static/uploads URLs.
 */
final class CallAvatarLoader {

    private static final int CONNECT_TIMEOUT_MS = 5_000;
    private static final int READ_TIMEOUT_MS = 5_000;
    private static final int MAX_BYTES = 4 * 1024 * 1024;
    private static final int MAX_REDIRECTS = 3;

    private CallAvatarLoader() { }

    static List<String> resolveUrlCandidates(Context context, String raw) {
        List<String> candidates = new ArrayList<>();
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) return candidates;

        String lower = value.toLowerCase();
        if (lower.startsWith("data:")
            || lower.startsWith("blob:")
            || lower.startsWith("file:")
            || lower.startsWith("content:")
            || lower.startsWith("javascript:")) {
            return candidates;
        }

        String apiBase = context != null
            ? CallNotificationHelper.prefs(context).getString(
                CallNotificationHelper.PREF_API_BASE,
                CallNotificationHelper.DEFAULT_API_BASE
            )
            : CallNotificationHelper.DEFAULT_API_BASE;
        String origin = backendOrigin(apiBase);
        if (origin == null) origin = backendOrigin(CallNotificationHelper.DEFAULT_API_BASE);

        String resolved;
        if (value.startsWith("https://") || value.startsWith("http://")) {
            resolved = value;
        } else if (value.startsWith("//")) {
            resolved = "https:" + value;
        } else if (origin != null) {
            resolved = value.startsWith("/") ? (origin + value) : (origin + "/" + value);
        } else {
            return candidates;
        }

        if (!isAllowedUrl(resolved, origin)) return candidates;
        candidates.add(resolved);

        // Mirror JS getAvatarCandidates(): fall back from /static/uploads/<file>
        // to /api/media-proxy/<file> while preserving any signed ?m= query.
        if (origin != null) {
            try {
                Uri uri = Uri.parse(resolved);
                String resolvedOrigin = uriOrigin(uri);
                String path = uri.getPath();
                if (origin.equals(resolvedOrigin)
                    && path != null
                    && path.startsWith("/static/uploads/")) {
                    String query = uri.getEncodedQuery();
                    String proxyPath = "/api/media-proxy/" + path.substring("/static/uploads/".length());
                    String proxyUrl = origin + proxyPath + (query != null && !query.isEmpty() ? ("?" + query) : "");
                    if (!candidates.contains(proxyUrl) && isAllowedUrl(proxyUrl, origin)) {
                        candidates.add(proxyUrl);
                    }
                }
            } catch (Exception ignored) {
                /* keep primary candidate only */
            }
        }
        return candidates;
    }

    private static boolean isAllowedUrl(String url, String allowedHttpOrigin) {
        try {
            Uri uri = Uri.parse(url);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null || host.isEmpty()) return false;
            if (uri.getUserInfo() != null && !uri.getUserInfo().isEmpty()) return false;
            if ("https".equalsIgnoreCase(scheme)) return true;
            if ("http".equalsIgnoreCase(scheme) && allowedHttpOrigin != null) {
                return allowedHttpOrigin.equalsIgnoreCase(uriOrigin(uri));
            }
            return false;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static String uriOrigin(Uri uri) {
        if (uri == null) return null;
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if (scheme == null || host == null) return null;
        int port = uri.getPort();
        return scheme.toLowerCase() + "://" + host.toLowerCase() + (port > 0 ? ":" + port : "");
    }

    private static String backendOrigin(String apiBase) {
        try {
            return uriOrigin(Uri.parse(apiBase == null ? "" : apiBase));
        } catch (Exception ignored) {
            return null;
        }
    }

    static Bitmap loadCircularBitmap(Context context, String rawUrl, int targetSizePx) {
        int safeSize = Math.max(64, Math.min(512, targetSizePx));
        List<String> candidates = resolveUrlCandidates(context, rawUrl);
        if (candidates.isEmpty()) return null;

        String apiBase = context != null
            ? CallNotificationHelper.prefs(context).getString(
                CallNotificationHelper.PREF_API_BASE,
                CallNotificationHelper.DEFAULT_API_BASE
            )
            : CallNotificationHelper.DEFAULT_API_BASE;
        String allowedHttpOrigin = backendOrigin(apiBase);
        if (allowedHttpOrigin == null) {
            allowedHttpOrigin = backendOrigin(CallNotificationHelper.DEFAULT_API_BASE);
        }

        for (String url : candidates) {
            Bitmap decoded = downloadBitmap(url, allowedHttpOrigin, safeSize);
            if (decoded != null) {
                Bitmap circular = toCircularSquare(decoded, safeSize);
                if (circular != null && circular != decoded) {
                    decoded.recycle();
                }
                return circular != null ? circular : decoded;
            }
        }
        return null;
    }

    private static Bitmap downloadBitmap(String initialUrl, String allowedHttpOrigin, int targetSizePx) {
        String currentUrl = initialUrl;
        for (int redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
            HttpURLConnection connection = null;
            try {
                if (!isAllowedUrl(currentUrl, allowedHttpOrigin)) return null;
                connection = (HttpURLConnection) new URL(currentUrl).openConnection();
                connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
                connection.setReadTimeout(READ_TIMEOUT_MS);
                connection.setInstanceFollowRedirects(false);
                connection.setRequestProperty("Accept", "image/*");

                int code = connection.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                    String location = connection.getHeaderField("Location");
                    if (location == null || location.trim().isEmpty()) return null;
                    URL next = new URL(new URL(currentUrl), location.trim());
                    currentUrl = next.toString();
                    continue;
                }
                if (code < 200 || code >= 300) return null;

                String contentType = connection.getContentType();
                if (contentType != null && contentType.toLowerCase().startsWith("text/html")) {
                    return null;
                }

                try (InputStream input = connection.getInputStream()) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] chunk = new byte[16 * 1024];
                    int read;
                    int total = 0;
                    while ((read = input.read(chunk)) != -1) {
                        total += read;
                        if (total > MAX_BYTES) return null;
                        out.write(chunk, 0, read);
                    }
                    byte[] bytes = out.toByteArray();
                    if (bytes.length == 0) return null;

                    BitmapFactory.Options bounds = new BitmapFactory.Options();
                    bounds.inJustDecodeBounds = true;
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
                    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;

                    BitmapFactory.Options options = new BitmapFactory.Options();
                    options.inSampleSize = computeSampleSize(bounds.outWidth, bounds.outHeight, targetSizePx);
                    return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
                }
            } catch (Exception ignored) {
                return null;
            } finally {
                if (connection != null) connection.disconnect();
            }
        }
        return null;
    }

    private static int computeSampleSize(int width, int height, int target) {
        int sample = 1;
        int longest = Math.max(width, height);
        while (longest / (sample * 2) >= target) {
            sample *= 2;
        }
        return sample;
    }

    private static Bitmap toCircularSquare(Bitmap source, int size) {
        try {
            Bitmap output = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(output);
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);

            // Center-crop rectangle from the source image so non-square photos never stretch.
            int srcW = source.getWidth();
            int srcH = source.getHeight();
            int cropSize = Math.min(srcW, srcH);
            int left = (srcW - cropSize) / 2;
            int top = (srcH - cropSize) / 2;
            Rect srcRect = new Rect(left, top, left + cropSize, top + cropSize);
            RectF dstRect = new RectF(0f, 0f, size, size);

            canvas.drawARGB(0, 0, 0, 0);
            float radius = size / 2f;
            canvas.drawCircle(radius, radius, radius, paint);
            paint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
            canvas.drawBitmap(source, srcRect, dstRect, paint);
            return output;
        } catch (OutOfMemoryError | RuntimeException ignored) {
            return null;
        }
    }
}
