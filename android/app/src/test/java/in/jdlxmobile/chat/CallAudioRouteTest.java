package in.jdlxmobile.chat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class CallAudioRouteTest {
    private final CallAudioRoute route = new CallAudioRoute();

    @Test
    public void pairedBluetoothWinsAtStartOfAudioAndVideoCalls() {
        for (boolean video : new boolean[] {false, true}) {
            route.start(video, "loud", false, "bluetooth");
            assertEquals("headset", route.mode());
            assertFalse(route.devicesChanged("bluetooth"));
        }
    }

    @Test
    public void connectDisconnectAndReconnectRespectPrivacy() {
        for (boolean video : new boolean[] {false, true}) {
            route.start(video, "loud", false, null);
            assertEquals("loud", route.mode());
            assertTrue(route.devicesChanged("bluetooth"));
            assertEquals("headset", route.mode());
            assertTrue(route.devicesChanged(null));
            assertEquals(video ? "loud" : "ear", route.mode());
            assertTrue(route.devicesChanged("bluetooth"));
            assertEquals("headset", route.mode());
        }
    }

    @Test
    public void ringingAndMidCallChoicesSurviveDeviceEventsButNotTheNextCall() {
        route.start(false, "ear", true, "bluetooth");
        assertEquals("ear", route.mode());
        route.select("loud", "bluetooth");
        assertFalse(route.devicesChanged(null));
        assertFalse(route.devicesChanged("bluetooth"));
        assertEquals("loud", route.mode());
        route.select("headset", "bluetooth");
        assertEquals("headset", route.mode());
        route.select("ear", "bluetooth");
        route.start(false, "loud", false, "bluetooth");
        assertEquals("headset", route.mode());
    }

    @Test
    public void wiredHeadsetIsStillSelectableAndTakesOverWhenBluetoothLeaves() {
        route.start(false, "loud", false, "wired");
        assertEquals("loud", route.mode());
        route.select("headset", "wired");
        assertEquals("headset", route.mode());
        assertTrue(route.devicesChanged("bluetooth"));
        assertTrue(route.devicesChanged("wired"));
        assertEquals("headset", route.mode());
        assertTrue(route.devicesChanged(null));
        assertEquals("ear", route.mode());
    }

    @Test
    public void rejectedOrMissingHeadsetFallsBackWithoutRetryLoop() {
        route.start(false, "headset", false, "bluetooth");
        route.fallback();
        assertFalse(route.devicesChanged("bluetooth"));
        assertEquals("ear", route.mode());
        route.start(true, "headset", true, null);
        assertEquals("loud", route.mode());
    }

    @Test
    public void nextRouteTogglesLoudAndHandsetOrCyclesWithHeadset() {
        assertEquals("ear", CallAudioRoute.nextRoute("loud", null));
        assertEquals("loud", CallAudioRoute.nextRoute("ear", null));
        assertEquals("loud", CallAudioRoute.nextRoute("headset", null));

        assertEquals("loud", CallAudioRoute.nextRoute("headset", "bluetooth"));
        assertEquals("ear", CallAudioRoute.nextRoute("loud", "bluetooth"));
        assertEquals("headset", CallAudioRoute.nextRoute("ear", "bluetooth"));

        assertEquals("loud", CallAudioRoute.nextRoute("headset", "wired"));
        assertEquals("ear", CallAudioRoute.nextRoute("loud", "wired"));
        assertEquals("headset", CallAudioRoute.nextRoute("ear", "wired"));
    }
}
