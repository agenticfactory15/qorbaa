package com.qorbaa.members.preview;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.text.TextUtils;
import android.util.Base64;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.LinkedHashSet;
import java.util.UUID;
import java.util.WeakHashMap;
import org.json.JSONArray;

@CapacitorPlugin(name = "QurbaPush", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class QurbaPushPlugin extends Plugin {
    private static final Object BINDING_LOCK = new Object();
    private static int sessionMutations;
    private static long sessionEpoch;
    private static final int PROOF_LIMIT = 4;

    private static final class Binding {
        final String id;
        final String origin;
        final byte[] session;
        final long epoch;

        Binding(String id, String origin, byte[] session) {
            this.id = id;
            this.origin = origin;
            this.session = session;
            this.epoch = sessionEpoch;
        }
    }

    private final WeakHashMap<PluginCall, Binding> attempts = new WeakHashMap<>();

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("qurba.android.push", Context.MODE_PRIVATE);
    }

    private SharedPreferences preferences() {
        return preferences(getContext());
    }

    private boolean configured() {
        return !FirebaseApp.getApps(getContext()).isEmpty();
    }

    private String origin() {
        return getBridge().getConfig().getPluginConfiguration("QurbaApi").getString("origin", "");
    }

    private static Binding storedBinding(Context context) {
        SharedPreferences prefs = preferences(context);
        return new Binding(prefs.getString("binding", ""), prefs.getString("origin", ""),
            readSession(prefs, "session"));
    }

    private static byte[] readSession(SharedPreferences prefs, String key) {
        try { return Base64.decode(prefs.getString(key, ""), Base64.DEFAULT); }
        catch (IllegalArgumentException invalid) { return null; }
    }

    // A former binding can prove ownership on explicit opt-in, but cannot authorize display.
    // Keep pending IDs as well because their server commit can outlive an aborted response.
    private static LinkedHashSet<String> previousBindings(SharedPreferences prefs) {
        LinkedHashSet<String> ids = new LinkedHashSet<>();
        ids.add(prefs.getString("binding", ""));
        ids.add(prefs.getString("last_active_binding", ""));
        for (String id : prefs.getString("previous_bindings", "").split(",")) ids.add(id);
        ids.remove("");
        return ids;
    }

    private static void retire(Context context, boolean active) {
        SharedPreferences prefs = preferences(context);
        LinkedHashSet<String> ids = new LinkedHashSet<>();
        ids.add(prefs.getString("pending_binding", ""));
        ids.addAll(previousBindings(prefs));
        ids.remove("");
        SharedPreferences.Editor edit = prefs.edit().remove("pending_binding").remove("pending_session")
            .putString("previous_bindings", TextUtils.join(",", ids.stream().limit(PROOF_LIMIT).toArray(String[]::new)));
        if (active) {
            String former = prefs.getString("binding", "");
            if (!former.isEmpty()) edit.putString("last_active_binding", former);
            edit.remove("binding").remove("origin").remove("session");
        }
        edit.apply();
    }

    static void beginSessionChange(Context context, boolean signingOut) {
        synchronized (BINDING_LOCK) {
            retire(context, signingOut);
            sessionEpoch++;
            sessionMutations++;
            context.getSystemService(NotificationManager.class).cancelAll();
        }
    }

    static void endSessionChange(Context context) {
        synchronized (BINDING_LOCK) {
            sessionMutations--;
            Binding active = storedBinding(context);
            if (!QurbaPushBinding.sameSession(active.session, QurbaPushDelivery.session(active.origin))) retire(context, true);
        }
    }

    private static boolean current(Binding binding) {
        return sessionMutations == 0 && binding.epoch == sessionEpoch
            && QurbaPushBinding.sameSession(binding.session, QurbaPushDelivery.session(binding.origin));
    }

    static void displayIfCurrent(Context context, String incoming, String route, Runnable display) {
        final Binding initial;
        synchronized (BINDING_LOCK) {
            initial = storedBinding(context);
            if (!current(initial) || !QurbaPushBinding.accepts(initial.id, incoming, route)) return;
        }
        boolean confirmed = QurbaPushDelivery.confirm(initial.origin, initial.id);
        synchronized (BINDING_LOCK) {
            Binding active = storedBinding(context);
            if (QurbaPushBinding.mayDisplay(active.id, incoming, route, initial.epoch, sessionEpoch,
                sessionMutations, active.session, QurbaPushDelivery.session(active.origin), confirmed)) display.run();
        }
    }

    private String permission() {
        if (Build.VERSION.SDK_INT >= 33) {
            PermissionState state = getPermissionState("notifications");
            if (state != PermissionState.GRANTED) {
                return state == PermissionState.DENIED ? "denied" : "prompt";
            }
        }
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled() ? "granted" : "denied";
    }

    @PluginMethod
    public void status(PluginCall call) {
        synchronized (BINDING_LOCK) {
            Binding active = storedBinding(getContext());
            call.resolve(new JSObject().put("configured", configured()).put("permission", permission())
                .put("binding", current(active) ? active.id : ""));
        }
    }

    @PluginMethod
    public void enable(PluginCall call) {
        if (!configured()) {
            call.reject("Push is unavailable");
            return;
        }
        synchronized (BINDING_LOCK) {
            String origin = origin();
            Binding binding = new Binding(UUID.randomUUID().toString(), origin, QurbaPushDelivery.session(origin));
            if (!current(binding)) {
                call.reject("No current session");
                return;
            }
            retire(getContext(), false);
            if (!preferences().edit().putString("pending_binding", binding.id)
                .putString("pending_session", Base64.encodeToString(binding.session, Base64.NO_WRAP)).commit()) {
                call.reject("Device registration could not be saved");
                return;
            }
            attempts.put(call, binding);
        }
        if (Build.VERSION.SDK_INT >= 33 && permission().equals("prompt")) {
            requestPermissionForAlias("notifications", call, "afterPermission");
        } else {
            afterPermission(call);
        }
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        synchronized (BINDING_LOCK) {
            Binding eligibleBinding = attempts.remove(call);
            if (eligibleBinding == null || !current(eligibleBinding)
                || !eligibleBinding.id.equals(preferences().getString("pending_binding", ""))) {
                call.reject("Device registration was superseded");
                return;
            }
            if (!permission().equals("granted")) {
                preferences().edit().remove("pending_binding").remove("pending_session").apply();
                call.resolve(new JSObject().put("permission", "denied"));
                return;
            }
            QurbaMessagingService.createChannel(getContext());
            token(call, eligibleBinding, true);
        }
    }

    @PluginMethod
    public void refresh(PluginCall call) {
        synchronized (BINDING_LOCK) {
            Binding active = storedBinding(getContext());
            if (configured() && permission().equals("granted") && !active.id.isEmpty() && current(active)) {
                token(call, active, false);
            } else {
                call.reject("Push is unavailable");
            }
        }
    }

    private void token(PluginCall call, Binding binding, boolean pending) {
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(result -> {
            synchronized (BINDING_LOCK) {
                String expected = preferences().getString(pending ? "pending_binding" : "binding", "");
                if (!current(binding) || !binding.id.equals(expected)) {
                    call.reject("Device registration was superseded");
                    return;
                }
                if (result.isSuccessful()) {
                    JSObject response = new JSObject().put("permission", "granted")
                        .put("token", result.getResult()).put("binding", binding.id);
                    if (pending) response.put("previousBindings", new JSONArray(previousBindings(preferences())));
                    call.resolve(response);
                } else {
                    call.reject("Device registration failed");
                }
            }
        });
    }

    @PluginMethod
    public void activate(PluginCall call) {
        String binding = call.getString("binding", "");
        if (!binding.matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")) {
            call.reject("Invalid device registration");
            return;
        }
        synchronized (BINDING_LOCK) {
            SharedPreferences prefs = preferences();
            String origin = origin();
            byte[] session = readSession(prefs, "pending_session");
            if (!binding.equals(prefs.getString("pending_binding", ""))
                || !current(new Binding(binding, origin, session))) {
                call.reject("Device registration was superseded");
                return;
            }
            prefs.edit().putString("binding", binding).putString("origin", origin)
                .putString("session", Base64.encodeToString(session, Base64.NO_WRAP))
                .remove("pending_binding").remove("pending_session").remove("previous_bindings").remove("last_active_binding").apply();
            getContext().getSystemService(NotificationManager.class).cancelAll();
        }
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        synchronized (BINDING_LOCK) {
            attempts.clear();
            sessionEpoch++;
            retire(getContext(), true);
            getContext().getSystemService(NotificationManager.class).cancelAll();
        }
        call.resolve();
    }
}
