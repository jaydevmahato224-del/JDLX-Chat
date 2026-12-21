package in.jdlxmobile.chat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/**
 * Notification action target. Answer opens the app through the call deep link;
 * Decline ends the call on the backend (with an app fallback if the token is
 * missing or expired). Ongoing-call actions toggle mute/audio route, hang up,
 * or re-post the pinned call notification if an OEM allowed dismissing it.
 */
public class CallActionReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        Bundle extras = intent.getExtras();
        String action = intent.getAction();
        if (CallNotificationHelper.ACTION_ANSWER.equals(action)) {
            CallNotificationHelper.launchAnswer(context, extras);
        } else if (CallNotificationHelper.ACTION_DECLINE.equals(action)) {
            PendingResult pending = goAsync();
            CallNotificationHelper.decline(context, extras, pending);
        } else if (CallForegroundService.ACTION_ONGOING_MUTE.equals(action)) {
            CallAudioPlugin.dispatchNotificationAction(context, "mute");
        } else if (CallForegroundService.ACTION_ONGOING_SPEAKER.equals(action)) {
            CallAudioPlugin.toggleRouteFromNotification(context);
        } else if (CallForegroundService.ACTION_ONGOING_HANG_UP.equals(action)) {
            CallAudioPlugin.dispatchNotificationAction(context, "end");
        } else if (CallForegroundService.ACTION_ONGOING_REPOST.equals(action)) {
            CallForegroundService.repostIfActive(context);
        }
    }
}
