package com.chaowuanqing.screeningo;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Rect;

/**
 * 屏幕翻译的「布局设置」：识别区域 + 译文放哪。
 *
 * 之前识别区域是写死的（屏幕下方 60%~98%），对话框在别处的游戏就一个都认不到；
 * 译文也固定贴在识别区上方。这里把两样都存进 SharedPreferences，页面里改完立刻生效，
 * 下次开 App 还记得。
 */
final class LayoutStore {

    private static final String PREFS = "screeningo_layout";

    /** 译文位置：0 = 识别区上方（默认，不遮原文）1 = 识别区下方 2 = 屏幕顶部 3 = 屏幕底部 */
    static final int SUB_ABOVE = 0;
    static final int SUB_BELOW = 1;
    static final int SUB_TOP = 2;
    static final int SUB_BOTTOM = 3;

    private static final Rect DEFAULT_REGION = new Rect(4, 60, 96, 98);

    private LayoutStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static Rect region(Context context) {
        SharedPreferences p = prefs(context);
        Rect r = new Rect(
                p.getInt("region_left", DEFAULT_REGION.left),
                p.getInt("region_top", DEFAULT_REGION.top),
                p.getInt("region_right", DEFAULT_REGION.right),
                p.getInt("region_bottom", DEFAULT_REGION.bottom));
        return sanitize(r);
    }

    static void saveRegion(Context context, Rect r) {
        Rect v = sanitize(r);
        prefs(context).edit()
                .putInt("region_left", v.left)
                .putInt("region_top", v.top)
                .putInt("region_right", v.right)
                .putInt("region_bottom", v.bottom)
                .apply();
    }

    static int subtitleMode(Context context) {
        int v = prefs(context).getInt("subtitle_mode", SUB_ABOVE);
        return v < SUB_ABOVE || v > SUB_BOTTOM ? SUB_ABOVE : v;
    }

    static void saveSubtitleMode(Context context, int mode) {
        if (mode < SUB_ABOVE || mode > SUB_BOTTOM) mode = SUB_ABOVE;
        prefs(context).edit().putInt("subtitle_mode", mode).apply();
    }

    /** 译文垂直微调：整屏高度的百分比，-40 ~ 40 */
    static int subtitleOffset(Context context) {
        int v = prefs(context).getInt("subtitle_offset", 0);
        return Math.max(-40, Math.min(40, v));
    }

    static void saveSubtitleOffset(Context context, int offset) {
        prefs(context).edit().putInt("subtitle_offset", Math.max(-40, Math.min(40, offset))).apply();
    }

    /** 区域必须是合法矩形（宽高至少 5%，且在 0~100 之间）；不合法就退回默认 */
    static Rect sanitize(Rect in) {
        if (in == null) return new Rect(DEFAULT_REGION);
        int left = clamp(in.left);
        int top = clamp(in.top);
        int right = clamp(in.right);
        int bottom = clamp(in.bottom);
        if (right - left < 5 || bottom - top < 5) return new Rect(DEFAULT_REGION);
        return new Rect(left, top, right, bottom);
    }

    private static int clamp(int v) {
        return Math.max(0, Math.min(100, v));
    }
}
