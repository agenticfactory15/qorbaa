package com.qorbaa.members.preview;

import org.junit.Test;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class FirstLaunchNotificationPermissionTest {
    @Test public void freshAndroid13AndNewerAskWithoutAccountOrFirebase() {
        assertTrue(FirstLaunchNotificationPermission.shouldRequest(33, false, false, false));
        assertTrue(FirstLaunchNotificationPermission.shouldRequest(36, false, false, false));
    }
    @Test public void noRuntimePromptBeforeAndroid13() {
        assertFalse(FirstLaunchNotificationPermission.shouldRequest(32, false, false, false));
    }
    @Test public void noRepeatAfterDismissalOrRecreation() {
        assertFalse(FirstLaunchNotificationPermission.shouldRequest(36, true, false, false));
    }
    @Test public void respectsPriorDenialEvenWithoutLocalMarker() {
        assertFalse(FirstLaunchNotificationPermission.shouldRequest(36, false, false, true));
    }
    @Test public void noPromptIfPermissionAlreadyGranted() {
        assertFalse(FirstLaunchNotificationPermission.shouldRequest(36, false, true, false));
    }
}