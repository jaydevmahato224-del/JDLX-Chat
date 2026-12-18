package in.jdlxmobile.chat;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class CallBridgePipTest {

    @Test
    public void systemPipIsArmedOnlyForActiveVideoCalls() {
        assertTrue(CallBridgePlugin.shouldArmSystemPip(true, true));
    }

    @Test
    public void voiceCallsNeverArmSystemPip() {
        // A voice call leaving the app must show only the ongoing-call
        // notification; the floating PiP window is part of the video UI.
        assertFalse(CallBridgePlugin.shouldArmSystemPip(true, false));
    }

    @Test
    public void endedCallsNeverArmSystemPip() {
        assertFalse(CallBridgePlugin.shouldArmSystemPip(false, true));
        assertFalse(CallBridgePlugin.shouldArmSystemPip(false, false));
    }
}
