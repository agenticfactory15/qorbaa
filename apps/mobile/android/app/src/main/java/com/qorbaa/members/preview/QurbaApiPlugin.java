package com.qorbaa.members.preview;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "QurbaApi")
public class QurbaApiPlugin extends Plugin {
    private static final int MAX_BODY = 8 * 1024 * 1024;
    private static final int MAX_RESPONSE = 16 * 1024 * 1024;
    private static final List<String> METHODS = Arrays.asList("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE");

    // Capacitor's bridge handler also delivers navigation and configuration calls.
    // Keep blocking HTTPS I/O off that handler so a slow request cannot delay them.
    private final ThreadPoolExecutor requests = new ThreadPoolExecutor(
        4, 4, 0, TimeUnit.MILLISECONDS, new ArrayBlockingQueue<>(32)
    );

    @Override
    protected void handleOnDestroy() {
        requests.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void configuration(PluginCall call) {
        call.resolve(new JSObject().put("origin", getConfig().getString("origin", "")));
    }

    @PluginMethod
    public void openGoogle(PluginCall call) {
        String state = call.getString("state", "");
        Uri origin = Uri.parse(getConfig().getString("origin", ""));
        if (!state.matches("[A-Za-z0-9_-]{43}") || !"https".equals(origin.getScheme()) || origin.getHost() == null) {
            call.reject("Invalid Google sign-in request");
            return;
        }
        Uri url = origin.buildUpon().path("/api/auth/google/android/open").appendQueryParameter("state", state).build();
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
                call.resolve();
            } catch (ActivityNotFoundException error) {
                call.reject("No browser is available");
            }
        });
    }

    @PluginMethod
    public void request(PluginCall call) {
        try {
            requests.execute(() -> send(call));
        } catch (RejectedExecutionException ignored) {
            call.reject("Preview API request queue is unavailable");
        }
    }

    private void send(PluginCall call) {
        HttpURLConnection connection = null;
        try {
            URI origin = URI.create(getConfig().getString("origin", ""));
            URI relative = URI.create(call.getString("path", ""));
            URI url = origin.resolve(relative).normalize();
            String method = call.getString("method", "");
            if (!"https".equals(origin.getScheme()) || origin.getHost() == null
                || relative.isAbsolute() || relative.getRawAuthority() != null || relative.getRawFragment() != null
                || !origin.getRawAuthority().equals(url.getRawAuthority()) || !url.getPath().startsWith("/api/")
                || !url.getPath().equals(URI.create(url.getPath()).normalize().getPath())
                || url.getPath().contains("\\") || !METHODS.contains(method)) {
                call.reject("Invalid preview API request");
                return;
            }

            connection = (HttpURLConnection) url.toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(45000);
            connection.setUseCaches(false);
            connection.setRequestMethod(method);
            connection.setRequestProperty("User-Agent", "Qurba Android");
            String contentType = call.getString("contentType");
            if (contentType != null) connection.setRequestProperty("Content-Type", contentType);

            // Capacitor's native CookieHandler backs this HTTPS connection with the app's persistent cookie jar.
            String encoded = call.getString("body");
            if (encoded != null) {
                if (encoded.length() > 4 * ((MAX_BODY + 2) / 3)) throw new IllegalArgumentException();
                byte[] body = Base64.decode(encoded, Base64.DEFAULT);
                if (body.length > MAX_BODY) throw new IllegalArgumentException();
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(body.length);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(body);
                }
            }
            int status = connection.getResponseCode();
            if (status >= 300 && status < 400) {
                call.reject("Preview API redirects are disabled");
                return;
            }
            String responseType = connection.getContentType();
            byte[] data = readBody(status >= 400 ? connection.getErrorStream() : connection.getInputStream());
            call.resolve(new JSObject()
                .put("status", status)
                .put("contentType", responseType == null ? "" : responseType)
                .put("body", Base64.encodeToString(data, Base64.NO_WRAP)));
        } catch (Exception ignored) {
            call.reject("Preview API request failed");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private byte[] readBody(InputStream stream) throws Exception {
        if (stream == null) return new byte[0];
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int size;
            while ((size = input.read(buffer)) != -1) {
                if (output.size() + size > MAX_RESPONSE) throw new IllegalArgumentException();
                output.write(buffer, 0, size);
            }
            return output.toByteArray();
        }
    }
}
