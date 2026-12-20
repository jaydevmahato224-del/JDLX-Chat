package in.jdlxmobile.chat;

import java.util.Objects;

/** Per-call preference. WebRTC reconnects must not undo an explicit choice. */
final class CallAudioRoute {
    static final String LOUD = "loud";
    static final String EAR = "ear";
    static final String HEADSET = "headset";

    private String mode = LOUD;
    private String headset;
    private boolean video;
    private boolean manual;

    String mode() {
        return mode;
    }

    void start(boolean isVideo, String requested, boolean explicit, String connected) {
        video = isVideo;
        manual = explicit;
        headset = connected;
        mode = !manual && "bluetooth".equals(connected) ? HEADSET : requested;
        if (HEADSET.equals(mode) && connected == null) fallback();
    }

    void select(String requested, String connected) {
        start(video, requested, true, connected);
    }

    boolean devicesChanged(String connected) {
        if (Objects.equals(headset, connected)) return false;
        headset = connected;
        if (HEADSET.equals(mode)) {
            if (connected == null) fallback();
            return true; // Includes switching from Bluetooth to a wired headset.
        }
        if (!manual && "bluetooth".equals(connected)) {
            mode = HEADSET;
            return true;
        }
        return false;
    }

    void fallback() {
        mode = video ? LOUD : EAR;
        manual = false;
    }

    /**
     * Next output route for the ongoing-call notification's audio button.
     * Without a headset it toggles directly between Loud and Handset (ear).
     * With a Bluetooth or wired headset connected it cycles:
     *   headset -> loud -> ear -> headset
     * so switching from a headset straight to loudspeaker takes a single tap.
     */
    static String nextRoute(String currentMode, String connectedHeadset) {
        boolean hasHeadset = connectedHeadset != null && !connectedHeadset.isEmpty();
        if (hasHeadset) {
            if (HEADSET.equals(currentMode)) return LOUD;
            if (LOUD.equals(currentMode)) return EAR;
            return HEADSET;
        }
        return LOUD.equals(currentMode) ? EAR : LOUD;
    }
}
