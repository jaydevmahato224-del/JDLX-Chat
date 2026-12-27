package in.jdlxmobile.chat;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class SystemBarsKeyboardFixTest {

    @Test
    public void suppressesDuplicateImePaddingBelowAndroid15() {
        for (int sdk = 24; sdk < SystemBarsKeyboardFix.EDGE_TO_EDGE_MIN_SDK; sdk++) {
            assertTrue(SystemBarsKeyboardFix.shouldSuppressDecorImePadding(sdk, 0, true));
            assertTrue(SystemBarsKeyboardFix.shouldSuppressDecorImePadding(sdk, 140, true));
        }
    }

    @Test
    public void suppressesDuplicateImePaddingForSelfResizingWebViewOnAndroid15Plus() {
        assertTrue(SystemBarsKeyboardFix.shouldSuppressDecorImePadding(35, 139, true));
        assertTrue(SystemBarsKeyboardFix.shouldSuppressDecorImePadding(36, 154, true));
    }

    @Test
    public void keepsManualImePaddingForOlderWebViewOnAndroid15Plus() {
        assertFalse(SystemBarsKeyboardFix.shouldSuppressDecorImePadding(35, 138, true));
        assertFalse(SystemBarsKeyboardFix.shouldSuppressDecorImePadding(36, 0, true));
    }

    @Test
    public void neverTouchesDecorPaddingWhenKeyboardIsClosed() {
        assertFalse(SystemBarsKeyboardFix.shouldSuppressDecorImePadding(29, 154, false));
        assertFalse(SystemBarsKeyboardFix.shouldSuppressDecorImePadding(35, 154, false));
        assertFalse(SystemBarsKeyboardFix.shouldSuppressDecorImePadding(36, 138, false));
    }
}
