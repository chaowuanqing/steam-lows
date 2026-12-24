package com.chaowuanqing.screeningo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.IBinder;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 后台消息提醒服务：每 30 秒拉一次 /api/notifications（帖子回复/好友消息/审核），
 * 不管 App 在不在前台都用系统通知提醒（像微信/QQ 一样）。
 * 开关/账号由 JS 通过 ScreenLingoPlugin.setNotifySettings 写入 SharedPreferences("sz_notify")。
 */
public class NotifyService extends Service {
    static final String CHANNEL_SERVICE = "sz-notify-service";
    static final String CHANNEL_MSG = "sz-notify-msg";
    static final int SERVICE_NOTIFY_ID = 7303;
    private static volatile boolean alive = false;
    private volatile boolean running = false;
    private Thread worker;

    public static boolean isRunning() { return alive; }

    @Override
    public void onCreate() {
        super.onCreate();
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 26 && nm != null) {
                NotificationChannel ch1 = new NotificationChannel(CHANNEL_SERVICE, "消息提醒保活", NotificationManager.IMPORTANCE_MIN);
                ch1.setDescription("开启消息通知后保持后台运行");
                ch1.setShowBadge(false);
                nm.createNotificationChannel(ch1);
                NotificationChannel ch2 = new NotificationChannel(CHANNEL_MSG, "消息与审核提醒", NotificationManager.IMPORTANCE_HIGH);
                ch2.setDescription("帖子回复、好友消息、审核结果和审核待办");
                nm.createNotificationChannel(ch2);
            }
            Notification.Builder b = new Notification.Builder(this);
            b.setContentTitle("穗织工坊");
            b.setContentText("正在接收消息和审核提醒（可在「我的 → 消息通知」关闭）");
            b.setSmallIcon(android.R.drawable.ic_dialog_info);
            b.setOngoing(true);
            if (Build.VERSION.SDK_INT >= 26) b.setChannelId(CHANNEL_SERVICE);
            startForeground(SERVICE_NOTIFY_ID, b.build());
            alive = true;
        } catch (Throwable e) {
            alive = false;
            try { stopSelf(); } catch (Throwable ignored) {}
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && "STOP".equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!running) {
            running = true;
            worker = new Thread(() -> {
                try {
                    while (running) {
                        try {
                            SharedPreferences sp = getSharedPreferences("sz_notify", Context.MODE_PRIVATE);
                            String token = sp.getString("token", "");
                            if (!sp.getBoolean("enabled", false) || token == null || token.isEmpty()) break;
                            pollOnce(sp, token);
                        } catch (Throwable ignored) {}
                        try { Thread.sleep(30000L); } catch (InterruptedException e) { break; }
                    }
                } finally {
                    running = false;
                    try { stopSelf(); } catch (Throwable ignored) {}
                }
            }, "sz-notify-poll");
            try { worker.start(); } catch (Throwable e) { running = false; }
        }
        return START_STICKY;
    }

    private void pollOnce(SharedPreferences sp, String token) {
        try {
            String base = sp.getString("base", "https://suizhi-relay.pages.dev");
            if (base == null || base.isEmpty()) base = "https://suizhi-relay.pages.dev";
            if (base.endsWith("/")) base = base.substring(0, base.length() - 1);
            long lastId = sp.getLong("lastId", 0L);
            String text = httpGet(base + "/api/notifications?after=" + lastId, token);
            JSONObject root = new JSONObject(text);
            JSONArray items = root.optJSONArray("items");
            if (items == null || items.length() == 0) return;
            long maxId = lastId;
            boolean baseline = lastId == 0L;
            for (int i = 0; i < items.length(); i++) {
                JSONObject it = items.optJSONObject(i);
                if (it == null) continue;
                long id = it.optLong("id", 0L);
                if (id <= lastId) continue;
                if (id > maxId) maxId = id;
                if (baseline) continue;
                String type = it.optString("type", "");
                boolean allowed;
                if ("reply".equals(type)) allowed = sp.getBoolean("reply", true);
                else if ("friend_msg".equals(type) || "friend_req".equals(type)) allowed = sp.getBoolean("friend", true);
                else if ("audit".equals(type) || "review".equals(type)) allowed = sp.getBoolean("audit", true);
                else allowed = false;
                if (allowed) postMessage(id, it.optString("title", "新通知"), it.optString("body", ""), it.optString("link", ""));
            }
            if (maxId > lastId) sp.edit().putLong("lastId", maxId).apply();
        } catch (Throwable ignored) {}
    }

    private String httpGet(String url, String token) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestMethod("GET");
        c.setRequestProperty("Authorization", "Bearer " + token);
        c.setRequestProperty("Accept", "application/json");
        try {
            int code = c.getResponseCode();
            if (code != 200 && code != 201) return "";
            InputStream in = c.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            in.close();
            return new String(out.toByteArray(), "UTF-8");
        } finally {
            c.disconnect();
        }
    }

    private void postMessage(long id, String title, String body, String link) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm == null) return;
            Notification.Builder b = new Notification.Builder(this);
            b.setContentTitle(title == null || title.isEmpty() ? "穗织工坊" : title);
            b.setContentText(body == null ? "" : body);
            b.setStyle(new Notification.BigTextStyle().bigText(body == null ? "" : body));
            b.setSmallIcon(android.R.drawable.ic_dialog_info);
            b.setAutoCancel(true);
            if (Build.VERSION.SDK_INT >= 26) b.setChannelId(CHANNEL_MSG);
            Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                launch.putExtra("sz_link", link == null ? "" : link);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
                PendingIntent pi = PendingIntent.getActivity(this, (int) (id & 0x7fffffff), launch, flags);
                b.setContentIntent(pi);
            }
            nm.notify((int) (100000 + (id % 1000000)), b.build());
        } catch (Throwable ignored) {}
    }

    @Override
    public void onDestroy() {
        alive = false;
        running = false;
        if (worker != null) worker.interrupt();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
