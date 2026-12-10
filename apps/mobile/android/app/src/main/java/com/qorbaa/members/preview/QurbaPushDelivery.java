package com.qorbaa.members.preview;

import android.webkit.CookieManager;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.CookieHandler;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Push may start this process before the Capacitor bridge or its cookie handler exists. */
final class QurbaPushDelivery {
    private static final String STATUS_PATH = "/api/push/android";

    private QurbaPushDelivery() {}

    private static String cookie(String origin) {
        return CookieManager.getInstance().getCookie(origin + STATUS_PATH);
    }

    static byte[] session(String origin) {
        if (origin.isEmpty()) return null;
        try { return QurbaTemplatePolicy.sessionFingerprint(cookie(origin)); }
        catch (RuntimeException unavailable) { return null; }
    }

    static boolean confirm(String origin, String binding) {
        HttpURLConnection connection = null;
        try {
            // The origin came from native app configuration. Apply the same HTTPS origin policy as the native API.
            URI endpoint = QurbaTemplatePolicy.endpoint(origin).resolve(STATUS_PATH);
            String header = cookie(origin);
            if (QurbaTemplatePolicy.sessionFingerprint(header) == null) return false;
            connection = (HttpURLConnection) endpoint.toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(2000);
            connection.setReadTimeout(2000);
            connection.setRequestProperty("Cache-Control", "no-store");
            // In a running bridge the normal handler supplies this same cookie jar.
            if (CookieHandler.getDefault() == null) connection.setRequestProperty("Cookie", header);
            if (connection.getResponseCode() != 200) return false;
            try (InputStream input = connection.getInputStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                byte[] chunk = new byte[512];
                int count;
                while ((count = input.read(chunk)) != -1) {
                    if (output.size() + count > 1024) return false;
                    output.write(chunk, 0, count);
                }
                return binding.equals(new JSONObject(new String(output.toByteArray(), StandardCharsets.UTF_8)).optString("binding"));
            }
        } catch (Exception unavailable) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
