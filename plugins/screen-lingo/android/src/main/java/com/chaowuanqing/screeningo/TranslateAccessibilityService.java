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
 * 只读取 + 画在别的窗口上，不修改目标应用，所以字体字号布局都不会被改。
 */
public class TranslateAccessibilityService extends AccessibilityService {

    private static volatile TranslateAccessibilityService instance;
    private static volatile boolean active = false;

    private static final int MAX_ITEMS = 80;
    private static final int MAX_DEPTH = 12;
    private static final long DEBOUNCE_MS = 220;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable pending;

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
            } else {
                OverlayBus.clear();
            }
        });
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
        OverlayBus.init(this, true);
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
        if (!active) return;
        AccessibilityNodeInfo root;
        try {
            root = getRootInActiveWindow();
        } catch (Exception e) {
            return;
        }
        if (root == null) return;

        List<OverlayBus.Item> items = new ArrayList<>();
        try {
            collect(root, items, 0);
        } catch (Exception e) {
            return;
        }
        OverlayBus.render(items);
    }

    private void collect(AccessibilityNodeInfo node, List<OverlayBus.Item> out, int depth) {
        if (node == null || depth > MAX_DEPTH || out.size() >= MAX_ITEMS) return;

        if (!node.isPassword()) {
            CharSequence text = node.getText();
            if (text != null && text.length() > 0 && node.isVisibleToUser()) {
                Rect box = new Rect();
                node.getBoundsInScreen(box);
                if (box.width() > 24 && box.height() > 14) {
                    out.add(new OverlayBus.Item(box, TranslateEngine.translate(text.toString())));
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
        OverlayBus.clear();
    }

    @Override
    public void onDestroy() {
        instance = null;
        OverlayBus.clear();
        super.onDestroy();
    }
}
