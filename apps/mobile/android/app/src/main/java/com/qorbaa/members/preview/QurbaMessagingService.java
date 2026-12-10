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
        show(this, message.getData().get("binding"), message.getData().get("route"));
    }

    // The same delivery path is exercised on the isolated Android emulator with synthetic data.
    static void show(Context context, String binding, String route) {
        QurbaPushPlugin.displayIfCurrent(context, binding, route, () -> {
            boolean test = "test".equals(route);
            if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return;
            if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;

            createChannel(context);
            String scheme = "com.qorbaa".equals(context.getPackageName()) ? "qorbaa" : "qorbaa-preview";
            Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(scheme + "://push/" + route), context, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            int id = test ? 2 : 1;
            PendingIntent tap = PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            NotificationCompat.Builder alert = new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_push_notification)
                .setContentTitle("قُربى")
                .setContentText(test ? "هكذا تصلك تنبيهات قُربى" : "لديك إشعار جديد")
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setContentIntent(tap)
                .setAutoCancel(true);
            context.getSystemService(NotificationManager.class).notify(id, alert.build());
        });
    }
}
