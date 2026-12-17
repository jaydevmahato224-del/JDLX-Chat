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
}
