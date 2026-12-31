package in.jdlxmobile.chat;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Intent;

import org.junit.Test;

public class CallBridgePipTest {
    @Test
    public void declineOnlyTargetsTheIntendedCallType() {
        assertEquals("/chat/rooms/7/call/end", CallNotificationHelper.declinePath("7", "4", false));
        assertEquals("/chat/rooms/7/group-call/4/decline", CallNotificationHelper.declinePath("7", "4", true));
    }

    @Test
    public void onlyExplicitActionsForTheMatchingCallAreAllowed() {
        assertTrue(CallNotificationHelper.validCallAction("answer", "42", "42"));
        assertTrue(CallNotificationHelper.validCallAction("decline", "42", ""));
        assertTrue(CallNotificationHelper.validCallAction("ring", "42", "42"));
        assertFalse(CallNotificationHelper.validCallAction("answer", "42", "43"));
        assertFalse(CallNotificationHelper.validCallAction("answer", "", ""));
        assertFalse(CallNotificationHelper.validCallAction("answer", "42/43", ""));
        assertFalse(CallNotificationHelper.validCallAction("unknown", "42", "42"));
        assertFalse(CallNotificationHelper.validCallAction(null, "42", "42"));
    }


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

    @Test
    public void callPipDismissesOnlyWhenActiveCallEndsInCallPip() {
        assertTrue(CallBridgePlugin.shouldDismissCallPipOnEnd(true, false, true, false));
        assertFalse(CallBridgePlugin.shouldDismissCallPipOnEnd(true, true, true, false));
        assertFalse(CallBridgePlugin.shouldDismissCallPipOnEnd(false, false, true, false));
        assertFalse(CallBridgePlugin.shouldDismissCallPipOnEnd(true, false, false, false));
        assertFalse(CallBridgePlugin.shouldDismissCallPipOnEnd(true, false, true, true));
    }

    @Test
    public void onlyScreenOffBroadcastPausesVibeVideo() {
        assertTrue(CallBridgePlugin.shouldPauseVibeForAction(Intent.ACTION_SCREEN_OFF));
        assertFalse(CallBridgePlugin.shouldPauseVibeForAction(CallBridgePlugin.ACTION_PIP_TOGGLE_MUTE));
        assertFalse(CallBridgePlugin.shouldPauseVibeForAction(CallBridgePlugin.ACTION_PIP_END_CALL));
        assertFalse(CallBridgePlugin.shouldPauseVibeForAction(null));
        assertFalse(CallBridgePlugin.shouldPauseVibeForAction(""));
    }

    @Test
    public void vibePipSourceBoundsClampSmallDprOvershootAndRejectInvalidRects() {
        assertArrayEquals(
            new int[] { 20, 120, 1060, 690 },
            MainActivity.clampVibePipSourceBounds(20, 70, 1060, 640, 1080, 2400, 0, 50)
        );
        // Full-width video whose scaled CSS width rounds 1-2px past WebView width.
        assertArrayEquals(
            new int[] { 10, 80, 1090, 680 },
            MainActivity.clampVibePipSourceBounds(-1, 60, 1082, 660, 1080, 2400, 10, 20)
        );
        assertNull(MainActivity.clampVibePipSourceBounds(0, 0, 0, 0, 1080, 2400, 0, 0));
        assertNull(MainActivity.clampVibePipSourceBounds(-10, 0, 500, 300, 1080, 2400, 0, 0));
        assertNull(MainActivity.clampVibePipSourceBounds(0, 0, 1090, 300, 1080, 2400, 0, 0));
        assertNull(MainActivity.clampVibePipSourceBounds(0, 0, 500, 300, 0, 2400, 0, 0));
        assertNull(MainActivity.clampVibePipSourceBounds(300, 0, 300, 200, 1080, 2400, 0, 0));
    }
}
