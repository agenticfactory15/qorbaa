package com.qorbaa.members.preview;

import org.junit.Test;

import static com.qorbaa.members.preview.FirstLaunchNotificationPermission.Action.*;
import static org.junit.Assert.assertEquals;

public class FirstLaunchNotificationPermissionTest {
    @Test public void freshOrNoPriorAttempt() {
        assertEquals(REQUEST, FirstLaunchNotificationPermission.nextAction(33, false, false, false, false, false));
        assertEquals(REQUEST, FirstLaunchNotificationPermission.nextAction(36, false, false, false, false, false));
    }

    @Test public void olderAndroidOrAlreadyAllowedOrWaitingForResult() {
        assertEquals(NONE, FirstLaunchNotificationPermission.nextAction(32, false, false, false, false, false));
        assertEquals(NONE, FirstLaunchNotificationPermission.nextAction(33, false, true, true, false, false));
        assertEquals(NONE, FirstLaunchNotificationPermission.nextAction(33, true, false, false, false, false));
    }

    @Test public void legacyAttemptDenialOrDismissalOffersSettingsOnce() {
        assertEquals(OFFER_SETTINGS, FirstLaunchNotificationPermission.nextAction(33, false, false, true, false, false));
        assertEquals(OFFER_SETTINGS, FirstLaunchNotificationPermission.nextAction(33, false, false, false, true, false));
        assertEquals(NONE, FirstLaunchNotificationPermission.nextAction(33, false, false, true, false, true));
    }
}
