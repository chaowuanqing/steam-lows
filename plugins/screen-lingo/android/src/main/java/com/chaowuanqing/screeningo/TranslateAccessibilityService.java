package com.chaowuanqing.screeningo;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.ArrayList;
import java.util.List;

/**
 * 无障碍服务：读前台应用的控件文字，交给悬浮层在原位显示译文。
 * 只做读取 + 画在别的窗口上，不修改目标应用本身，所以字体字号布局都不会被改。
 */
public class TranslateAccessibilityService extends AccessibilityService {

    private static volatile TranslateAccessibilityService instance;
    private static volatile boolean active = false;

    private static final int MAX_ITEMS = 80;
    private static final int MAX_DEPTH = 12;
    private static final long DEBOUNCE_MS = 220;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable pending;
    private OverlayController overlay;

    static boolean isActive() {
        return active;
    }

    static void setActive(boolean value) {
        active = value;
        final TranslateAccessibilityService service = instance;
        if (service == null) return;
        service.handler.post(() -> {
            if (value) {
                service.scheduleScan(0);
            } else if (service.overlay != null) {
                service.overlay.clear();
            }
        });
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
        overlay = new OverlayController(this);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (!active || event == null) return;
        int type = event.getEventType();
        if (type != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                && type != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            return;
        }
        scheduleScan(DEBOUNCE_MS);
    }

    private void scheduleScan(long delayMs) {
        if (pending != null) handler.removeCallbacks(pending);
        pending = this::scan;
        handler.postDelayed(pending, delayMs);
    }

    private void scan() {
        if (!active || overlay == null) return;
        AccessibilityNodeInfo root;
        try {
            root = getRootInActiveWindow();
        } catch (Exception e) {
            return;
        }
        if (root == null) return;

        List<OverlayController.Item> items = new ArrayList<>();
        try {
            collect(root, items, 0);
        } catch (Exception e) {
            return;
        }
        overlay.render(items);
    }

    private void collect(AccessibilityNodeInfo node, List<OverlayController.Item> out, int depth) {
        if (node == null || depth > MAX_DEPTH || out.size() >= MAX_ITEMS) return;

        if (!node.isPassword()) {
            CharSequence text = node.getText();
            if (text != null && text.length() > 0 && node.isVisibleToUser()) {
                Rect box = new Rect();
                node.getBoundsInScreen(box);
                // 太小的多半是角标/图标上的字，跳过
                if (box.width() > 24 && box.height() > 14) {
                    out.add(new OverlayController.Item(box, TranslateEngine.translate(text.toString())));
                }
            }
        }

        int childCount;
        try {
            childCount = node.getChildCount();
        } catch (Exception e) {
            return;
        }
        for (int i = 0; i < childCount && out.size() < MAX_ITEMS; i++) {
            AccessibilityNodeInfo child = null;
            try {
                child = node.getChild(i);
            } catch (Exception ignored) {
                // 某些系统控件会抛异常，跳过
            }
            if (child != null) {
                collect(child, out, depth + 1);
                child.recycle();
            }
        }
    }

    @Override
    public void onInterrupt() {
        if (overlay != null) overlay.clear();
    }

    @Override
    public void onDestroy() {
        instance = null;
        if (overlay != null) overlay.clear();
        super.onDestroy();
    }
}
