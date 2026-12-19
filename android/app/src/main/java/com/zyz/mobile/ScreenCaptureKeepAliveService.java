package com.zyz.mobile;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;

public final class ScreenCaptureKeepAliveService extends Service {
    private static final String CHANNEL = "zyz-screen-share";

    static final int STOP = 7;
    private ResultReceiver current;
    private int session;
    private final BroadcastReceiver lock = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { end(); }
    };
    @Override public void onCreate() {
        super.onCreate();
        registerReceiver(lock,new IntentFilter(Intent.ACTION_SCREEN_OFF));
    }
    private void end() {
        if (current != null) current.send(STOP,null);
        current = null;
        stopSelf();
    }
    @Override public void onTaskRemoved(Intent root) { end(); }
    @Override public void onDestroy() {
        unregisterReceiver(lock);
        if (current != null) current.send(STOP,null);
        super.onDestroy();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if ("zyz.stop".equals(intent.getAction())) {
            if (current == null || intent.getIntExtra("session",-1) == session) end();
            return START_NOT_STICKY;
        }
        session = intent.getIntExtra("session",0);
        ResultReceiver ready = intent.getParcelableExtra("ready");
        if (ready == null) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        try {
            getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Compartilhamento de tela", NotificationManager.IMPORTANCE_LOW));
            PendingIntent open = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            current = ready;
            PendingIntent stop = PendingIntent.getService(this,session,
                new Intent(this,ScreenCaptureKeepAliveService.class).setAction("zyz.stop").putExtra("session",session),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification notification = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle("zyz • Compartilhando a tela")
                .setContentIntent(open).setContentText("Toque para voltar e encerrar")
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_pause,"Parar transmissão",stop).build())
                .setOngoing(true).build();
            if (Build.VERSION.SDK_INT >= 29) {
                int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
                startForeground(7, notification, type);
            } else startForeground(7, notification);
            ready.send(Activity.RESULT_OK, null);
        } catch (RuntimeException error) {
            ready.send(Activity.RESULT_CANCELED, null);
            stopSelf(startId);
        }
        return START_NOT_STICKY;
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
