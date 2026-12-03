package com.chaowuanqing.screeningo;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.view.View;

import java.util.Collections;
import java.util.List;

/**
 * 把译文画在原文所在的框里：底色盖住原文，字号按框高反推（约 0.62 倍），
 * 太宽就等比缩一点，保证「看起来跟原来一样大」。
 */
final class OverlayView extends View {

    private final Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint border = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint fg = new Paint(Paint.ANTI_ALIAS_FLAG);
    private List<OverlayController.Item> items = Collections.emptyList();

    OverlayView(Context context) {
        super(context);
        setWillNotDraw(false);

        bg.setColor(0xF20A0E13);

        border.setStyle(Paint.Style.STROKE);
        border.setStrokeWidth(1f);
        border.setColor(0x55FFFFFF);

        fg.setColor(0xFFF2F5F8);
        fg.setTypeface(Typeface.DEFAULT_BOLD);
        fg.setSubpixelText(true);
    }

    void setItems(List<OverlayController.Item> list) {
        items = list == null ? Collections.<OverlayController.Item>emptyList() : list;
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        if (items.isEmpty()) return;

        float density = getResources().getDisplayMetrics().density;
        float radius = 6f * density;
        float padH = 3f * density;
        float minSize = 7f * density;

        for (OverlayController.Item item : items) {
            if (item.box.width() <= 0 || item.box.height() <= 0) continue;

            RectF rect = new RectF(item.box);
            rect.left -= padH;
            rect.right += padH;

            canvas.drawRoundRect(rect, radius, radius, bg);
            canvas.drawRoundRect(rect, radius, radius, border);

            float maxWidth = Math.max(8f, rect.width() - 4f * density);
            float textSize = Math.max(minSize, rect.height() * 0.62f);
            fg.setTextSize(textSize);
            String text = item.text;
            // 译文比原文长就按比例缩，缩到底就截断
            while (fg.measureText(text) > maxWidth && textSize > minSize) {
                textSize *= 0.92f;
                fg.setTextSize(textSize);
            }
            String drawn = text;
            if (fg.measureText(drawn) > maxWidth) {
                while (drawn.length() > 1 && fg.measureText(drawn + "…") > maxWidth) {
                    drawn = drawn.substring(0, drawn.length() - 1);
                }
                drawn = drawn + "…";
            }

            float baseline = rect.top + rect.height() / 2f - (fg.ascent() + fg.descent()) / 2f;
            canvas.drawText(drawn, rect.left + 2f * density, baseline, fg);
        }
    }
}
