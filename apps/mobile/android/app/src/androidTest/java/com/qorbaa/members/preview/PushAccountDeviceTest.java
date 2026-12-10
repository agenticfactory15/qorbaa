package com.qorbaa.members.preview;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.util.Base64;
import android.webkit.CookieManager;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.CookieHandler;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;
import java.net.URLStreamHandler;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Test;

import static org.junit.Assert.*;

public class PushAccountDeviceTest {
    private static final String ORIGIN = "https://qorbaa-qa.invalid";
    private static final String STATUS = ORIGIN + "/api/push/android";
    private static final String A = "a854aac2-868e-466a-9480-9003448936d1";
    private static final String B = "b854aac2-868e-466a-9480-9003448936d1";
    private final Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final AtomicInteger confirmations = new AtomicInteger();

    @Test public void ordinaryAlertOnlyDisplaysForTheCurrentSyntheticAccount() {
        assertEquals("com.qorbaa.members.preview", app.getPackageName());
        NotificationManager alerts = app.getSystemService(NotificationManager.class);
        assertTrue(alerts.areNotificationsEnabled());
        URL.setURLStreamHandlerFactory(protocol -> !"https".equals(protocol) ? null : new URLStreamHandler() {
            @Override protected URLConnection openConnection(URL url) throws IOException {
                if (!STATUS.equals(url.toExternalForm())) throw new IOException("Only the synthetic push status transport is available");
                return new SyntheticStatus(url);
            }
        });

        SharedPreferences prefs = app.getSharedPreferences("qurba.android.push", Context.MODE_PRIVATE);
        CookieManager cookies = CookieManager.getInstance();
        try {
            // Synthetic snapshots represent sessions that have opted in. No FCM token or registration is created.
            setSession(cookies, "synthetic-account-a");
            restoreBinding(prefs, A);
            QurbaMessagingService.show(app, A, "inbox");
            assertOrdinaryAlert(alerts);
            assertEquals(1, confirmations.get());

            QurbaPushPlugin.beginSessionChange(app, true);
            try {
                assertNoAlert(alerts);
                QurbaMessagingService.show(app, A, "inbox");
                assertNoAlert(alerts);
                cookies.setCookie(ORIGIN, "qurba_session=; Path=/; Max-Age=0; Secure; HttpOnly");
            } finally { QurbaPushPlugin.endSessionChange(app); }
            QurbaMessagingService.show(app, A, "inbox");
            assertNoAlert(alerts);

            QurbaPushPlugin.beginSessionChange(app, false);
            try { setSession(cookies, "synthetic-account-b"); }
            finally { QurbaPushPlugin.endSessionChange(app); }
            QurbaMessagingService.show(app, B, "inbox");
            assertNoAlert(alerts); // Session B has yet to opt in.
            restoreBinding(prefs, B);
            QurbaMessagingService.show(app, A, "inbox");
            assertNoAlert(alerts);
            assertEquals(1, confirmations.get());

            QurbaMessagingService.show(app, B, "inbox");
            assertOrdinaryAlert(alerts);
            assertEquals(2, confirmations.get());
        } finally {
            alerts.cancelAll();
            prefs.edit().clear().commit();
            cookies.setCookie(ORIGIN, "qurba_session=; Path=/; Max-Age=0; Secure; HttpOnly");
        }
    }

    private static void setSession(CookieManager cookies, String member) {
        cookies.setCookie(ORIGIN, "qurba_session=" + member + "; Path=/; Secure; HttpOnly");
        assertNotNull(QurbaPushDelivery.session(ORIGIN));
    }

    private static void restoreBinding(SharedPreferences prefs, String id) {
        byte[] session = QurbaPushDelivery.session(ORIGIN);
        assertNotNull(session);
        assertTrue(prefs.edit().putString("binding", id).putString("origin", ORIGIN)
            .putString("session", Base64.encodeToString(session, Base64.NO_WRAP)).commit());
    }

    private static void assertOrdinaryAlert(NotificationManager alerts) {
        for (int i = 0; i < 50; i++) {
            var current = alerts.getActiveNotifications();
            if (current.length > 0) {
                assertEquals(1, current.length);
                assertEquals(1, current[0].getId());
                assertEquals("لديك إشعار جديد", current[0].getNotification().extras.getCharSequence(Notification.EXTRA_TEXT).toString());
                return;
            }
            SystemClock.sleep(100);
        }
        fail("Expected a real Android inbox notification");
    }

    private static void assertNoAlert(NotificationManager alerts) {
        for (int i = 0; i < 50; i++) {
            if (alerts.getActiveNotifications().length == 0) {
                SystemClock.sleep(250);
                assertEquals(0, alerts.getActiveNotifications().length);
                return;
            }
            SystemClock.sleep(100);
        }
        fail("An alert from the previous account remained visible");
    }

    private final class SyntheticStatus extends HttpURLConnection {
        SyntheticStatus(URL url) { super(url); }
        @Override public int getResponseCode() throws IOException {
            assertFalse(getInstanceFollowRedirects());
            assertEquals("no-store", getRequestProperty("Cache-Control"));
            confirmations.incrementAndGet();
            return cookie().isEmpty() ? 401 : 200;
        }
        private String cookie() throws IOException {
            String supplied = getRequestProperty("Cookie");
            CookieHandler handler = CookieHandler.getDefault();
            if (supplied != null || handler == null) return supplied == null ? "" : supplied;
            try { return String.join("; ", handler.get(url.toURI(), Map.of()).getOrDefault("Cookie", List.of())); }
            catch (java.net.URISyntaxException invalid) { throw new IOException(invalid); }
        }
        @Override public InputStream getInputStream() throws IOException {
            String binding = switch (cookie()) {
                case "qurba_session=synthetic-account-a" -> A;
                case "qurba_session=synthetic-account-b" -> B;
                default -> "";
            };
            return new ByteArrayInputStream(("{\"binding\":\"" + binding + "\"}").getBytes(StandardCharsets.UTF_8));
        }
        @Override public void connect() {}
        @Override public void disconnect() {}
        @Override public boolean usingProxy() { return false; }
    }
}
