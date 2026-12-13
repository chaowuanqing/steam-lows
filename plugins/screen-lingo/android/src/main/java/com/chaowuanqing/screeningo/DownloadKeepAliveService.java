package com.chaowuanqing.screeningo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

/**
 * 前台服务：只干一件事——让 App 在后台时进程不被回收。
 *
 * 为什么需要：SAF 下载（自己写文件）跑在 App 的线程里，退到后台/锁屏后
 * 进程一旦被系统回收，下载就断了。带一个前台通知能把进程保活。
 * 用系统 DownloadManager 的下载本来就不用这个。
 */
public class DownloadKeepAliveService extends Service {

    static final String CHANNEL = "sz-download";
    static volatile int active = 0;

    public static void begin(Context ctx) {
        active++;
        try {
            Intent i = new Intent(ctx, DownloadKeepAliveService.class);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Throwable ignored) {
            active = Math.max(0, active - 1);
        }
    }

    public static void finish(Context ctx) {
        active = Math.max(0, active - 1);
        if (active > 0) return;
        try {
            ctx.stopService(new Intent(ctx, DownloadKeepAliveService.class));
        } catch (Throwable ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 26 && nm != null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "下载", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("后台下载时保持运行");
                nm.createNotificationChannel(ch);
            }
            Notification.Builder b = new Notification.Builder(this);
            b.setContentTitle("穗织工坊");
            b.setContentText("正在后台下载，完成后会自动结束");
            b.setSmallIcon(android.R.drawable.stat_sys_download);
            b.setOngoing(true);
            if (Build.VERSION.SDK_INT >= 26) b.setChannelId(CHANNEL);
            startForeground(7302, b.build());
        } catch (Throwable ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // 进程被系统重启时 active 会归零：没有下载任务就直接收掉，别挂个空通知
        if (active <= 0) {
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
