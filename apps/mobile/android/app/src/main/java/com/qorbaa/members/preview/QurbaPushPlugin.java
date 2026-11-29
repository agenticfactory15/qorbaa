package com.qorbaa.members.preview;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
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

@CapacitorPlugin(name = "QurbaPush", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class QurbaPushPlugin extends Plugin {
    private boolean configured() {
        return !FirebaseApp.getApps(getContext()).isEmpty();
    }

    static String binding(Context context) {
        return context.getSharedPreferences("qurba.android.push", Context.MODE_PRIVATE).getString("binding", "");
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
        call.resolve(new JSObject().put("configured", configured()).put("permission", permission()).put("binding", binding(getContext())));
    }

    @PluginMethod
    public void enable(PluginCall call) {
        if (!configured()) {
            call.reject("Push is unavailable");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && permission().equals("prompt")) {
            requestPermissionForAlias("notifications", call, "afterPermission");
        } else {
            afterPermission(call);
        }
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (!permission().equals("granted")) {
            call.resolve(new JSObject().put("permission", "denied"));
            return;
        }
        QurbaMessagingService.createChannel(getContext());
        token(call, UUID.randomUUID().toString());
    }

    @PluginMethod
    public void refresh(PluginCall call) {
        String active = binding(getContext());
        if (configured() && permission().equals("granted") && !active.isEmpty()) {
            token(call, active);
        } else {
            call.reject("Push is unavailable");
        }
    }

    private void token(PluginCall call, String binding) {
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(result -> {
            if (result.isSuccessful()) {
                call.resolve(new JSObject().put("permission", "granted").put("token", result.getResult()).put("binding", binding));
            } else {
                call.reject("Device registration failed");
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
        getContext().getSharedPreferences("qurba.android.push", Context.MODE_PRIVATE).edit().putString("binding", binding).apply();
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        getContext().getSharedPreferences("qurba.android.push", Context.MODE_PRIVATE).edit().remove("binding").apply();
        getContext().getSystemService(NotificationManager.class).cancelAll();
        call.resolve();
    }
}
