package in.jdlxmobile.chat;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class AdLoadStatusTest {
    @Test
    public void reportsOnlyTheStatusFieldFromSdkRequests() {
        String request = "GET https://example.invalid/204?ad_id=123204456";
        assertEquals("http-204", AdLoadStatus.failure(request + ", status 204"));
        assertEquals("http-403", AdLoadStatus.failure(request + ", status 403, retry"));
        assertEquals("http-503", AdLoadStatus.failure("POST https://example.invalid/, status 503"));
        assertEquals("transport", AdLoadStatus.failure(request));
        assertEquals("transport", AdLoadStatus.failure(request + "&status=204"));
        assertEquals("failed", AdLoadStatus.failure("Unexpected ID 204"));
        assertEquals("failed", AdLoadStatus.failure("https://example.invalid/?id=abc"));
    }

    @Test
    public void distinguishesMissingDetailsFromNoFillAndConnectionErrors() {
        assertEquals("no-fill", AdLoadStatus.failure("NO FILL"));
        assertEquals("no-fill", AdLoadStatus.failure("explicit call: nofill [204]"));
        assertEquals("empty", AdLoadStatus.failure("Empty Response"));
        assertEquals("empty", AdLoadStatus.failure("No Banner received"));
        assertEquals("no-response", AdLoadStatus.failure("No response"));
        assertEquals("no-details", AdLoadStatus.failure(null));
        assertEquals("no-details", AdLoadStatus.failure("  "));
        assertEquals("webview", AdLoadStatus.failure("BannerStandard.init - webview failed"));
        assertEquals("invalid-ad", AdLoadStatus.failure("Error parsing width and height from HTML: x"));
        assertEquals("dns", AdLoadStatus.failure("java.net.UnknownHostException: Unable to resolve host"));
        assertEquals("timeout", AdLoadStatus.failure("connection timed out"));
        assertEquals("network", AdLoadStatus.failure("network not available."));
        assertEquals("app-id", AdLoadStatus.failure("The app ID is not set"));
        assertEquals("size", AdLoadStatus.failure("Banner cannot be displayed (not enough room)"));
    }

    @Test
    public void openingAboutDuringAListRetryPreservesTheCompletedResult() {
        AdLoadStatus list = new AdLoadStatus();
        AdLoadStatus about = new AdLoadStatus();
        assertEquals("idle", list.result());
        list.start();
        list.cancel();
        assertEquals("cancelled", list.result());
        list.start();
        list.finish("http-204");
        list.start();
        assertEquals("loading", list.result());
        list.cancel();
        about.start();
        about.finish("network");
        assertEquals("http-204", list.result());
        assertEquals("network", about.result());
        list.start();
        list.finish("filled");
        list.cancel();
        assertEquals("filled", list.result());
    }
}
