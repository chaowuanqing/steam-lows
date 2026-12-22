package com.chaowuanqing.screeningo;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.core.content.ContextCompat;

/** 手机重启后如果开着消息通知，自动把后台提醒服务拉起来（不用重新打开 App） */
public class NotifyBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            if (intent == null || !Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
            SharedPreferences sp = context.getSharedPreferences("sz_notify", Context.MODE_PRIVATE);
            String token = sp.getString("token", "");
            if (!sp.getBoolean("enabled", false) || token == null || token.isEmpty()) return;
            sp.edit().putBoolean("fg", false).apply();
            Intent i = new Intent(context, NotifyService.class);
            if (Build.VERSION.SDK_INT >= 26) ContextCompat.startForegroundService(context, i);
            else context.startService(i);
        } catch (Throwable ignored) {}
    }
}
