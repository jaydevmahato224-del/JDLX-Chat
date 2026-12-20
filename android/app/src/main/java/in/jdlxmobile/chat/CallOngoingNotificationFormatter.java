package in.jdlxmobile.chat;

/**
 * Pure formatting helpers for the ongoing-call notification so display titles,
 * current-route subtitles, and next-action button labels stay consistent and
 * unit-testable without an Android framework dependency.
 */
final class CallOngoingNotificationFormatter {

    private CallOngoingNotificationFormatter() { }

    static String displayName(String peerName, boolean isVideo, boolean isGroup) {
        if (peerName != null) {
            String trimmed = peerName.trim();
            if (!trimmed.isEmpty()) return trimmed;
        }
        if (isGroup) return "Group call";
        return isVideo ? "Video call" : "Voice call";
    }

    static String routeLabel(String routeMode, String headsetType) {
        if (CallAudioRoute.EAR.equals(routeMode)) return "Handset";
        if (CallAudioRoute.HEADSET.equals(routeMode)) {
            return "bluetooth".equals(headsetType) ? "Bluetooth" : "Headset";
        }
        return "Loud speaker";
    }

    static String phaseLabel(String callState, boolean isVideo, boolean isGroup) {
        if ("ringing".equalsIgnoreCase(callState)) return "Calling…";
        if ("connecting".equalsIgnoreCase(callState)) return "Connecting…";
        if (isGroup) return isVideo ? "Group video" : "Group voice";
        return isVideo ? "Video call" : "Voice call";
    }

    static String contentText(
        String callState,
        boolean isVideo,
        boolean isGroup,
        String routeMode,
        boolean hasHeadset,
        String headsetType,
        boolean muted
    ) {
        String effectiveRoute = routeMode;
        if (CallAudioRoute.HEADSET.equals(effectiveRoute) && !hasHeadset) {
            effectiveRoute = isVideo ? CallAudioRoute.LOUD : CallAudioRoute.EAR;
        }
        StringBuilder sb = new StringBuilder();
        sb.append(phaseLabel(callState, isVideo, isGroup));
        sb.append(" · ");
        sb.append(routeLabel(effectiveRoute, headsetType));
        if (muted) {
            sb.append(" · Muted");
        }
        return sb.toString();
    }

    static String nextRouteActionLabel(String nextRoute, String headsetType) {
        if (CallAudioRoute.LOUD.equals(nextRoute)) return "Speaker";
        if (CallAudioRoute.HEADSET.equals(nextRoute)) {
            return "bluetooth".equals(headsetType) ? "Bluetooth" : "Headset";
        }
        return "Handset";
    }

    static String muteActionLabel(boolean muted) {
        return muted ? "Unmute" : "Mute";
    }

    static String connectedHeadsetOrNull(boolean hasHeadset, String headsetType) {
        if (!hasHeadset) return null;
        return "bluetooth".equals(headsetType) ? "bluetooth" : "wired";
    }

    static long resolveConnectedAtMs(
        String callState,
        long currentConnectedAtMs,
        long requestedConnectedAtMs
    ) {
        if (!"active".equalsIgnoreCase(callState)) return 0L;
        if (requestedConnectedAtMs > 0L) {
            // Avoid chronometer jitter when unrelated toggles (Mute/Speaker)
            // re-sync the notification within a couple seconds of the existing start.
            if (currentConnectedAtMs > 0L
                && Math.abs(requestedConnectedAtMs - currentConnectedAtMs) < 3_000L) {
                return currentConnectedAtMs;
            }
            return requestedConnectedAtMs;
        }
        return currentConnectedAtMs;
    }
}
