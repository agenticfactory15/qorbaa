package com.qorbaa.members.preview;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.CancellationSignal;
import android.os.Process;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.Arrays;
import java.util.Collections;
import java.util.Map;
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

    // These hold one small validated template in memory until the user finishes Android's
    // document picker. Never accept a destination or a URL from JavaScript.
    private final Object templateLock = new Object();
    private int activeSessionMutations;
    private long sessionEpoch;
    private TemplateSave pendingTemplate;
    private ImportPicker pendingImport;

    private static final class ImportPicker {
        final PluginCall call;
        final long epoch;
        final String cookie;
        final CancellationSignal cancellation = new CancellationSignal();
        ImportPicker(PluginCall call, long epoch, String cookie) {
            this.call = call;
            this.epoch = epoch;
            this.cookie = cookie;
        }
    }

    private static final class TemplateSave {
        final PluginCall call;
        final URI url;
        final byte[] session;
        final long epoch;
        byte[] workbook;
        TemplateSave(PluginCall call, URI url, byte[] session, long epoch) {
            this.call = call;
            this.url = url;
            this.session = session;
            this.epoch = epoch;
        }
        void discard() {
            if (workbook != null) Arrays.fill(workbook, (byte) 0);
            workbook = null;
        }
    }

    private byte[] templateSession(URI url) throws Exception {
        CookieHandler cookies = CookieHandler.getDefault();
        if (cookies == null) return null;
        for (Map.Entry<String, List<String>> entry : cookies.get(url, Collections.emptyMap()).entrySet()) {
            if ("Cookie".equalsIgnoreCase(entry.getKey())) {
                return QurbaTemplatePolicy.sessionFingerprint(String.join("; ", entry.getValue()));
            }
        }
        return null;
    }

    // Caller holds templateLock. Session-changing native requests start under the same
    // lock; they invalidate this work before touching the network, not after swapping cookies.
    private boolean currentTemplate(TemplateSave task) throws Exception {
        return pendingTemplate == task && QurbaTemplatePolicy.sessionStillCurrent(task.epoch, sessionEpoch,
            activeSessionMutations, task.session, templateSession(task.url));
    }

    private void finishTemplate(TemplateSave task, String outcome) {
        synchronized (templateLock) {
            if (pendingTemplate != task) return;
            task.discard();
            pendingTemplate = null;
        }
        task.call.resolve(new JSObject().put("status", outcome));
    }

    @PluginMethod
    public void saveImportTemplate(PluginCall call) {
        TemplateSave task;
        synchronized (templateLock) {
            if (pendingTemplate != null || pendingImport != null || activeSessionMutations != 0) {
                call.resolve(new JSObject().put("status", "busy"));
                return;
            }
            try {
                URI url = QurbaTemplatePolicy.endpoint(getConfig().getString("origin", ""));
                byte[] session = templateSession(url);
                if (session == null) {
                    call.resolve(new JSObject().put("status", "sign_in"));
                    return;
                }
                task = new TemplateSave(call, url, session, sessionEpoch);
                pendingTemplate = task;
            } catch (Exception error) {
                call.resolve(new JSObject().put("status", "error"));
                return;
            }
        }
        try {
            requests.execute(() -> prepareTemplate(task));
        } catch (RejectedExecutionException error) {
            finishTemplate(task, "error");
        }
    }

    private void prepareTemplate(TemplateSave task) {
        HttpURLConnection connection = null;
        byte[] workbook = null;
        try {
            synchronized (templateLock) {
                if (!currentTemplate(task)) { finishTemplate(task, "session_changed"); return; }
            }
            connection = (HttpURLConnection) task.url.toURL().openConnection();
            configure(connection, "GET");
            connection.setRequestProperty("Accept", QurbaTemplatePolicy.MIME);
            int status = connection.getResponseCode();
            if (status == 401 || status == 403) {
                finishTemplate(task, "sign_in");
                return;
            }
            workbook = QurbaTemplatePolicy.workbook(status, connection.getContentType(), connection.getContentLengthLong(),
                status == 200 ? connection.getInputStream() : null);
            synchronized (templateLock) {
                if (!currentTemplate(task)) { finishTemplate(task, "session_changed"); return; }
                task.workbook = workbook;
                workbook = null; // The task owns the small in-memory payload now.
            }
            getActivity().runOnUiThread(() -> {
                try {
                    synchronized (templateLock) {
                        if (!currentTemplate(task)) { finishTemplate(task, "session_changed"); return; }
                        Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(QurbaTemplatePolicy.MIME).putExtra(Intent.EXTRA_TITLE, QurbaTemplatePolicy.NAME);
                        startActivityForResult(task.call, save, "afterTemplatePicker");
                    }
                } catch (Exception error) {
                    finishTemplate(task, "error");
                }
            });
        } catch (Exception error) {
            finishTemplate(task, "error");
        } finally {
            if (workbook != null) Arrays.fill(workbook, (byte) 0);
            if (connection != null) connection.disconnect();
        }
    }

    @ActivityCallback
    private void afterTemplatePicker(PluginCall call, ActivityResult result) {
        TemplateSave task;
        synchronized (templateLock) { task = pendingTemplate; }
        // A killed WebView doesn't retain the validated bytes or the in-memory authorization.
        if (task == null || call == null || !task.call.getCallbackId().equals(call.getCallbackId())) return;
        if (result.getResultCode() != Activity.RESULT_OK) {
            finishTemplate(task, "cancelled");
            return;
        }
        Uri doc = result.getData() == null ? null : result.getData().getData();
        if (doc == null || !"content".equals(doc.getScheme()) || getContext().checkUriPermission(
            doc, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) {
            finishTemplate(task, "error");
            return;
        }
        try {
            requests.execute(() -> {
                try {
                    synchronized (templateLock) {
                        if (!currentTemplate(task) || task.workbook == null) { finishTemplate(task, "session_changed"); return; }
                        try (OutputStream out = getContext().getContentResolver().openOutputStream(doc, "w")) {
                            if (out == null) { finishTemplate(task, "error"); return; }
                            out.write(task.workbook);
                        }
                        finishTemplate(task, "saved");
                    }
                } catch (Exception error) {
                    finishTemplate(task, "error");
                }
            });
        } catch (RejectedExecutionException error) {
            finishTemplate(task, "error");
        }
    }

    // QA-only native boundary; no web entry point until the transport is verified.
    // Report a generic disposition only. Never return an Android URI or document metadata.
    @PluginMethod
    public void validateImportDocument(PluginCall call) {
        if ((getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0) {
            call.resolve(new JSObject().put("status", "unavailable"));
            return;
        }
        ImportPicker task;
        synchronized (templateLock) {
            if (pendingImport != null || pendingTemplate != null || activeSessionMutations != 0) {
                call.resolve(new JSObject().put("status", "busy"));
                return;
            }
            String cookie = null;
            if (QurbaImportQa.accepts(getConfig().getString("origin", ""))) {
                try { cookie = QurbaImportQa.cookie(URI.create("https://localhost:18443/api/imports/android")); }
                catch (java.io.IOException | RuntimeException ignored) { /* do not disclose session data */ }
                if (cookie == null) {
                    call.resolve(new JSObject().put("status", "sign_in"));
                    return;
                }
            }
            task = new ImportPicker(call, sessionEpoch, cookie);
            pendingImport = task;
        }
        getActivity().runOnUiThread(() -> {
            try {
                if (!currentImport(task)) { doneImport(task, "session_changed"); return; }
                startActivityForResult(call, QurbaImportDocument.picker(), "afterImportPicker");
            } catch (RuntimeException error) {
                doneImport(task, "error");
            }
        });
    }

    @ActivityCallback
    private void afterImportPicker(PluginCall call, ActivityResult result) {
        ImportPicker task;
        synchronized (templateLock) { task = pendingImport; }
        if (task == null || call == null || !task.call.getCallbackId().equals(call.getCallbackId())) return;
        if (result == null) { doneImport(task, "error"); return; }
        if (result.getResultCode() != Activity.RESULT_OK) {
            doneImport(task, "cancelled");
            return;
        }
        Uri doc = QurbaImportDocument.selectedUri(result.getData());
        if (doc == null) { doneImport(task, "invalid_selection"); return; }
        try {
            requests.execute(() -> {
                try {
                    if (!currentImport(task)) { doneImport(task, "session_changed"); return; }
                    QurbaImportDocument.Metadata meta = QurbaImportDocument.metadata(getContext(), doc, task.cancellation);
                    if (meta == null || task.cookie == null || meta.length == QurbaImportStream.UNKNOWN_SIZE) {
                        doneImport(task, meta == null ? "invalid_selection"
                            : task.cookie == null ? "valid_selection" : "length_required");
                        return;
                    }
                    QurbaImportStream.Gate guard = action -> {
                        if (!currentImport(task) || task.cancellation.isCanceled()
                            || !QurbaImportDocument.hasReadGrant(getContext(), doc)
                            || !task.cookie.equals(QurbaImportQa.cookie(URI.create("https://localhost:18443/api/imports/android")))
                            || !currentImport(task)) {
                            throw new java.io.IOException("Import not current");
                        }
                        // No network while holding the session lock.
                        action.run();
                    };
                    guard.whileCurrent(() -> {});
                    InputStream source = getContext().getContentResolver().openInputStream(doc);
                    if (source == null) { doneImport(task, "invalid_selection"); return; }
                    String status = QurbaImportQa.upload(task.cookie, meta.name, meta.length, source, guard);
                    guard.whileCurrent(() -> {});
                    doneImport(task, status);
                } catch (Exception error) {
                    doneImport(task, "error");
                }
            });
        } catch (RejectedExecutionException error) {
            doneImport(task, "error");
        }
    }

    private boolean currentImport(ImportPicker task) {
        synchronized (templateLock) {
            return pendingImport == task && task.epoch == sessionEpoch && activeSessionMutations == 0;
        }
    }

    private void doneImport(ImportPicker task, String status) {
        synchronized (templateLock) {
            if (pendingImport != task) return;
            if (!currentImport(task)) status = "session_changed";
            pendingImport = null;
        }
        task.call.resolve(new JSObject().put("status", status));
    }

    private static void configure(HttpURLConnection connection, String method) throws Exception {
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(45000);
        connection.setUseCaches(false);
        connection.setRequestMethod(method);
        connection.setRequestProperty("User-Agent", "Qurba Android");
    }

    @Override
    protected void handleOnDestroy() {
        ImportPicker importPicker;
        synchronized (templateLock) {
            importPicker = pendingImport;
            pendingImport = null;
            if (pendingTemplate != null) pendingTemplate.discard();
            pendingTemplate = null;
            sessionEpoch++;
        }
        if (importPicker != null) importPicker.cancellation.cancel();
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
        boolean changesSession = false;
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

            changesSession = QurbaTemplatePolicy.changesSession(method, url.getPath());
            if (changesSession) synchronized (templateLock) {
                activeSessionMutations++;
                sessionEpoch++;
                if (pendingTemplate != null) pendingTemplate.discard();
            }
            connection = (HttpURLConnection) url.toURL().openConnection();
            configure(connection, method);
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
            if (changesSession) synchronized (templateLock) { activeSessionMutations--; }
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
