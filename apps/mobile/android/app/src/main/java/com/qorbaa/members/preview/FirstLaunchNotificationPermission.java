package com.qorbaa.members.preview;

final class FirstLaunchNotificationPermission {
    private FirstLaunchNotificationPermission() {}

    static boolean shouldRequest(int apiLevel, boolean alreadyRequested, boolean granted, boolean priorDenial) {
        return apiLevel >= 33 && !alreadyRequested && !granted && !priorDenial;
    }
}