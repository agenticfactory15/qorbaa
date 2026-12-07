package com.qorbaa.members.preview;
import java.io.IOException;
import java.net.CookieHandler;
import java.net.URI;
import java.util.List;
import java.util.Map;
import org.junit.Test;
import static org.junit.Assert.*;

public class QurbaImportQaTest {
    private static final String A = "qurba_session=" + "a".repeat(43);
    private static final String B = "qurba_session=" + "b".repeat(43);
    private static final URI URL = URI.create("https://localhost:18443/api/imports/android");

    @Test public void acceptsOnlyConfiguredLoopback() {
        assertTrue(QurbaImportQa.accepts("https://localhost:18443"));
        for (String origin : new String[] {"", "http://localhost", "https://localhost:8443",
                "https://localhost.invalid", "https://qorbaa.com", "https://localhost/"}) {
            assertFalse(QurbaImportQa.accepts(origin));
        }
    }

    @Test public void capturesOnlyAnIdenticalSingleSessionFromBothEndpoints() throws Exception {
        assertEquals(A, captured(A + "; unrelated=yes", A));
        assertNull(captured(A, B));
        assertNull(captured(A, ""));
        assertNull(captured(A + "; " + A, A));
        assertNull(captured("qurba_session=not-a-valid-token", "qurba_session=not-a-valid-token"));
        assertThrows(IOException.class,
            () -> QurbaImportQa.cookie(URI.create("https://localhost:18443/api/another-path")));
    }

    private static String captured(String upload, String proof) throws IOException {
        CookieHandler old = CookieHandler.getDefault();
        try {
            CookieHandler.setDefault(new CookieHandler() {
                public Map<String, List<String>> get(URI uri, Map<String, List<String>> headers) {
                    return Map.of("Cookie", List.of(uri.getPath().endsWith("/proof") ? proof : upload));
                }
                public void put(URI uri, Map<String, List<String>> headers) {
                    fail("must not write the ambient jar");
                }
            });
            return QurbaImportQa.cookie(URL);
        } finally {
            CookieHandler.setDefault(old);
        }
    }
}
