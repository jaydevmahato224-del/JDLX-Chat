package in.jdlxmobile.chat;

import android.content.Context;
import android.os.Build;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Persists a sanitized report of the last native crash so it can be
 * forwarded to crash reporting (Sentry) on the next app launch.
 *
 * Safety contract:
 * - The installed handler always chains to the previously registered
 *   handler, so process termination / crash behaviour is unchanged.
 * - Plain file I/O only (no SharedPreferences, which can block during a
 *   crash), and every operation is guarded: reporting must never throw,
 *   hang, or mask the original crash.
 * - Reports contain no chat content, tokens, keys, contacts or user IDs.
 *   Exception messages and stack traces are scrubbed of URLs and
 *   secret-looking values before anything is written.
 * - Only the newest {@link #MAX_REPORTS_KEPT} reports are kept.
 */
public final class NativeCrashReporter {

    private static final String DIR_NAME = "crash_reports";
    private static final String FILE_PREFIX = "crash_";
    private static final String FILE_SUFFIX = ".txt";
    private static final int MAX_REPORTS_KEPT = 3;
    private static final int MAX_MESSAGE_CHARS = 1000;
    private static final int MAX_STACK_CHARS = 8000;
    private static final int MAX_READ_CHARS = 16000;

    private static final Pattern JWT_PATTERN =
        Pattern.compile("eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+");
    private static final Pattern BEARER_PATTERN =
        Pattern.compile("(?i)Bearer\\s+\\S+");
    private static final Pattern URL_PATTERN =
        Pattern.compile("(?i)https?://\\S+");
    private static final Pattern KEY_VALUE_PATTERN = Pattern.compile(
        "(?i)\\b(password|passwd|pwd|refresh[_-]?token|access[_-]?token|auth[_-]?token|chat[_-]?token|token|secret|authorization|api[_-]?key)\\b(\\s*[:=]\\s*)\\S+");
    private static final Pattern LONG_BLOB_PATTERN =
        Pattern.compile("[A-Za-z0-9_-]{40,}");

    private static volatile boolean installed = false;

    private NativeCrashReporter() { }

    public static synchronized void install(Context context) {
        if (installed || context == null) return;
        try {
            Context appContext = context.getApplicationContext();
            if (appContext == null) appContext = context;
            final Context effectiveContext = appContext;
            final Thread.UncaughtExceptionHandler previous =
                Thread.getDefaultUncaughtExceptionHandler();
            Thread.UncaughtExceptionHandler handler = (thread, throwable) -> {
                try {
                    writeReport(effectiveContext, throwable, thread);
                } catch (Throwable ignored) {
                    // Reporting must never mask the original crash.
                }
                if (previous != null) {
                    previous.uncaughtException(thread, throwable);
                } else {
                    try {
                        android.os.Process.killProcess(android.os.Process.myPid());
                    } catch (Throwable ignored) {
                        // Nothing else safe left to do.
                    }
                }
            };
            Thread.setDefaultUncaughtExceptionHandler(handler);
            installed = true;
        } catch (Throwable ignored) {
            installed = false;
        }
    }

    // ── Android shell (file I/O; every path fail-safe) ─────────────────────

    private static void writeReport(Context context, Throwable throwable, Thread thread) {
        try {
            if (context == null || throwable == null) return;
            File dir = crashDir(context);
            if (!dir.exists()) dir.mkdirs();

            String versionName = "";
            int versionCode = 0;
            try {
                android.content.pm.PackageInfo info = context.getPackageManager()
                    .getPackageInfo(context.getPackageName(), 0);
                if (info != null) {
                    versionName = info.versionName == null ? "" : info.versionName;
                    versionCode = (int) info.getLongVersionCode();
                }
            } catch (Throwable ignored) {
                // Version info is best-effort.
            }

            String androidVersion = Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")";
            String report = formatReport(
                throwable, versionName, versionCode, androidVersion,
                Build.MODEL, System.currentTimeMillis(),
                thread != null ? thread.getName() : "");

            File out = new File(dir, FILE_PREFIX + System.currentTimeMillis() + FILE_SUFFIX);
            try (FileOutputStream fos = new FileOutputStream(out)) {
                fos.write(report.getBytes(StandardCharsets.UTF_8));
                fos.flush();
            }
            pruneReports(dir);
        } catch (Throwable ignored) {
            // A failed report write must never affect crash handling.
        }
    }

    static List<String> readPendingReports(Context context) {
        List<String> reports = new ArrayList<>();
        try {
            if (context == null) return reports;
            File[] files = crashDir(context).listFiles(
                (directory, name) -> name.startsWith(FILE_PREFIX) && name.endsWith(FILE_SUFFIX));
            if (files == null || files.length == 0) return reports;
            Arrays.sort(files, Comparator.comparing(File::getName));
            for (File file : files) {
                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
                    StringBuilder sb = new StringBuilder();
                    char[] buffer = new char[4096];
                    int read;
                    while ((read = reader.read(buffer)) != -1) {
                        sb.append(buffer, 0, read);
                        if (sb.length() >= MAX_READ_CHARS) break;
                    }
                    String text = sb.toString().trim();
                    if (!text.isEmpty()) {
                        reports.add(text.length() > MAX_READ_CHARS
                            ? text.substring(0, MAX_READ_CHARS) : text);
                    }
                } catch (Throwable ignored) {
                    // Skip an unreadable report; the rest still deliver.
                }
            }
        } catch (Throwable ignored) {
            // Reading reports is best-effort.
        }
        return reports;
    }

    static void clearPendingReports(Context context) {
        try {
            if (context == null) return;
            File[] files = crashDir(context).listFiles(
                (directory, name) -> name.startsWith(FILE_PREFIX) && name.endsWith(FILE_SUFFIX));
            if (files == null) return;
            for (File file : files) {
                try {
                    file.delete();
                } catch (Throwable ignored) {
                    // Best-effort cleanup.
                }
            }
        } catch (Throwable ignored) {
            // Best-effort cleanup.
        }
    }

    private static File crashDir(Context context) {
        return new File(context.getFilesDir(), DIR_NAME);
    }

    // ── Pure helpers (no Android APIs; JVM unit-testable) ──────────────────

    static void pruneReports(File dir) {
        try {
            if (dir == null) return;
            File[] files = dir.listFiles(
                (directory, name) -> name.startsWith(FILE_PREFIX) && name.endsWith(FILE_SUFFIX));
            if (files == null || files.length <= MAX_REPORTS_KEPT) return;
            Arrays.sort(files, Comparator.comparing(File::getName));
            int toDelete = files.length - MAX_REPORTS_KEPT;
            for (int i = 0; i < toDelete; i++) {
                try {
                    files[i].delete();
                } catch (Throwable ignored) {
                    // Best-effort cleanup.
                }
            }
        } catch (Throwable ignored) {
            // Best-effort cleanup.
        }
    }

    static String scrubMessage(String message) {
        if (message == null) return "";
        String out = message;
        try {
            out = JWT_PATTERN.matcher(out).replaceAll("[REDACTED]");
            out = BEARER_PATTERN.matcher(out).replaceAll("Bearer [REDACTED]");
            out = URL_PATTERN.matcher(out).replaceAll("[REDACTED_URL]");
            out = KEY_VALUE_PATTERN.matcher(out).replaceAll("$1$2[REDACTED]");
            out = LONG_BLOB_PATTERN.matcher(out).replaceAll("[REDACTED]");
        } catch (Throwable ignored) {
            return out;
        }
        return out;
    }

    static String formatReport(Throwable throwable, String versionName, int versionCode,
                               String androidVersion, String deviceModel,
                               long timestampMs, String threadName) {
        String exceptionType = throwable != null ? throwable.getClass().getName() : "";
        String message = "";
        String stack = "";
        if (throwable != null) {
            if (throwable.getMessage() != null) message = throwable.getMessage();
            try {
                StringWriter writer = new StringWriter();
                PrintWriter pw = new PrintWriter(writer);
                throwable.printStackTrace(pw);
                pw.flush();
                stack = writer.toString();
            } catch (Throwable ignored) {
                stack = "";
            }
        }

        String scrubbedMessage = scrubMessage(message);
        if (scrubbedMessage.length() > MAX_MESSAGE_CHARS) {
            scrubbedMessage = scrubbedMessage.substring(0, MAX_MESSAGE_CHARS);
        }
        String scrubbedStack = scrubMessage(stack);
        if (scrubbedStack.length() > MAX_STACK_CHARS) {
            scrubbedStack = scrubbedStack.substring(0, MAX_STACK_CHARS);
        }

        StringBuilder sb = new StringBuilder(1024);
        sb.append("{\"type\":\"native_android_crash\"");
        sb.append(",\"timestamp_ms\":").append(timestampMs);
        appendStringField(sb, "app_version", versionName);
        sb.append(",\"version_code\":").append(versionCode);
        appendStringField(sb, "android_version", androidVersion);
        appendStringField(sb, "device_model", deviceModel);
        appendStringField(sb, "thread", threadName);
        appendStringField(sb, "exception_type", exceptionType);
        appendStringField(sb, "message", scrubbedMessage);
        appendStringField(sb, "stacktrace", scrubbedStack);
        sb.append('}');
        return sb.toString();
    }

    private static void appendStringField(StringBuilder sb, String key, String value) {
        sb.append(",\"").append(key).append("\":\"").append(escapeJson(value)).append('"');
    }

    static String escapeJson(String value) {
        if (value == null) return "";
        StringBuilder sb = new StringBuilder(value.length() + 16);
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"':
                    sb.append("\\\"");
                    break;
                case '\\':
                    sb.append("\\\\");
                    break;
                case '\n':
                    sb.append("\\n");
                    break;
                case '\r':
                    sb.append("\\r");
                    break;
                case '\t':
                    sb.append("\\t");
                    break;
                case '\b':
                    sb.append("\\b");
                    break;
                case '\f':
                    sb.append("\\f");
                    break;
                default:
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                    break;
            }
        }
        return sb.toString();
    }
}
