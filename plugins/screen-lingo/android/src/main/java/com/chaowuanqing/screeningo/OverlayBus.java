package com.chaowuanqing.screeningo;

import android.content.Context;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.os.Build;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;

import java.util.Collections;
import java.util.List;

/**
 * 悬浮层管理。两种呈现：
 *   - render(items)：把译文盖在原文框上（无障碍路线用，不需要截屏，所以没有回读问题）
 *   - showSubtitle(text, anchor)：把译文贴在识别区域下方（截屏路线用，不遮原文，避免 OCR 读到自己）
 */
final class OverlayBus {

    static final class Item {
        final Rect box;
        final String text;

        Item(Rect box, String text) {
            this.box = box;
            this.text = text;
        }
    }

    private static Context appContext;
    private static WindowManager windowManager;
    private static final android.os.Handler MAIN = new android.os.Handler(android.os.Looper.getMainLooper());
    private static OverlayView canvasView;
    private static SubtitleView subtitleView;
    private static boolean attached;
    private static int windowType = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;

    private OverlayBus() {}

    static synchronized boolean init(Context context, boolean fromAccessibility) {
        if (attached) return true;
        appContext = context.getApplicationContext();
        windowManager = (WindowManager) appContext.getSystemService(Context.WINDOW_SERVICE);
        if (windowManager == null) return false;

        if (fromAccessibility) {
            windowType = Build.VERSION.SDK_INT >= 22
                    ? WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
                    : WindowManager.LayoutParams.TYPE_SYSTEM_OVERLAY;
        } else {
            if (Build.VERSION.SDK_INT >= 23 && !Settings.canDrawOverlays(appContext)) return false;
            windowType = Build.VERSION.SDK_INT >= 26
                    ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                    : WindowManager.LayoutParams.TYPE_SYSTEM_OVERLAY;
        }

        int flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                windowType, flags, PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;

        try {
            OverlayView v = new OverlayView(appContext);
            v.setClickable(false);
            v.setFocusable(false);
            windowManager.addView(v, params);
            canvasView = v;
            attached = true;
            return true;
        } catch (Exception e) {
            canvasView = null;
            attached = false;
            return false;
        }
    }

    private static int baseFlags() {
        return WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
    }

    static synchronized void render(List<Item> items) {
        if (!attached || canvasView == null) return;
        canvasView.setVisibility(View.VISIBLE);
        canvasView.setItems(items);
    }

    /**
     * 把译文贴在识别区域「上方」，落在 OCR 裁剪范围之外。
     * 这样不用为了避开自己而隐藏悬浮层 → 不会闪。
     * 高度先量出来再定位：多行译文不能压到识别区域上（那会被下一帧 OCR 读到）。
     */
    static synchronized void showAbove(String text, Rect region) {
        if (!attached || windowManager == null) return;
        if (text == null || text.trim().isEmpty()) {
            hideSubtitle();
            return;
        }
        if (subtitleView == null) {
            subtitleView = new SubtitleView(appContext);
        }
        subtitleView.setCoverMode(true);
        subtitleView.setText(text);

        float dp = appContext.getResources().getDisplayMetrics().density;
        int width = Math.max(region.width(), 240);
        int gap = Math.round(6 * dp);

        // 按实际排版量高度（最多 4 行），这样多行译文也能整齐地贴在区域上方
        int measured;
        try {
            subtitleView.measure(
                    View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
            measured = Math.max(subtitleView.getMeasuredHeight(), Math.round(24 * dp));
        } catch (Exception e) {
            int lines = 1;
            for (int i = 0; i < text.length(); i++) if (text.charAt(i) == '\n') lines++;
            measured = Math.round((24 * Math.min(lines, 4) + 12) * dp);
        }

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                width,
                WindowManager.LayoutParams.WRAP_CONTENT,
                windowType,
                baseFlags(),
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        params.x = Math.max(0, region.left);
        // 整个字幕条都放在识别区域上方；上面确实放不下时允许压住区域一点点
        params.y = Math.max(0, region.top - gap - measured);

        try {
            if (subtitleView.getParent() == null) {
                windowManager.addView(subtitleView, params);
            } else {
                windowManager.updateViewLayout(subtitleView, params);
            }
        } catch (Exception ignored) {
            // ignore
        }
    }

    /**
     * 把译文画在用户选的位置（识别区上方 / 下方 / 屏幕顶部 / 屏幕底部）。
     *
     * 规矩还是那条：**绝不为了截屏而隐藏悬浮层**（会一闪一闪），所以译文必须尽量落在
     * OCR 识别区之外；用户手滑把它拖进识别区时，这里自动挪到最近的区域外位置。
     */
    static synchronized void showTranslated(String text, Rect region, int mode, int offsetPct, int screenHpx) {
        if (!attached || windowManager == null) return;
        if (text == null || text.trim().isEmpty()) {
            hideSubtitle();
            return;
        }
        if (subtitleView == null) {
            subtitleView = new SubtitleView(appContext);
        }
        subtitleView.setCoverMode(true);
        subtitleView.setText(text);

        float dp = appContext.getResources().getDisplayMetrics().density;
        int width = Math.max(region.width(), 240);
        int gap = Math.round(6 * dp);
        int screenH = screenHpx > 0 ? screenHpx : screenHeight();

        int measured = measureSubtitle(width, dp);
        Rect box = subtitleRect(region, mode, offsetPct, screenH, width, measured, gap);

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                width,
                WindowManager.LayoutParams.WRAP_CONTENT,
                windowType,
                baseFlags(),
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        params.x = Math.max(0, region.left);
        params.y = Math.max(0, box.top);

        try {
            if (subtitleView.getParent() == null) {
                windowManager.addView(subtitleView, params);
            } else {
                windowManager.updateViewLayout(subtitleView, params);
            }
        } catch (Exception ignored) {
            // ignore
        }
    }

    /** 字幕条实际会占的矩形（给预览和防重叠共用） */
    static Rect subtitleRect(Rect region, int mode, int offsetPct, int screenH, int width, int measured, int gap) {
        int x = Math.max(0, region.left);
        int y;
        switch (mode) {
            case LayoutStore.SUB_BELOW:
                y = region.bottom + gap;
                break;
            case LayoutStore.SUB_TOP:
                y = gap;
                break;
            case LayoutStore.SUB_BOTTOM:
                y = screenH - gap - measured;
                break;
            default:
                y = region.top - gap - measured;
                break;
        }
        y += Math.round(screenH * offsetPct / 100f);
        y = Math.max(0, Math.min(screenH - measured, y));

        Rect box = new Rect(x, y, x + width, y + measured);

        // 和识别区重叠 → 我们的译文会被下一帧 OCR 读进去（"自己翻译自己"），
        // 优先挪到区域上方，放不下就放下方；两边都挤不下就保持用户选的位置。
        if (Rect.intersects(box, region)) {
            int above = Math.max(0, region.top - gap - measured);
            Rect tryRect = new Rect(x, above, x + width, above + measured);
            if (!Rect.intersects(tryRect, region)) return tryRect;
            int below = Math.min(screenH - measured, region.bottom + gap);
            tryRect = new Rect(x, below, x + width, below + measured);
            if (!Rect.intersects(tryRect, region)) return tryRect;
        }
        return box;
    }

    static int measureSubtitle(int width, float dp) {
        try {
            if (subtitleView == null) subtitleView = new SubtitleView(appContext);
            subtitleView.measure(
                    View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
            return Math.max(subtitleView.getMeasuredHeight(), Math.round(24 * dp));
        } catch (Exception e) {
            return Math.round(36 * dp);
        }
    }

    private static int screenHeight() {
        try {
            return appContext.getResources().getDisplayMetrics().heightPixels;
        } catch (Exception e) {
            return 1920;
        }
    }

    interface PreviewCallback {
        void onDone(boolean ok, Rect subtitleRect);
    }

    /**
     * 在画面上画两圈虚线框（识别区 / 译文区），几秒后自己消失，用来确认位置。
     * 量字高要在主线程做（View.measure 跨线程会直接崩），所以整段都丢回 MAIN。
     */
    static synchronized boolean previewLayout(final Rect regionPx, final int mode, final int offsetPct,
                                             final int screenH, final long durationMs, final PreviewCallback cb) {
        if (appContext == null) return false;
        MAIN.post(() -> {
            // init 里会 addView，必须在主线程
            if (!init(appContext, false) || canvasView == null) {
                cb.onDone(false, null);
                return;
            }
            float dp = appContext.getResources().getDisplayMetrics().density;
            int gap = Math.round(6 * dp);
            int width = Math.max(regionPx.width(), 240);
            int measured = measureSubtitle(width, dp);
            Rect sub = subtitleRect(regionPx, mode, offsetPct, screenH, width, measured, gap);
            canvasView.setPreview(regionPx, sub);
            MAIN.postDelayed(() -> {
                if (canvasView != null) canvasView.setPreview(null, null);
            }, durationMs);
            cb.onDone(true, sub);
        });
        return true;
    }

    static synchronized boolean hasOverlayPermission(Context context) {
        return Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(context);
    }

    /** 把译文盖在原文所在的整块区域上（无障碍路线用）。 */
    static synchronized void showCover(String text, Rect region) {
        if (!attached || windowManager == null) return;
        if (text == null || text.trim().isEmpty()) {
            hideSubtitle();
            return;
        }
        if (subtitleView == null) {
            subtitleView = new SubtitleView(appContext);
        }
        subtitleView.setCoverMode(true);
        subtitleView.setText(text);

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                Math.max(1, region.width()),
                Math.max(1, region.height()),
                windowType,
                baseFlags(),
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        params.x = Math.max(0, region.left);
        params.y = Math.max(0, region.top);

        try {
            if (subtitleView.getParent() == null) {
                windowManager.addView(subtitleView, params);
            } else {
                windowManager.updateViewLayout(subtitleView, params);
            }
        } catch (Exception ignored) {
            // 权限被撤销/服务销毁时会抛，忽略
        }
    }

    /** 截屏前把自己译文藏起来（可能从截屏线程调用，必须切回主线程再动 View）。 */
    static void setSuppressed(boolean value) {
        MAIN.post(() -> {
            synchronized (OverlayBus.class) {
                if (canvasView != null) {
                    canvasView.setVisibility(value ? View.INVISIBLE : View.VISIBLE);
                }
                if (subtitleView != null) {
                    subtitleView.setVisibility(value ? View.INVISIBLE : View.VISIBLE);
                }
            }
        });
    }

    static synchronized void showSubtitle(String text, Rect anchor) {
        if (!attached || windowManager == null) return;
        if (text == null || text.trim().isEmpty()) {
            hideSubtitle();
            return;
        }
        if (subtitleView == null) {
            subtitleView = new SubtitleView(appContext);
        }

        int gap = Math.round(6 * appContext.getResources().getDisplayMetrics().density);
        float dp = appContext.getResources().getDisplayMetrics().density;
        int width = Math.max(anchor.width(), 200);

        int lines = 1;
        for (int i = 0; i < text.length(); i++) if (text.charAt(i) == '\n') lines++;
        // 估算一下条高度（14sp 字 + 内边距），用来判断上面放不放得下
        int estimated = Math.round((22 * Math.min(lines, 4) + 12) * dp);

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                width,
                WindowManager.LayoutParams.WRAP_CONTENT,
                windowType,
                baseFlags(),
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;

        int screenH = appContext.getResources().getDisplayMetrics().heightPixels;
        int below = anchor.bottom + gap;
        if (below + estimated <= screenH) {
            params.y = below;
        } else {
            // 区域贴着屏幕底，就放到它上面，避免盖住原文
            params.y = Math.max(0, anchor.top - gap - estimated);
        }
        params.x = Math.max(0, anchor.left);

        subtitleView.setText(text);
        try {
            if (subtitleView.getParent() == null) {
                windowManager.addView(subtitleView, params);
            } else {
                windowManager.updateViewLayout(subtitleView, params);
            }
        } catch (Exception ignored) {
            // 权限被撤销时会抛，忽略即可
        }
    }

    static synchronized void hideSubtitle() {
        if (windowManager == null || subtitleView == null) return;
        if (subtitleView.getParent() == null) return;
        try {
            windowManager.removeView(subtitleView);
        } catch (Exception ignored) {
            // ignore
        }
    }

    static synchronized void clear() {
        if (canvasView != null) {
            canvasView.setItems(Collections.<Item>emptyList());
        }
        hideSubtitle();
    }

    static synchronized void release() {
        hideSubtitle();
        if (windowManager != null && canvasView != null && attached) {
            try {
                windowManager.removeView(canvasView);
            } catch (Exception ignored) {
                // ignore
            }
        }
        canvasView = null;
        subtitleView = null;
        attached = false;
    }
}
