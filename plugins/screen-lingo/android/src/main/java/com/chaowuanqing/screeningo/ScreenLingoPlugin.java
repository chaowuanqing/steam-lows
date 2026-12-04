package com.chaowuanqing.screeningo;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Rect;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.provider.Settings;
import android.text.TextUtils;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 屏幕翻译的 JS 桥。页面里用 window.Capacitor.Plugins.ScreenLingo 调。
 *
 * 两条路：
 *   start()/stop()              无障碍取字（只对标准控件有效）
 *   requestCapture()/stopCapture()  截屏 + OCR（游戏画面用；要先给悬浮窗权限）
 */
@CapacitorPlugin(name = "ScreenLingo")
public class ScreenLingoPlugin extends Plugin {

    @Override
    public void load() {
        installCrashHandler();
    }

    /** 闪退查不到原因时，至少把崩溃栈落到文件里，下次能读出来。 */
    private void installCrashHandler() {
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            try {
                java.io.File file = new java.io.File(getContext().getFilesDir(), "last-crash.txt");
                java.io.StringWriter buffer = new java.io.StringWriter();
                error.printStackTrace(new java.io.PrintWriter(buffer));
                java.io.FileWriter writer = new java.io.FileWriter(file, false);
                writer.write(new java.util.Date().toString() + " · " + thread.getName() + "\n" + buffer);
                writer.close();
            } catch (Throwable ignored) {
                // 连崩溃都写不下来就算了
            }
            if (previous != null) previous.uncaughtException(thread, error);
        });
    }

    @PluginMethod
    public void getLastCrash(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            java.io.File file = new java.io.File(getContext().getFilesDir(), "last-crash.txt");
            if (!file.exists()) {
                ret.put("text", "");
                call.resolve(ret);
                return;
            }
            java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.FileReader(file));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) sb.append(line).append('\n');
            reader.close();
            ret.put("text", sb.toString());
        } catch (Exception e) {
            ret.put("text", "读取失败：" + e.getMessage());
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getRunLog(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("text", RunLog.read(getContext()));
        ret.put("crash", readCrashFile());
        call.resolve(ret);
    }

    private String readCrashFile() {
        try {
            java.io.File file = new java.io.File(getContext().getFilesDir(), "last-crash.txt");
            if (!file.exists()) return "";
            java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.FileReader(file));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) sb.append(line).append('\n');
            reader.close();
            return sb.toString();
        } catch (Throwable e) {
            return "";
        }
    }

    @PluginMethod
    public void clearRunLog(PluginCall call) {
        RunLog.clear(getContext());
        try {
            java.io.File file = new java.io.File(getContext().getFilesDir(), "last-crash.txt");
            if (file.exists()) file.delete();
        } catch (Throwable ignored) {
            // ignore
        }
        call.resolve();
    }

    @PluginMethod
    public void getTranslateConfig(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            ret.put("endpoint", Translator.endpoint(getContext()));
            ret.put("model", Translator.model(getContext()));
            ret.put("hasKey", !Translator.apiKey(getContext()).isEmpty());
        } catch (Throwable e) {
            ret.put("endpoint", "");
            ret.put("model", "");
            ret.put("hasKey", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void setTranslateConfig(PluginCall call) {
        String endpoint = call.getString("endpoint", "");
        String model = call.getString("model", "");
        android.content.SharedPreferences.Editor editor = Translator.prefs(getContext()).edit();
        editor.putString("endpoint", endpoint == null ? "" : endpoint.trim());
        editor.putString("model", model == null ? "" : model.trim());
        // 只有真的传了 key 才覆盖，否则「只改接口地址」会把已存的 key 清掉
        if (call.hasOption("apiKey")) {
            String key = call.getString("apiKey", "");
            editor.putString("apiKey", key == null ? "" : key.trim());
        }
        editor.apply();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            ret.put("accessibility", isAccessibilityEnabled());
            ret.put("overlay", canDrawOverlays());
            ret.put("running", TranslateAccessibilityService.isActive());
            ret.put("capturing", CaptureService.isRunning());
            ret.put("debug", CaptureService.debugInfo());
            Rect region = CaptureService.getRegion();
            JSObject r = new JSObject();
            r.put("left", region.left);
            r.put("top", region.top);
            r.put("right", region.right);
            r.put("bottom", region.bottom);
            ret.put("region", r);
        } catch (Throwable e) {
            ret.put("error", String.valueOf(e.getMessage()));
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("打不开无障碍设置：" + e.getMessage());
        }
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("打不开悬浮窗设置：" + e.getMessage());
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!isAccessibilityEnabled()) {
            call.reject("还没开启无障碍服务，先去开启");
            return;
        }
        TranslateAccessibilityService.setActive(true);
        JSObject ret = new JSObject();
        ret.put("running", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        TranslateAccessibilityService.setActive(false);
        JSObject ret = new JSObject();
        ret.put("running", false);
        call.resolve(ret);
    }

    /** 请求录屏权限：系统会弹一次授权框，授权后启动截屏翻译服务。 */
    @PluginMethod
    public void requestCapture(PluginCall call) {
        if (!canDrawOverlays()) {
            call.reject("先给「显示在其他应用上层」权限，否则译文没地方画");
            return;
        }
        MediaProjectionManager manager =
                (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (manager == null) {
            call.reject("系统不支持录屏");
            return;
        }
        try {
            startActivityForResult(call, manager.createScreenCaptureIntent(), "onCapturePermission");
        } catch (Exception e) {
            call.reject("打不开录屏授权：" + e.getMessage());
        }
    }

    @ActivityCallback
    private void onCapturePermission(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("取消了录屏授权");
            return;
        }
        Intent intent = new Intent(getContext(), CaptureService.class);
        intent.putExtra(CaptureService.EXTRA_RESULT_CODE, result.getResultCode());
        intent.putExtra(CaptureService.EXTRA_RESULT_DATA, result.getData());
        try {
            ContextCompat.startForegroundService(getContext(), intent);
        } catch (Exception e) {
            call.reject("启动截屏服务失败：" + e.getMessage());
            return;
        }
        JSObject ret = new JSObject();
        ret.put("capturing", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopCapture(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            RunLog.add(getContext(), "页面请求停止");
            getContext().stopService(new Intent(getContext(), CaptureService.class));
            ret.put("capturing", false);
        } catch (Throwable e) {
            ret.put("capturing", false);
            ret.put("error", String.valueOf(e.getMessage()));
        }
        call.resolve(ret);
    }

    /** 设置识别区域，参数是整屏百分比（0~100）。 */
    @PluginMethod
    public void setRegion(PluginCall call) {
        Integer left = call.getInt("left", 4);
        Integer top = call.getInt("top", 70);
        Integer right = call.getInt("right", 96);
        Integer bottom = call.getInt("bottom", 96);
        Rect before = CaptureService.getRegion();
        CaptureService.setRegion(left, top, right, bottom);
        Rect after = CaptureService.getRegion();
        JSObject ret = new JSObject();
        ret.put("left", after.left);
        ret.put("top", after.top);
        ret.put("right", after.right);
        ret.put("bottom", after.bottom);
        ret.put("changed", !before.equals(after));
        call.resolve(ret);
    }

    private boolean canDrawOverlays() {
        if (android.os.Build.VERSION.SDK_INT < 23) return true;
        return Settings.canDrawOverlays(getContext());
    }

    private boolean isAccessibilityEnabled() {
        Context context = getContext();
        String expected = context.getPackageName() + "/" + TranslateAccessibilityService.class.getName();
        String enabled = Settings.Secure.getString(
                context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (enabled == null) return false;
        TextUtils.SimpleStringSplitter splitter = new TextUtils.SimpleStringSplitter(':');
        splitter.setString(enabled);
        while (splitter.hasNext()) {
            if (expected.equalsIgnoreCase(splitter.next())) return true;
        }
        return false;
    }
}
