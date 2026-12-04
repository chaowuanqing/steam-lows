package com.chaowuanqing.screeningo;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.drawable.GradientDrawable;
import android.text.TextUtils;
import android.util.TypedValue;
import android.widget.TextView;

/** 截屏翻译用的「字幕条」：贴在识别区域下方，不遮原文，所以不会被自己再 OCR 一遍。 */
final class SubtitleView extends TextView {

    private boolean coverMode;

    SubtitleView(Context context) {
        super(context);
        setTextColor(Color.parseColor("#F2F5F8"));
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f);
        setMaxLines(4);
        setEllipsize(TextUtils.TruncateAt.END);
        setLineSpacing(0f, 1.12f);
        setGravity(android.view.Gravity.CENTER_VERTICAL);
        int padH = dp(10);
        int padV = dp(6);
        setPadding(padH, padV, padH, padV);

        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#E60A0E13"));
        bg.setCornerRadius(dp(8));
        bg.setStroke(dp(1), Color.parseColor("#33FFFFFF"));
        setBackground(bg);
    }

    /** 覆盖模式：几乎透明的底 + 白字黑边，既能看清译文又不挡画面。 */
    void setCoverMode(boolean cover) {
        if (coverMode == cover) return;
        coverMode = cover;
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor(cover ? "#26000000" : "#E60A0E13"));
        bg.setCornerRadius(dp(cover ? 4 : 8));
        bg.setStroke(dp(1), Color.parseColor(cover ? "#1AFFFFFF" : "#33FFFFFF"));
        setBackground(bg);
        setTextSize(TypedValue.COMPLEX_UNIT_SP, cover ? 17f : 15f);
        setGravity(cover ? android.view.Gravity.CENTER : android.view.Gravity.CENTER_VERTICAL);
        // 描边：没有底色兜着，白字必须自己带黑边才读得清
        if (cover) {
            setShadowLayer(dp(3), 0f, dp(1), Color.parseColor("#E6000000"));
            setLayerType(LAYER_TYPE_SOFTWARE, null);
        } else {
            setShadowLayer(0f, 0f, 0f, Color.TRANSPARENT);
        }
    }

    private int dp(float value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
    }
}
