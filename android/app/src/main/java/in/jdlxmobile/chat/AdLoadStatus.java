package in.jdlxmobile.chat;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** One placement's outcomes for this session. Accessed on the Android UI thread. */
final class AdLoadStatus {
    // Start.io 5.5.2 SDKException formats HTTP errors as "GET <uri>, status 204, retry".
    // Match the status field, never a number embedded in the URI or an identifier.
    private static final Pattern HTTP_STATUS = Pattern.compile(
        "(?:,\\s*status\\s*:?\\s*|^http(?:/\\d\\.\\d)?\\s+|^status\\s*:?\\s*)([1-5]\\d{2})(?:,\\s*retry)?$"
    );

    private String result = "idle";
    private String completed;

    void start() {
        result = "loading";
    }

    void finish(String outcome) {
        completed = result = outcome;
    }

    void cancel() {
        // Opening the drawer or navigating to About stops a pending retry.
        // Keep the previous completed response available for inspection.
        if ("loading".equals(result)) result = completed == null ? "cancelled" : completed;
    }

    String result() {
        return result;
    }

    // Return only fixed categories and HTTP status codes, never the SDK's raw message.
    static String failure(String message) {
        String error = message == null ? "" : message.trim().toLowerCase(Locale.ROOT);
        if (error.isEmpty()) return "no-details";
        Matcher status = HTTP_STATUS.matcher(error);
        if (status.find()) return "http-" + status.group(1);
        if (error.startsWith("get http") || error.startsWith("post http")) return "transport";
        if (error.contains("no fill") || error.contains("no_fill") || error.contains("nofill")) return "no-fill";
        if (error.contains("no response")) return "no-response";
        if (error.contains("empty ad") || error.contains("empty response")
            || error.contains("no ads to load") || error.contains("no banner received")) return "empty";
        if (error.contains("unexpected ad") || error.contains("error parsing width")) return "invalid-ad";
        if (error.contains("webview failed")) return "webview";
        if (error.contains("unknownhost") || error.contains("unable to resolve host")) return "dns";
        if (error.contains("sslhandshake") || error.contains("certificate")) return "tls";
        if (error.contains("timeout") || error.contains("timed out")) return "timeout";
        if (error.contains("network") || error.contains("connection")) return "network";
        if (error.contains("not enough room")) return "size";
        if (error.contains("app id") || error.contains("app_id")) return "app-id";
        if (error.contains("disabled")) return "disabled";
        if (error.contains("currently being loaded")) return "busy";
        return "failed";
    }
}
