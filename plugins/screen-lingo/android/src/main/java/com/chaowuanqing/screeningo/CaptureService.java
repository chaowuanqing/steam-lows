package com.chaowuanqing.screeningo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.SystemClock;
import android.util.DisplayMetrics;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import java.util.List;

/**
 * 截屏翻译服务：
 *   截屏 → 裁出对话框区域 → 日文 OCR → 译文贴在区域下方（不遮原文，所以不会被自己再读一遍）
 *
 * 区域用归一化比例存（0~1），换分辨率不用重新框。
 */
public class CaptureService extends Service {

    static final String EXTRA_RESULT_CODE = "resultCode";
    static final String EXTRA_RESULT_DATA = "resultData";

    private static final String CHANNEL_ID = "screeningo_capture";
    private static final int NOTIFY_ID = 4701;
    private static final long MIN_INTERVAL_MS = 900;
    private static final long MIN_START_GAP_MS = 350;

    private static volatile boolean running = false;

    // 自诊断：让页面能看到「抓到几帧 / OCR 跑了几次 / 认出几行」，否则黑屏一样无从下手
    static volatile int frames;
    static volatile int ocrRuns;
    static volatile int lastLines;
    static volatile String lastError;

    static String debugInfo() {
        return frames + "帧/" + ocrRuns + "次OCR/" + lastLines + "行" + (lastError == null ? "" : " · " + lastError);
    }

    static boolean isRunning() {
        return running;
    }

    /** 默认区域：屏幕下方 60%~98%（galgame 对话框常在这），归一化百分比。 */
    private static Rect normalizedRegion = new Rect(4, 60, 96, 98);

    /** 设置识别区域，参数是百分比（0~100）。 */
    static void setRegion(int left, int top, int right, int bottom) {
        Rect r = new Rect(
                Math.max(0, Math.min(100, left)),
                Math.max(0, Math.min(100, top)),
                Math.max(0, Math.min(100, right)),
                Math.max(0, Math.min(100, bottom)));
        if (r.right - r.left < 5 || r.bottom - r.top < 5) return;
        normalizedRegion = r;
    }

    static Rect getRegion() {
        return new Rect(normalizedRegion);
    }

    private MediaProjection projection;
    private VirtualDisplay virtualDisplay;
    private ImageReader reader;
    private HandlerThread thread;
    private Handler handler;
    private OcrEngine ocr;

    private long lastOcrAt = 0;
    private long lastStartAt = 0;
    private int lastSignature = 0;
    private boolean busy = false;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_NOT_STICKY;

        int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0);
        Intent data = intent.getParcelableExtra(EXTRA_RESULT_DATA);
        if (data == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        // Android 14 起必须先把自己提成前台服务，才能拿 MediaProjection
        startAsForeground();
        frames = 0;
        ocrRuns = 0;
        lastLines = 0;
        lastError = null;

        MediaProjectionManager manager = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (manager == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            projection = manager.getMediaProjection(resultCode, data);
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (projection == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        projection.registerCallback(new MediaProjection.Callback() {
            @Override
            public void onStop() {
                stopSelf();
            }
        }, new Handler(getMainLooper()));

        if (!OverlayBus.init(this, false)) {
            stopSelf();
            return START_NOT_STICKY;
        }

        startCapture();
        running = true;
        return START_STICKY;
    }

    private void startAsForeground() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID, "屏幕翻译", NotificationManager.IMPORTANCE_LOW);
                nm.createNotificationChannel(channel);
            }
        }
        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("穗织工坊 · 屏幕翻译")
                .setContentText("正在识别屏幕上的对话文字")
                .setSmallIcon(android.R.drawable.ic_menu_view)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();

        if (Build.VERSION.SDK_INT >= 29) {
            ServiceCompat.startForeground(this, NOTIFY_ID, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
            startForeground(NOTIFY_ID, notification);
        }
    }

    private void startCapture() {
        thread = new HandlerThread("screeningo-capture");
        thread.start();
        handler = new Handler(thread.getLooper());
        ocr = new OcrEngine();

        DisplayMetrics metrics = getResources().getDisplayMetrics();
        int width = metrics.widthPixels;
        int height = metrics.heightPixels;
        int dpi = metrics.densityDpi;

        try {
            reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3);
            virtualDisplay = projection.createVirtualDisplay(
                    "screeningo",
                    width, height, dpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR
                            | DisplayManager.VIRTUAL_DISPLAY_FLAG_PUBLIC,
                    reader.getSurface(), null, handler);
            reader.setOnImageAvailableListener(this::onFrame, handler);
        } catch (Exception e) {
            lastError = "建屏失败:" + e.getMessage();
            stopSelf();
        }
    }

    private void onFrame(ImageReader imageReader) {
        Image image = null;
        try {
            image = imageReader.acquireLatestImage();
        } catch (Exception e) {
            return;
        }
        if (image == null) return;

        try {
            long now = SystemClock.elapsedRealtime();
            if (busy || now - lastOcrAt < MIN_INTERVAL_MS || now - lastStartAt < MIN_START_GAP_MS) {
                return;
            }

            Bitmap full = imageToBitmap(image);
            if (full == null) return;
            frames++;

            Rect region = regionPixels(full.getWidth(), full.getHeight());
            Bitmap crop = Bitmap.createBitmap(full, region.left, region.top,
                    Math.max(1, region.width()), Math.max(1, region.height()));
            full.recycle();

            int signature = quickSignature(crop);
            if (signature == lastSignature) return;
            lastSignature = signature;
            lastOcrAt = now;
            busy = true;

            ocr.recognize(crop, lines -> {
                try {
                    ocrRuns++;
                    lastLines = lines.size();
                    if (lines.isEmpty()) {
                        OverlayBus.showSubtitle("（没认出文字：区域可能没框住对话框）", region);
                        return;
                    }
                    StringBuilder sb = new StringBuilder();
                    int lineCount = 0;
                    for (OcrEngine.Line line : lines) {
                        if (lineCount > 0) sb.append('\n');
                        sb.append(TranslateEngine.translate(line.text));
                        lineCount++;
                        if (lineCount >= 4) break;
                    }
                    OverlayBus.showSubtitle(sb.toString(), region);
                } finally {
                    busy = false;
                }
            });
        } catch (Exception e) {
            busy = false;
        } finally {
            image.close();
        }
    }

    private Rect regionPixels(int width, int height) {
        Rect n = normalizedRegion;
        int left = Math.round(width * n.left / 100f);
        int top = Math.round(height * n.top / 100f);
        int right = Math.round(width * n.right / 100f);
        int bottom = Math.round(height * n.bottom / 100f);
        left = Math.max(0, Math.min(width - 2, left));
        top = Math.max(0, Math.min(height - 2, top));
        right = Math.max(left + 2, Math.min(width, right));
        bottom = Math.max(top + 2, Math.min(height, bottom));
        return new Rect(left, top, right, bottom);
    }

    private int quickSignature(Bitmap bitmap) {
        int stepX = Math.max(1, bitmap.getWidth() / 16);
        int stepY = Math.max(1, bitmap.getHeight() / 8);
        int hash = 17;
        for (int y = 0; y < bitmap.getHeight(); y += stepY) {
            for (int x = 0; x < bitmap.getWidth(); x += stepX) {
                hash = hash * 31 + bitmap.getPixel(x, y);
            }
        }
        return hash;
    }

    private Bitmap imageToBitmap(Image image) {
        Image.Plane[] planes = image.getPlanes();
        if (planes.length == 0) return null;
        Image.Plane plane = planes[0];
        int pixelStride = plane.getPixelStride();
        int rowStride = plane.getRowStride();
        int rowPadding = rowStride - pixelStride * image.getWidth();

        Bitmap bitmap = Bitmap.createBitmap(
                image.getWidth() + rowPadding / pixelStride,
                image.getHeight(), Bitmap.Config.ARGB_8888);
        bitmap.copyPixelsFromBuffer(plane.getBuffer());

        if (rowPadding == 0) return bitmap;
        Bitmap cropped = Bitmap.createBitmap(bitmap, 0, 0, image.getWidth(), image.getHeight());
        bitmap.recycle();
        return cropped;
    }

    @Override
    public void onDestroy() {
        running = false;
        busy = false;
        OverlayBus.clear();
        try {
            if (virtualDisplay != null) virtualDisplay.release();
        } catch (Exception ignored) {
            // ignore
        }
        try {
            if (reader != null) reader.close();
        } catch (Exception ignored) {
            // ignore
        }
        try {
            if (projection != null) projection.stop();
        } catch (Exception ignored) {
            // ignore
        }
        if (ocr != null) ocr.close();
        if (thread != null) thread.quitSafely();
        super.onDestroy();
    }
}
