package com.qorbaa.members.preview;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public class QurbaMessagingService extends FirebaseMessagingService {
    private static final String CHANNEL = "qorbaa-inbox";

    static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT >= 26) {
            context.getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "تنبيهات قُربى", NotificationManager.IMPORTANCE_DEFAULT)
            );
        }
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        synchronized (QurbaPushPlugin.BINDING_LOCK) {
            String binding = QurbaPushPlugin.binding(this);
            String route = message.getData().get("route");
            boolean test = "test".equals(route);
            if (!QurbaPushBinding.accepts(binding, message.getData().get("binding"), route)
                || !NotificationManagerCompat.from(this).areNotificationsEnabled()) return;
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;

            createChannel(this);
            String scheme = "com.qorbaa".equals(getPackageName()) ? "qorbaa" : "qorbaa-preview";
            Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(scheme + "://push/" + route), this, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            int id = test ? 2 : 1;
            PendingIntent tap = PendingIntent.getActivity(this, id, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            NotificationCompat.Builder alert = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_push_notification)
                .setContentTitle("قُربى")
                .setContentText(test ? "هكذا تصلك تنبيهات قُربى" : "لديك إشعار جديد")
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setContentIntent(tap)
                .setAutoCancel(true);
            getSystemService(NotificationManager.class).notify(id, alert.build());
        }
    }
}
