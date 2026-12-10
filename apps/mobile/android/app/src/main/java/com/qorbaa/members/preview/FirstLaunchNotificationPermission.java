package com.qorbaa.members.preview;

final class FirstLaunchNotificationPermission {
    enum Action { NONE, REQUEST, OFFER_SETTINGS }

    private FirstLaunchNotificationPermission() {}

    static Action nextAction(int apiLevel, boolean requestPending, boolean granted,
                             boolean previousAttempt, boolean priorDenial, boolean settingsOffered) {
        if (apiLevel < 33 || requestPending || granted) return Action.NONE;
        if (previousAttempt || priorDenial) return settingsOffered ? Action.NONE : Action.OFFER_SETTINGS;
        return Action.REQUEST;
    }
}
