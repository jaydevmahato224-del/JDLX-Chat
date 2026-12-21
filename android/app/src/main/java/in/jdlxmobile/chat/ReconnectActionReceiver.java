package in.jdlxmobile.chat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/**
 * Handles background notification actions (Later 1d / Dismiss) for JDLX Reconnect.
 */
public class ReconnectActionReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        Bundle extras = intent.getExtras();
        String roomId = extras != null ? extras.getString(ReconnectNotificationHelper.EXTRA_ROOM_ID, "") : "";
        String action = intent.getAction();
        if (ReconnectNotificationHelper.ACTION_SNOOZE.equals(action)) {
            PendingResult pending = goAsync();
            ReconnectNotificationHelper.handleAction(context, roomId, true, pending);
        } else if (ReconnectNotificationHelper.ACTION_DISMISS.equals(action)) {
            PendingResult pending = goAsync();
            ReconnectNotificationHelper.handleAction(context, roomId, false, pending);
        }
    }
}
