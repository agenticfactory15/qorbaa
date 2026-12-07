package com.qorbaa.members.preview;

import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import java.io.IOException;
import java.net.InetAddress;
import java.net.Proxy;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import okhttp3.Authenticator;
import okhttp3.CookieJar;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import okhttp3.mockwebserver.SocketPolicy;
import okhttp3.tls.HandshakeCertificates;
import okhttp3.tls.HeldCertificate;
import okio.BufferedSink;
import org.junit.Test;
import static org.junit.Assert.*;

/** Instrumentation only: fixture TLS, synthetic cookies, and no app auth or Firebase call site. */
public final class QurbaSessionPublicationAndroidTest {
    private static final String ROUTE = "/api/auth/login";
    private static final String ATTRS = "; Secure; HttpOnly; Path=/; SameSite=Lax";
    private static final int WAIT_SECONDS = 8;
    private enum Receipt { CANDIDATE, REJECTED, UNKNOWN }

    @Test public void nativePublicationRequiresCallbackAndExactReadback() throws Exception {
        try (Fixture f = new Fixture()) {
            f.server.enqueue(new MockResponse().setResponseCode(200)
                .addHeader("Set-Cookie", f.fresh + ATTRS));
            assertEquals(Receipt.CANDIDATE, f.exchange());
            f.assertOneRequest();
            assertEquals(f.old, f.readCookie());
            assertTrue(f.publishForIntent(f.intent.get(), f.fresh + ATTRS, f.fresh, () -> { }));
            assertEquals(f.fresh, f.readCookie());
        }
    }

    @Test public void rejectsKnownDenialAndDoesNotFollowRedirect() throws Exception {
        try (Fixture f = new Fixture()) {
            f.server.enqueue(new MockResponse().setResponseCode(401));
            assertEquals(Receipt.REJECTED, f.exchange());
            f.assertOneRequest();
            f.server.enqueue(new MockResponse().setResponseCode(307)
                .addHeader("Location", f.url.newBuilder().encodedPath("/never-follow").build()));
            assertEquals(Receipt.UNKNOWN, f.exchange());
            f.assertOneRequest();
            assertEquals(f.old, f.readCookie());
            assertEquals(2, f.server.getRequestCount());
        }
    }

    @Test public void lostResponseIsUnknownAndDoesNotPublishOrRetry() throws Exception {
        try (Fixture f = new Fixture()) {
            f.server.enqueue(new MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST));
            assertEquals(Receipt.UNKNOWN, f.exchange());
            f.assertOneRequest();
            assertEquals(f.old, f.readCookie());
            assertEquals(1, f.server.getRequestCount());
        }
    }

    @Test public void newerIntentDisqualifiesUnstartedAndInFlightPublications() throws Exception {
        try (Fixture f = new Fixture()) {
            f.server.enqueue(new MockResponse().setResponseCode(200)
                .addHeader("Set-Cookie", f.fresh + ATTRS));
            assertEquals(Receipt.CANDIDATE, f.exchange());
            f.assertOneRequest();
            int obsolete = f.intent.getAndIncrement();
            assertFalse(f.publishForIntent(obsolete, f.fresh + ATTRS, f.fresh, () -> { }));
            assertEquals(f.old, f.readCookie());

            f.server.enqueue(new MockResponse().setResponseCode(200)
                .addHeader("Set-Cookie", f.fresh + ATTRS));
            assertEquals(Receipt.CANDIDATE, f.exchange());
            f.assertOneRequest();
            // A cookie write already dispatched to WebKit is not retractable. Its callback
            // may not certify notification readiness after a newer auth intent begins.
            assertFalse(f.publishForIntent(f.intent.get(), f.fresh + ATTRS, f.fresh,
                () -> f.intent.incrementAndGet()));
        }
    }

    private static final class Fixture implements AutoCloseable {
        private final String name = "qorbaa_qa_" + UUID.randomUUID().toString().replace("-", "");
        private final String old = name + "=fixture_old";
        private final String fresh = name + "=fixture_new";
        private final String explicit = name + "=fixture_explicit";
        private final MockWebServer server = new MockWebServer();
        private final Handler main = new Handler(Looper.getMainLooper());
        private final AtomicInteger intent = new AtomicInteger();
        private final HttpUrl url;
        private final OkHttpClient client;

        Fixture() throws Exception {
            HeldCertificate local = new HeldCertificate.Builder().addSubjectAlternativeName("127.0.0.1").build();
            HandshakeCertificates endpoint = new HandshakeCertificates.Builder().heldCertificate(local).build();
            HandshakeCertificates fixtureTrust = new HandshakeCertificates.Builder()
                .addTrustedCertificate(local.certificate()).build();
            server.useHttps(endpoint.sslSocketFactory(), false);
            server.start(InetAddress.getByName("127.0.0.1"), 0);
            url = new HttpUrl.Builder().scheme("https").host("127.0.0.1").port(server.getPort())
                .encodedPath(ROUTE).build();
            client = new OkHttpClient.Builder()
                .sslSocketFactory(fixtureTrust.sslSocketFactory(), fixtureTrust.trustManager())
                .proxy(Proxy.NO_PROXY).cookieJar(CookieJar.NO_COOKIES)
                .authenticator(Authenticator.NONE).proxyAuthenticator(Authenticator.NONE)
                .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
                .callTimeout(4, TimeUnit.SECONDS).build();
            try {
                assertTrue(writeAndRead(old + ATTRS, old));
            } catch (Exception | AssertionError e) {
                server.close();
                throw e;
            }
        }

        Receipt exchange() {
            RequestBody payload = new RequestBody() {
                @Override public MediaType contentType() { return MediaType.get("application/json"); }
                @Override public long contentLength() { return 2L; }
                @Override public boolean isOneShot() { return true; }
                @Override public void writeTo(BufferedSink sink) throws IOException { sink.writeUtf8("{}"); }
            };
            Request request = new Request.Builder().url(url).header("Cookie", explicit).post(payload).build();
            try (Response response = client.newCall(request).execute()) {
                List<String> cookies = response.headers("Set-Cookie");
                if (response.code() == 401 && cookies.isEmpty()) return Receipt.REJECTED;
                if (response.code() != 200 || !cookies.equals(Collections.singletonList(fresh + ATTRS))) return Receipt.UNKNOWN;
                return Receipt.CANDIDATE; // only the controlled fixture response qualifies
            } catch (IOException e) {
                return Receipt.UNKNOWN; // transport did not prove what the server processed
            }
        }

        void assertOneRequest() throws InterruptedException {
            RecordedRequest request = server.takeRequest(WAIT_SECONDS, TimeUnit.SECONDS);
            assertNotNull(request);
            assertEquals(ROUTE, request.getPath());
            assertEquals("POST", request.getMethod());
            assertEquals(Collections.singletonList(explicit), request.getHeaders().values("Cookie"));
            assertNull(server.takeRequest(350, TimeUnit.MILLISECONDS));
        }

        String readCookie() throws Exception {
            CompletableFuture<String> read = new CompletableFuture<>();
            assertTrue(main.post(() -> read.complete(findExact(CookieManager.getInstance().getCookie(url.toString())))));
            return read.get(WAIT_SECONDS, TimeUnit.SECONDS);
        }

        boolean writeAndRead(String serialized, String expected) throws Exception {
            CompletableFuture<Boolean> written = new CompletableFuture<>();
            assertTrue(main.post(() -> {
                CookieManager manager = CookieManager.getInstance();
                manager.setCookie(url.toString(), serialized, accepted -> written.complete(
                    (expected == null || Boolean.TRUE.equals(accepted)) && java.util.Objects.equals(expected,
                        findExact(manager.getCookie(url.toString())))));
            }));
            return written.get(WAIT_SECONDS, TimeUnit.SECONDS);
        }

        boolean publishForIntent(int expectedIntent, String serialized, String expectedCookie,
                                 Runnable afterQueueingWrite) throws Exception {
            CompletableFuture<Boolean> published = new CompletableFuture<>();
            assertTrue(main.post(() -> {
                if (intent.get() != expectedIntent) { published.complete(false); return; }
                CookieManager manager = CookieManager.getInstance();
                manager.setCookie(url.toString(), serialized, accepted -> published.complete(
                    intent.get() == expectedIntent && Boolean.TRUE.equals(accepted)
                    && expectedCookie.equals(findExact(manager.getCookie(url.toString())))));
                afterQueueingWrite.run();
            }));
            return published.get(WAIT_SECONDS, TimeUnit.SECONDS);
        }

        private String findExact(String header) {
            String result = null;
            if (header != null) for (String part : header.split(";")) {
                String cookie = part.trim();
                if (cookie.startsWith(name + "=")) {
                    if (result != null) throw new AssertionError("Ambiguous fixture cookie");
                    result = cookie;
                }
            }
            return result;
        }

        @Override public void close() throws Exception {
            try {
                assertTrue(writeAndRead(name + "=" + ATTRS + "; Max-Age=0", null));
            } finally {
                client.connectionPool().evictAll();
                server.close();
            }
        }
    }
}
