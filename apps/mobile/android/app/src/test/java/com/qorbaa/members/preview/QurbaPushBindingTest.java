package com.qorbaa.members.preview;

import org.junit.Test;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class QurbaPushBindingTest {
    @Test
    public void oldDeliveryRejectedAfterLogoutAndAccountSwitch() {
        assertTrue(QurbaPushBinding.accepts("old-session", "old-session", "inbox"));
        assertFalse(QurbaPushBinding.accepts("", "old-session", "inbox"));
        assertFalse(QurbaPushBinding.accepts("new-session", "old-session", "inbox"));
        assertTrue(QurbaPushBinding.accepts("new-session", "new-session", "inbox"));
    }

    @Test
    public void rejectsUnknownOrMissingRouteAndBinding() {
        assertFalse(QurbaPushBinding.accepts("member", "member", "/private-route"));
        assertFalse(QurbaPushBinding.accepts("member", null, "test"));
        assertFalse(QurbaPushBinding.accepts(null, "member", "test"));
        assertTrue(QurbaPushBinding.accepts("member", "member", "test"));
    }
}
