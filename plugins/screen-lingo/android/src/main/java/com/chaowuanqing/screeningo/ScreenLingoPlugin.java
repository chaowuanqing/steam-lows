package com.chaowuanqing.screeningo;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import android.text.TextUtils;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 屏幕翻译的 JS 桥。页面里用 window.Capacitor.Plugins.ScreenLingo 调。
 *
 * 里程碑 1：只做「无障碍取字 + 悬浮层贴译文」，翻译引擎先返回占位文本。
 */
@CapacitorPlugin(name = "ScreenLingo")
public class ScreenLingoPlugin extends Plugin {

    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("accessibility", isAccessibilityEnabled());
        ret.put("overlay", canDrawOverlays());
        ret.put("running", TranslateAccessibilityService.isActive());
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

    private boolean canDrawOverlays() {
        if (android.os.Build.VERSION.SDK_INT < 23) {
            // Android 5.x 没有「在其他应用上层显示」这个开关，装了就默认可以
            return true;
        }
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
