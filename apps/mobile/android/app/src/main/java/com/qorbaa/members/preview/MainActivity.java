package com.qorbaa.members.preview;

import android.Manifest;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int FIRST_NOTIFICATION_PERMISSION = 41237;
    private static final String PERMISSION_PREFS = "qorbaa_first_launch_permissions";
    private static final String REQUESTED = "post_notifications_requested";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(QurbaApiPlugin.class);
        registerPlugin(QurbaPushPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onPostResume() {
        super.onPostResume();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || isFinishing()) return;
        String permission = Manifest.permission.POST_NOTIFICATIONS;
        SharedPreferences prefs = getSharedPreferences(PERMISSION_PREFS, MODE_PRIVATE);
        if (!FirstLaunchNotificationPermission.shouldRequest(
                Build.VERSION.SDK_INT, prefs.getBoolean(REQUESTED, false),
                checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED,
                shouldShowRequestPermissionRationale(permission))) return;
        // Record the attempt before Android can pause, recreate or resume this Activity.
        // This is OS permission only. Do not enable FCM, produce a token or subscribe a member here.
        if (!prefs.edit().putBoolean(REQUESTED, true).commit()) return;
        requestPermissions(new String[]{permission}, FIRST_NOTIFICATION_PERMISSION);
    }
}