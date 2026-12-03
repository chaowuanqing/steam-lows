package com.chaowuanqing.screeningo;

import android.content.Context;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.os.Build;
import android.view.Gravity;
import android.view.WindowManager;

import java.util.Collections;
import java.util.List;

/** 悬浮层的生命周期：一个全屏、不可触摸、不抢焦点的 View，所有译文都画在它上面。 */
final class OverlayController {

    static final class Item {
        final Rect box;
        final String text;

        Item(Rect box, String text) {
            this.box = box;
            this.text = text;
        }
    }

    private final Context context;
    private final WindowManager windowManager;
    private OverlayView view;
    private boolean attached;

    OverlayController(Context context) {
        this.context = context;
        this.windowManager = (WindowManager) context.getSystemService(Context.WINDOW_SERVICE);
    }

    private void ensureView() {
        if (attached || windowManager == null) return;
        OverlayView v = new OverlayView(context);
        int flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;

        int type = WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY;
        if (Build.VERSION.SDK_INT < 22) {
            type = WindowManager.LayoutParams.TYPE_SYSTEM_OVERLAY;
        }

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                type, flags, PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;

        try {
            v.setAlpha(1f);
            v.setClickable(false);
            v.setFocusable(false);
            windowManager.addView(v, params);
            view = v;
            attached = true;
        } catch (Exception e) {
            view = null;
            attached = false;
        }
    }

    void render(List<Item> items) {
        ensureView();
        if (view == null) return;
        view.setItems(items);
    }

    void clear() {
        if (view == null) return;
        view.setItems(Collections.emptyList());
    }
}
