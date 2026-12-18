package in.jdlxmobile.chat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public class NativeCrashReporterTest {

    @Test
    public void scrubMessageRedactsSecretsAndKeepsNormalText() {
        assertEquals("", NativeCrashReporter.scrubMessage(null));
        assertEquals("hello world", NativeCrashReporter.scrubMessage("hello world"));
        assertEquals("Bearer [REDACTED]", NativeCrashReporter.scrubMessage("Bearer abcDEF123"));
        assertEquals("password=[REDACTED]", NativeCrashReporter.scrubMessage("password=hunter2"));
        assertEquals(
            "failed [REDACTED_URL]",
            NativeCrashReporter.scrubMessage("failed https://example.com/chat?token=zz"));
        assertFalse(NativeCrashReporter.scrubMessage(
            "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sigPart").contains("eyJ"));
    }

    @Test
    public void formatReportContainsMetadataAndScrubbedEscapedStack() {
        RuntimeException boom =
            new RuntimeException("boom \"quoted\"\nsecond line password=hunter2");
        String report = NativeCrashReporter.formatReport(
            boom, "1.2.33", 36, "16 (API 36)", "Pixel 8", 1234L, "main");

        assertTrue(report.contains("\"type\":\"native_android_crash\""));
        assertTrue(report.contains("\"timestamp_ms\":1234"));
        assertTrue(report.contains("\"app_version\":\"1.2.33\""));
        assertTrue(report.contains("\"version_code\":36"));
        assertTrue(report.contains("\"device_model\":\"Pixel 8\""));
        assertTrue(report.contains("\"thread\":\"main\""));
        assertTrue(report.contains("java.lang.RuntimeException"));
        assertTrue(report.contains("\\\"quoted\\\""));
        assertFalse(report.contains("hunter2"));
        assertFalse(report.contains("\nsecond line"));
    }

    @Test
    public void pruneReportsKeepsNewestThreeAndLeavesOtherFiles() throws Exception {
        File dir = Files.createTempDirectory("jdlx-crash-test").toFile();
        for (int i = 1; i <= 5; i++) {
            File f = new File(dir, "crash_2026010" + i + ".txt");
            Files.write(f.toPath(), "x".getBytes(StandardCharsets.UTF_8));
        }
        File other = new File(dir, "keep.txt");
        Files.write(other.toPath(), "x".getBytes(StandardCharsets.UTF_8));

        NativeCrashReporter.pruneReports(dir);

        File[] remaining = dir.listFiles();
        assertEquals(4, remaining.length);
        assertTrue(new File(dir, "crash_20260105.txt").exists());
        assertTrue(new File(dir, "crash_20260104.txt").exists());
        assertTrue(new File(dir, "crash_20260103.txt").exists());
        assertFalse(new File(dir, "crash_20260101.txt").exists());
        assertTrue(other.exists());
    }
}
