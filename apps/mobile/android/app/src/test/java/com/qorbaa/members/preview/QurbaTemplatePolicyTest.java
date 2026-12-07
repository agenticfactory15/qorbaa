package com.qorbaa.members.preview;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import org.junit.Test;
import static org.junit.Assert.*;

public class QurbaTemplatePolicyTest {
    private static final byte[] SAMPLE = {'P', 'K', 3, 4, 0};
    @Test
    public void onlyFixedSameOriginHttpsEndpointIsConstructed() {
        assertEquals(URI.create("https://qorbaa.com/api/imports/template.xlsx"),
            QurbaTemplatePolicy.endpoint("https://qorbaa.com"));
        for (String invalid : new String[]{"http://qorbaa.com", "https://elsewhere@qorbaa.com",
            "https://qorbaa.com:444", "https://qorbaa.com/account", "https://qorbaa.com?next=//example.org", ""}) {
            assertThrows(IllegalArgumentException.class, () -> QurbaTemplatePolicy.endpoint(invalid));
        }
    }

    @Test
    public void remembersOnlyUnambiguousSessionWithoutRetainingToken() {
        byte[] first = QurbaTemplatePolicy.sessionFingerprint("other=1; qurba_session=first");
        assertNotNull(first);
        assertEquals(32, first.length);
        assertArrayEquals(first, QurbaTemplatePolicy.sessionFingerprint("qurba_session=first; other=2"));
        assertFalse(java.util.Arrays.equals(first, QurbaTemplatePolicy.sessionFingerprint("qurba_session=second")));
        assertNull(QurbaTemplatePolicy.sessionFingerprint("other=1"));
        assertNull(QurbaTemplatePolicy.sessionFingerprint("qurba_session=first; qurba_session=second"));
    }

    @Test
    public void rejectsAuthenticationFailureRedirectInvalidMediaAndOversizeResponses() throws Exception {
        String mime = QurbaTemplatePolicy.MIME;
        assertArrayEquals(SAMPLE, QurbaTemplatePolicy.workbook(200, mime, SAMPLE.length, new ByteArrayInputStream(SAMPLE)));
        for (int status : new int[]{302, 401, 403, 500}) {
            assertThrows(IOException.class, () -> QurbaTemplatePolicy.workbook(status, mime, SAMPLE.length, new ByteArrayInputStream(SAMPLE)));
        }
        assertThrows(IOException.class, () -> QurbaTemplatePolicy.workbook(200, "text/html", SAMPLE.length, new ByteArrayInputStream(SAMPLE)));
        assertThrows(IOException.class, () -> QurbaTemplatePolicy.workbook(200, mime, SAMPLE.length+1, new ByteArrayInputStream(SAMPLE)));
        assertThrows(IOException.class, () -> QurbaTemplatePolicy.workbook(200, mime, 512*1024+1, new ByteArrayInputStream(SAMPLE)));
        assertThrows(IOException.class, () -> QurbaTemplatePolicy.workbook(200, mime, -1, new ByteArrayInputStream(new byte[512*1024+1])));
        assertThrows(IOException.class, () -> QurbaTemplatePolicy.workbook(200, mime, 4, new ByteArrayInputStream(new byte[4])));
    }

    @Test
    public void delayedPickerResultCannotAuthorizeWriteAfterSessionChanges() {
        byte[] original = QurbaTemplatePolicy.sessionFingerprint("qurba_session=first");
        byte[] switched = QurbaTemplatePolicy.sessionFingerprint("qurba_session=second");
        assertTrue(QurbaTemplatePolicy.sessionStillCurrent(2, 2, 0, original, original));
        assertFalse(QurbaTemplatePolicy.sessionStillCurrent(2, 3, 1, original, original));
        assertFalse(QurbaTemplatePolicy.sessionStillCurrent(2, 3, 0, original, original));
        assertFalse(QurbaTemplatePolicy.sessionStillCurrent(2, 2, 0, original, switched));
        assertFalse(QurbaTemplatePolicy.sessionStillCurrent(2, 2, 0, original, null));
    }

    @Test
    public void allCurrentNativeSessionMutationRoutesInvalidateTheOpenSave() {
        for (String endpoint : new String[]{"auth/login", "auth/logout", "auth/password/reset",
            "auth/google/android/redeem", "join/answer", "join/start", "invites/synthetic/verify"}) {
            assertTrue(QurbaTemplatePolicy.changesSession("POST", "/api/" + endpoint));
        }
        assertTrue(QurbaTemplatePolicy.changesSession("GET", "/api/auth/google/callback"));
        assertFalse(QurbaTemplatePolicy.changesSession("GET", QurbaTemplatePolicy.PATH));
        assertFalse(QurbaTemplatePolicy.changesSession("POST", "/api/push/android"));
    }
}
