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

    @Test
    public void classifiesTheSessionChangingRoutes() {
        for (String path : new String[] {"/api/auth/login", "/api/auth/logout", "/api/auth/password/reset",
                "/api/auth/google/android/redeem", "/api/join/start", "/api/join/answer", "/api/invites/synthetic/verify"}) {
            assertTrue(path, QurbaPushBinding.changesSession("POST", path));
        }
        assertTrue(QurbaPushBinding.changesSession("DELETE", "/api/auth/sessions/synthetic"));
        assertTrue(QurbaPushBinding.changesSession("GET", "/api/auth/google/callback"));
        assertFalse(QurbaPushBinding.changesSession("POST", "/api/auth/google/android/start"));
        assertFalse(QurbaPushBinding.changesSession("POST", "/api/join/claim"));
        assertFalse(QurbaPushBinding.changesSession("GET", "/api/auth/sessions"));
    }

    @Test
    public void requiresSameCookieAndGenerationAfterServerConfirmation() {
        byte[] a = QurbaTemplatePolicy.sessionFingerprint("qurba_session=synthetic-a");
        byte[] b = QurbaTemplatePolicy.sessionFingerprint("qurba_session=synthetic-b");
        assertTrue(QurbaPushBinding.mayDisplay("old", "old", "inbox", 1, 1, 0, a, a, true));
        assertFalse(QurbaPushBinding.mayDisplay("old", "old", "inbox", 1, 1, 0, a, a, false));
        assertFalse(QurbaPushBinding.mayDisplay("old", "old", "inbox", 1, 1, 0, a, null, true));
        assertFalse(QurbaPushBinding.mayDisplay("old", "old", "inbox", 1, 1, 0, a, b, true));
        assertFalse(QurbaPushBinding.mayDisplay("old", "old", "inbox", 1, 2, 1, a, a, true));
        assertFalse(QurbaPushBinding.mayDisplay("old", "old", "inbox", 1, 2, 0, a, a, true));
        assertFalse(QurbaPushBinding.mayDisplay("new", "old", "inbox", 2, 2, 0, b, b, true));
        assertTrue(QurbaPushBinding.mayDisplay("new", "new", "inbox", 2, 2, 0, b, b, true));
    }
}
