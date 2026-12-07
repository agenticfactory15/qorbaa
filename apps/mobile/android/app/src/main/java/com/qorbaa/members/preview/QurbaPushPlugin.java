package com.qorbaa.members.preview;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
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
import java.util.UUID;
import java.util.WeakHashMap;

@CapacitorPlugin(name = "QurbaPush", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class QurbaPushPlugin extends Plugin {
    static final Object BINDING_LOCK = new Object();
    private final WeakHashMap<PluginCall, String> attempts = new WeakHashMap<>();

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("qurba.android.push", Context.MODE_PRIVATE);
    }

    private SharedPreferences preferences() {
        return preferences(getContext());
    }

    private boolean configured() {
        return !FirebaseApp.getApps(getContext()).isEmpty();
    }

    static String binding(Context context) {
        return preferences(context).getString("binding", "");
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
        call.resolve(new JSObject().put("configured", configured()).put("permission", permission())
            .put("binding", binding(getContext())));
    }

    @PluginMethod
    public void enable(PluginCall call) {
        if (!configured()) {
            call.reject("Push is unavailable");
            return;
        }
        synchronized (BINDING_LOCK) {
            String binding = UUID.randomUUID().toString();
            attempts.put(call, binding);
            preferences().edit().putString("pending_binding", binding).apply();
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
            String eligibleBinding = attempts.remove(call);
            if (eligibleBinding == null || !eligibleBinding.equals(preferences().getString("pending_binding", ""))) {
                call.reject("Device registration was superseded");
                return;
            }
            if (!permission().equals("granted")) {
                preferences().edit().remove("pending_binding").apply();
                call.resolve(new JSObject().put("permission", "denied"));
                return;
            }
            QurbaMessagingService.createChannel(getContext());
            token(call, eligibleBinding, true);
        }
    }

    @PluginMethod
    public void refresh(PluginCall call) {
        String active = binding(getContext());
        if (configured() && permission().equals("granted") && !active.isEmpty()) {
            token(call, active, false);
        } else {
            call.reject("Push is unavailable");
        }
    }

    private void token(PluginCall call, String binding, boolean pending) {
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(result -> {
            synchronized (BINDING_LOCK) {
                String expected = pending ? preferences().getString("pending_binding", "") : binding(getContext());
                if (!binding.equals(expected)) {
                    call.reject("Device registration was superseded");
                    return;
                }
                if (result.isSuccessful()) {
                    call.resolve(new JSObject().put("permission", "granted").put("token", result.getResult()).put("binding", binding));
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
            if (!binding.equals(preferences().getString("pending_binding", ""))) {
                call.reject("Device registration was superseded");
                return;
            }
            preferences().edit().putString("binding", binding).remove("pending_binding").apply();
            getContext().getSystemService(NotificationManager.class).cancelAll();
        }
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        synchronized (BINDING_LOCK) {
            attempts.clear();
            preferences().edit().remove("binding").remove("pending_binding").apply();
            getContext().getSystemService(NotificationManager.class).cancelAll();
        }
        call.resolve();
    }
}
