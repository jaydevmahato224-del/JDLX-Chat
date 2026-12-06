package in.jdlxmobile.chat;

/**
 * Tracks whether MainActivity is actually in the foreground.
 *
 * The FCM service uses this to decide between letting the WebView's in-app
 * ringing modal handle a call (app visible) and showing the native full-screen
 * incoming-call screen (app backgrounded or killed).
 */
public final class AppVisibility {

    private static volatile boolean foreground = false;
    private static volatile String activeRoomId = "";
    private static volatile boolean viewingTeamUpdates = false;

    private AppVisibility() { }

    public static boolean isForeground() {
        return foreground;
    }

    public static void setForeground(boolean value) {
        foreground = value;
    }

    public static void setActiveRoom(String roomId, boolean teamUpdates) {
        String normalized = roomId == null ? "" : roomId.trim();
        if (teamUpdates && normalized.isEmpty()) {
            activeRoomId = "";
            viewingTeamUpdates = true;
            return;
        }
        viewingTeamUpdates = false;
        activeRoomId = normalized;
    }

    public static boolean isViewingTarget(String roomId, boolean isTeamUpdate) {
        if (!foreground) return false;
        if (isTeamUpdate && viewingTeamUpdates) return true;
        String target = roomId == null ? "" : roomId.trim();
        String current = activeRoomId == null ? "" : activeRoomId.trim();
        return !target.isEmpty() && target.equals(current);
    }
}
