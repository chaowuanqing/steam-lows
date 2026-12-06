package com.chaowuanqing.screeningo;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Paint;

/**
 * OCR 前的预处理。galgame 的字是「细白字 + 深色描边 + 半透明底」，
 * 直接丢给识别引擎经常一个字都读不出。这里做三件事：
 *   1. 放大 2 倍（小字变清楚）
 *   2. 转灰度（去掉彩底干扰）
 *   3. 整块偏暗就反相（白字变黑字，引擎对它最友好）
 */
final class ImagePreprocessor {

    private static final int MAX_WIDTH = 3000;

    private ImagePreprocessor() {}

    static Bitmap prepare(Bitmap src) {
        return prepare(src, willInvert(src));
    }

    /** 这一块整体偏暗吗？（白字黑底 → 要反相成黑字白底，引擎才认） */
    static boolean willInvert(Bitmap src) {
        if (src == null) return false;
        return meanLuma(src) < 120;
    }

    /**
     * @param invert true=反相，false=不反相。
     *               识别结果可疑时，调用方会用「相反的极性」再认一次，挑更像人话的那份。
     */
    static Bitmap prepare(Bitmap src, boolean invert) {
        if (src == null || src.getWidth() <= 0 || src.getHeight() <= 0) return src;

        int w = src.getWidth();
        int h = src.getHeight();

        // 1. 放大：galgame 的对话行在横屏下只有 20px 左右，不放大 OCR 会认错字
        float scale = 2f;
        if (w * scale > MAX_WIDTH) scale = Math.max(1f, (float) MAX_WIDTH / w);
        Bitmap scaled = scale > 1.01f
                ? Bitmap.createScaledBitmap(src, Math.round(w * scale), Math.round(h * scale), true)
                : src;

        // 2. 灰度 + 3. 需要就反相
        Bitmap out = Bitmap.createBitmap(scaled.getWidth(), scaled.getHeight(), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);

        ColorMatrix gray = new ColorMatrix(new float[]{
                0.299f, 0.587f, 0.114f, 0, 0,
                0.299f, 0.587f, 0.114f, 0, 0,
                0.299f, 0.587f, 0.114f, 0, 0,
                0, 0, 0, 1, 0
        });

        Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
        if (invert) {
            ColorMatrix invertMatrix = new ColorMatrix(new float[]{
                    -1, 0, 0, 0, 255,
                    0, -1, 0, 0, 255,
                    0, 0, -1, 0, 255,
                    0, 0, 0, 1, 0
            });
            gray.postConcat(invertMatrix);
        }
        paint.setColorFilter(new ColorMatrixColorFilter(gray));
        canvas.drawBitmap(scaled, 0, 0, paint);

        if (scaled != src) scaled.recycle();
        return out;
    }

    /** 粗略算平均亮度（每 6 个像素采一个，够用且快） */
    private static int meanLuma(Bitmap bitmap) {
        int w = bitmap.getWidth();
        int h = bitmap.getHeight();
        int stepX = Math.max(1, w / 40);
        int stepY = Math.max(1, h / 20);
        long sum = 0;
        int count = 0;
        for (int y = 0; y < h; y += stepY) {
            for (int x = 0; x < w; x += stepX) {
                int c = bitmap.getPixel(x, y);
                int r = (c >> 16) & 0xFF;
                int g = (c >> 8) & 0xFF;
                int b = c & 0xFF;
                sum += (r * 299 + g * 587 + b * 114) / 1000;
                count++;
            }
        }
        return count == 0 ? 0 : (int) (sum / count);
    }
}
