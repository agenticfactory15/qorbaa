package com.qorbaa.members.preview;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AlertDialog;
import androidx.core.view.OneShotPreDrawListener;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final String PERMISSION_PREFS = "qorbaa_first_launch_permissions";
    private static final String LEGACY_REQUESTED = "post_notifications_requested";
    private static final String REQUEST_COMPLETED = "post_notifications_completed";
    private static final String FALLBACK_SEEN = "post_notifications_settings_offered";
    private static final String REQUEST_PENDING = "post_notifications_pending";
    private boolean awaitingResult;
    private boolean frameScheduled;
    private AlertDialog settingsOffer;

    private final ActivityResultLauncher<String> notificationPermission = registerForActivityResult(
            new ActivityResultContracts.RequestPermission(), granted -> {
                awaitingResult = false;
                // A dismissal also ends the automatic offer for this installation.
                permissionPrefs().edit().putBoolean(REQUEST_COMPLETED, true).apply();
                if (!granted) schedulePermissionCheck();
            });

    @Override
    public void onCreate(Bundle savedInstanceState) {
        awaitingResult = savedInstanceState != null && savedInstanceState.getBoolean(REQUEST_PENDING);
        registerPlugin(QurbaApiPlugin.class);
        registerPlugin(QurbaPushPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        outState.putBoolean(REQUEST_PENDING, awaitingResult);
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) schedulePermissionCheck();
    }

    private SharedPreferences permissionPrefs() {
        return getSharedPreferences(PERMISSION_PREFS, MODE_PRIVATE);
    }

    private void schedulePermissionCheck() {
        if (Build.VERSION.SDK_INT < 33 || frameScheduled || !hasWindowFocus()
                || isFinishing() || isDestroyed()) return;
        View decor = getWindow().getDecorView();
        frameScheduled = true;
        // Wait for a frame in the focused app window before opening system UI.
        OneShotPreDrawListener.add(decor, () -> decor.post(() -> {
            frameScheduled = false;
            if (hasWindowFocus() && !isFinishing() && !isDestroyed()) checkNotificationPermission();
        }));
        decor.invalidate();
    }

    private void checkNotificationPermission() {
        String permission = Manifest.permission.POST_NOTIFICATIONS;
        SharedPreferences prefs = permissionPrefs();
        switch (FirstLaunchNotificationPermission.nextAction(
                Build.VERSION.SDK_INT, awaitingResult,
                checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED,
                prefs.getBoolean(REQUEST_COMPLETED, false) || prefs.getBoolean(LEGACY_REQUESTED, false),
                shouldShowRequestPermissionRationale(permission),
                prefs.getBoolean(FALLBACK_SEEN, false))) {
            case REQUEST:
                awaitingResult = true;
                notificationPermission.launch(permission);
                break;
            case OFFER_SETTINGS:
                if (settingsOffer != null) return;
                settingsOffer = new AlertDialog.Builder(this)
                        .setMessage("إشعارات قربى غير مفعّلة. يمكنك متابعة استخدام التطبيق أو تفعيلها من إعدادات الجهاز.")
                        .setPositiveButton("إعدادات الإشعارات", (dialog, which) -> openNotificationSettings())
                        .setNegativeButton("متابعة", null)
                        .create();
                settingsOffer.setOnDismissListener(dialog -> {
                    settingsOffer = null;
                    prefs.edit().putBoolean(FALLBACK_SEEN, true).apply();
                });
                settingsOffer.show();
                break;
            case NONE:
                break;
        }
    }

    private void openNotificationSettings() {
        try {
            startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
        } catch (ActivityNotFoundException unavailable) {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", getPackageName(), null)));
        }
    }
}
