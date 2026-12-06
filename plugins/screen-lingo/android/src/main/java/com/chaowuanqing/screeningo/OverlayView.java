package com.chaowuanqing.screeningo;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.DashPathEffect;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.view.View;

import java.util.Collections;
import java.util.List;

/**
 * 把译文画在原文所在的框里：底色盖住原文，字号按框高反推（约 0.62 倍），
 * 太宽就等比缩一点，保证「看起来跟原来一样大」。
 *
 * 另外负责画「识别区域 / 译文位置」的预览虚线框（调位置时看效果用）。
 */
final class OverlayView extends View {

    private final Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint border = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint fg = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint frame = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint frameText = new Paint(Paint.ANTI_ALIAS_FLAG);
    private List<OverlayBus.Item> items = Collections.emptyList();
    private Rect previewRegion;
    private Rect previewSubtitle;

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

        frame.setStyle(Paint.Style.STROKE);
        frame.setStrokeWidth(3f * getResources().getDisplayMetrics().density);
        frame.setColor(0xFF4DA3FF);
        frame.setPathEffect(new DashPathEffect(new float[]{14f, 10f}, 0f));

        frameText.setColor(0xFFFFE08A);
        frameText.setTextSize(14f * getResources().getDisplayMetrics().density);
        frameText.setTypeface(Typeface.DEFAULT_BOLD);
        frameText.setSubpixelText(true);
    }

    void setItems(List<OverlayBus.Item> list) {
        items = list == null ? Collections.<OverlayBus.Item>emptyList() : list;
        invalidate();
    }

    void setPreview(Rect region, Rect subtitle) {
        previewRegion = region;
        previewSubtitle = subtitle;
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        drawPreview(canvas);
        if (items.isEmpty()) return;

        float density = getResources().getDisplayMetrics().density;
        float radius = 6f * density;
        float padH = 3f * density;
        float minSize = 7f * density;

        for (OverlayBus.Item item : items) {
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

    /** 虚线框 + 角标：让用户一眼看出「认的是这一块 / 译文会贴在这儿」 */
    private void drawPreview(Canvas canvas) {
        if (previewRegion == null) return;
        float density = getResources().getDisplayMetrics().density;
        canvas.drawRect(previewRegion, frame);
        canvas.drawText("识别区域", previewRegion.left + 6f * density, Math.max(14f * density, previewRegion.top - 6f * density), frameText);

        if (previewSubtitle != null) {
            Paint second = new Paint(frame);
            second.setColor(0xFF7BE495);
            canvas.drawRect(previewSubtitle, second);
            frameText.setColor(0xFF9CF7B4);
            canvas.drawText("译文位置", previewSubtitle.left + 6f * density,
                    Math.max(14f * density, previewSubtitle.top - 6f * density), frameText);
            frameText.setColor(0xFFFFE08A);
        }
    }
}
