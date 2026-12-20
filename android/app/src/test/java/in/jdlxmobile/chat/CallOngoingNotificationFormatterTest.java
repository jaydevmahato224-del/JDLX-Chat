package in.jdlxmobile.chat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class CallOngoingNotificationFormatterTest {

    @Test
    public void displayNameFallsBackCleanly() {
        assertEquals("Jaydev Mahato", CallOngoingNotificationFormatter.displayName("  Jaydev Mahato  ", false, false));
        assertEquals("Voice call", CallOngoingNotificationFormatter.displayName("", false, false));
        assertEquals("Video call", CallOngoingNotificationFormatter.displayName(null, true, false));
        assertEquals("Group call", CallOngoingNotificationFormatter.displayName("   ", true, true));
    }

    @Test
    public void contentTextDescribesPhaseRouteAndMute() {
        assertEquals(
            "Calling… · Loud speaker",
            CallOngoingNotificationFormatter.contentText("ringing", false, false, "loud", false, "", false)
        );
        assertEquals(
            "Connecting… · Handset",
            CallOngoingNotificationFormatter.contentText("connecting", false, false, "ear", false, "", false)
        );
        assertEquals(
            "Voice call · Handset · Muted",
            CallOngoingNotificationFormatter.contentText("active", false, false, "ear", false, "", true)
        );
        assertEquals(
            "Video call · Bluetooth",
            CallOngoingNotificationFormatter.contentText("active", true, false, "headset", true, "bluetooth", false)
        );
        assertEquals(
            "Group voice · Headset · Muted",
            CallOngoingNotificationFormatter.contentText("active", false, true, "headset", true, "wired", true)
        );
        assertEquals(
            "Group video · Loud speaker",
            CallOngoingNotificationFormatter.contentText("active", true, true, "headset", false, "", false)
        );
    }

    @Test
    public void actionLabelsMatchNextToggleAction() {
        assertEquals("Mute", CallOngoingNotificationFormatter.muteActionLabel(false));
        assertEquals("Unmute", CallOngoingNotificationFormatter.muteActionLabel(true));

        assertEquals("Speaker", CallOngoingNotificationFormatter.nextRouteActionLabel("loud", null));
        assertEquals("Handset", CallOngoingNotificationFormatter.nextRouteActionLabel("ear", "bluetooth"));
        assertEquals("Bluetooth", CallOngoingNotificationFormatter.nextRouteActionLabel("headset", "bluetooth"));
        assertEquals("Headset", CallOngoingNotificationFormatter.nextRouteActionLabel("headset", "wired"));
    }

    @Test
    public void connectedHeadsetHelperNormalizesValues() {
        assertNull(CallOngoingNotificationFormatter.connectedHeadsetOrNull(false, "bluetooth"));
        assertEquals("bluetooth", CallOngoingNotificationFormatter.connectedHeadsetOrNull(true, "bluetooth"));
        assertEquals("wired", CallOngoingNotificationFormatter.connectedHeadsetOrNull(true, "wired"));
        assertEquals("wired", CallOngoingNotificationFormatter.connectedHeadsetOrNull(true, ""));
    }

    @Test
    public void connectedAtOnlyAppliesWhenActiveAndAvoidsSmallJitter() {
        assertEquals(0L, CallOngoingNotificationFormatter.resolveConnectedAtMs("ringing", 10_000L, 12_000L));
        assertEquals(0L, CallOngoingNotificationFormatter.resolveConnectedAtMs("connecting", 0L, 12_000L));
        assertEquals(50_000L, CallOngoingNotificationFormatter.resolveConnectedAtMs("active", 0L, 50_000L));
        assertEquals(50_000L, CallOngoingNotificationFormatter.resolveConnectedAtMs("active", 50_000L, 51_500L));
        assertEquals(60_000L, CallOngoingNotificationFormatter.resolveConnectedAtMs("active", 50_000L, 60_000L));
        assertEquals(50_000L, CallOngoingNotificationFormatter.resolveConnectedAtMs("active", 50_000L, 0L));
    }
}
