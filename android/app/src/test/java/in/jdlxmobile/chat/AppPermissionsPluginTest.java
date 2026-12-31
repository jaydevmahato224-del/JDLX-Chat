package in.jdlxmobile.chat;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class AppPermissionsPluginTest {
    @Test
    public void captureIsOnDemandAndOnlyAndroid13HasNotificationPrompts() {
        assertFalse(AppPermissionsPlugin.canRequestAtStartup("camera", 35, false));
        assertFalse(AppPermissionsPlugin.canRequestAtStartup("microphone", 28, false));
        assertFalse(AppPermissionsPlugin.canRequestAtStartup("contacts", 28, false));
        assertFalse(AppPermissionsPlugin.canRequestAtStartup("contacts", 36, true));
        assertFalse(AppPermissionsPlugin.canRequestAtStartup("notifications", 32, true));
        assertTrue(AppPermissionsPlugin.canRequestAtStartup("notifications", 33, false));
    }

    @Test
    public void freshInstallDeniedDoesNotMarkSetupCompleted() {
        assertFalse(AppPermissionsPlugin.resolveFullScreenSetupCompleted(false, false, false));
    }

    @Test
    public void grantedAccessOrPriorSetupSurvivesSubsequentUpdates() {
        // First time Android allows it -> marks setup completed
        assertTrue(AppPermissionsPlugin.resolveFullScreenSetupCompleted(false, true, false));
        // Later APK update even if OS resets/revokes full-screen access -> remains setup-completed
        assertTrue(AppPermissionsPlugin.resolveFullScreenSetupCompleted(true, false, false));
        assertTrue(AppPermissionsPlugin.resolveFullScreenSetupCompleted(true, true, false));
    }

    @Test
    public void legacyInPlaceUpgradeAvoidsRepeatingInitialOnboardingModal() {
        assertTrue(AppPermissionsPlugin.resolveFullScreenSetupCompleted(false, false, true));
    }

    @Test
    public void nullPreferencesHandledSafely() {
        assertFalse(AppPermissionsPlugin.hasPriorAskedPermission(null));
    }
}
