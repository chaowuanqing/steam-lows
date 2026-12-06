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

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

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
    private static final long MIN_INTERVAL_MS = 1400;
    private static final long MIN_START_GAP_MS = 350;

    private static volatile boolean running = false;

    // 自诊断：让页面能看到「抓到几帧 / OCR 跑了几次 / 认出几行」，否则黑屏一样无从下手
    static volatile int frames;
    static volatile int ocrRuns;
    static volatile int lastLines;
    static volatile int lastRaw;
    static volatile boolean lastTranslated;
    static volatile String lastError;

    static String debugInfo() {
        return captureSize2() + " · " + frames + "帧/" + ocrRuns + "次OCR/" + lastRaw + "字/" + lastLines + "行"
                + (lastTranslated ? " · 已翻译" : " · 未接翻译")
                + (lastError == null ? "" : " · " + lastError);
    }

    private static volatile String captureSize = "";

    static String captureSize2() {
        return captureSize.isEmpty() ? "未建屏" : captureSize;
    }

    static boolean isRunning() {
        return running;
    }

    /** 默认区域：屏幕下方 60%~98%（galgame 对话框常在这），归一化百分比。用户可以在页面里改。 */
    private static Rect normalizedRegion = new Rect(4, 60, 96, 98);

    /** 从设置里读回上次存的区域（Service 启动时调一次） */
    static void loadLayout(Context context) {
        try {
            normalizedRegion = LayoutStore.region(context);
        } catch (Throwable ignored) {
            // 读不出来就用默认值
        }
    }

    /** 设置识别区域，参数是百分比（0~100）；会同时存进设置。 */
    static void setRegion(Context context, int left, int top, int right, int bottom) {
        Rect r = LayoutStore.sanitize(new Rect(left, top, right, bottom));
        normalizedRegion = r;
        if (context != null) LayoutStore.saveRegion(context, r);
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
    private DisplayManager displayManager;
    private DisplayManager.DisplayListener displayListener;
    private int captureWidth;
    private int captureHeight;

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

        // 先把上次存的识别区域读回来，再开截屏
        loadLayout(this);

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
        ocr = OcrEngine.get();
        RunLog.add(this, "服务启动");

        createVirtualDisplay();
        watchDisplayChanges();
    }

    /** 当前旋转下屏幕的真实像素尺寸（竖屏/横屏不一样，必须用 WindowMetrics 取） */
    private int[] currentDisplaySize() {
        return displaySize(this);
    }

    static int[] displaySize(Context context) {
        try {
            android.view.WindowManager wm = (android.view.WindowManager) context.getSystemService(WINDOW_SERVICE);
            if (wm == null) return null;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Rect bounds = wm.getCurrentWindowMetrics().getBounds();
                return new int[]{bounds.width(), bounds.height()};
            }
            android.graphics.Point p = new android.graphics.Point();
            wm.getDefaultDisplay().getRealSize(p);
            return new int[]{p.x, p.y};
        } catch (Exception e) {
            return null;
        }
    }

    /** 归一化百分比（0~100）→ 真实像素矩形 */
    static Rect toPixels(Rect normalized, int width, int height) {
        int left = Math.round(width * normalized.left / 100f);
        int top = Math.round(height * normalized.top / 100f);
        int right = Math.round(width * normalized.right / 100f);
        int bottom = Math.round(height * normalized.bottom / 100f);
        left = Math.max(0, Math.min(width - 2, left));
        top = Math.max(0, Math.min(height - 2, top));
        right = Math.max(left + 2, Math.min(width, right));
        bottom = Math.max(top + 2, Math.min(height, bottom));
        return new Rect(left, top, right, bottom);
    }

    private void createVirtualDisplay() {
        int[] size = currentDisplaySize();
        if (size == null) {
            DisplayMetrics metrics = getResources().getDisplayMetrics();
            size = new int[]{metrics.widthPixels, metrics.heightPixels};
        }
        captureWidth = size[0];
        captureHeight = size[1];
        captureSize = captureWidth + "x" + captureHeight;
        RunLog.add(this, "建屏 " + captureSize);
        lastError = null;

        try {
            reader = ImageReader.newInstance(captureWidth, captureHeight, PixelFormat.RGBA_8888, 3);
            virtualDisplay = projection.createVirtualDisplay(
                    "screeningo",
                    captureWidth, captureHeight, getResources().getDisplayMetrics().densityDpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR
                            | DisplayManager.VIRTUAL_DISPLAY_FLAG_PUBLIC,
                    reader.getSurface(), null, handler);
            reader.setOnImageAvailableListener(this::onFrame, handler);
        } catch (Exception e) {
            lastError = "建屏失败:" + e.getMessage();
            stopSelf();
        }
    }

    private void releaseCapture() {
        try {
            if (reader != null) reader.setOnImageAvailableListener(null, null);
        } catch (Exception ignored) {
            // ignore
        }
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
        reader = null;
        virtualDisplay = null;
    }

    /**
     * 竖屏点「开始」、切到横屏 galgame 时，屏幕旋转会换尺寸；
     * 不跟着重建虚拟屏，截到的画面就会是错位的/拉伸的，OCR 自然什么都读不出。
     */
    private void watchDisplayChanges() {
        try {
            displayManager = (DisplayManager) getSystemService(DISPLAY_SERVICE);
            if (displayManager == null || displayListener != null) return;
            displayListener = new DisplayManager.DisplayListener() {
                @Override
                public void onDisplayAdded(int displayId) {}

                @Override
                public void onDisplayRemoved(int displayId) {}

                @Override
                public void onDisplayChanged(int displayId) {
                    if (handler == null) return;
                    handler.post(() -> {
                        int[] size = currentDisplaySize();
                        if (size == null) return;
                        if (size[0] == captureWidth && size[1] == captureHeight) return;
                        lastError = null;
                        releaseCapture();
                        createVirtualDisplay();
                    });
                }
            };
            displayManager.registerDisplayListener(displayListener, handler);
        } catch (Exception ignored) {
            // 拿不到就算了，至少还有原始尺寸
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
            if (busy || now - lastOcrAt < MIN_INTERVAL_MS) return;

            /*
             * 译文是盖在原文上的，如果直接截，下一帧会把「我们自己画的字」也 OCR 进去，
             * 越滚越乱。所以：先把悬浮层藏起来 → 等下一帧（不含译文）→ 用这一帧 → 立刻显示回来。
             * 藏的时间只有一两帧（约 30–60ms），基本看不出来。
             */
            Bitmap full = imageToBitmap(image);
            if (full == null) return;
            if (frames == 0) RunLog.add(this, "首帧到手");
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

            runOcr(crop, region);
        } catch (Exception e) {
            busy = false;
        } finally {
            // 关服务时 reader 已经关了，这里 close 会抛 IllegalStateException，
            // 不裹住的话异常会从帧回调线程冒出去 → 整个进程崩溃（就是「点停止闪退」）
            try {
                image.close();
            } catch (Exception ignored) {
                // reader 已关闭，忽略
            }
        }
    }

    /**
     * 先跑预处理版（放大+灰度+按需反相）；读出来像乱码时再换两种「看法」重认：
     *   ① 原图（不做灰度/放大）  ② 相反极性（该反相的不反、不该反的反）
     * 三份里挑「最像人话」的那份（假名多、助词多、孤立汉字少）。
     * 这是为了救「地磁気→地球配気」「太陽光→大時光」这种认错字。
     */
    private void runOcr(Bitmap crop, Rect region) {
        final Bitmap prepared = ImagePreprocessor.prepare(crop);
        final boolean autoInverted = ImagePreprocessor.willInvert(crop);
        ocr.recognize(prepared, (lines, rawChars) -> {
            if (rawChars > 0 && !looksGarbled(lines)) {
                finishOcr(lines, rawChars, region);
                return;
            }
            // ① 原图再认一次
            ocr.recognize(crop, (lines2, raw2) -> {
                final List<OcrEngine.Line> round1 = plausibility(lines2) > plausibility(lines) ? lines2 : lines;
                final int round1Chars = round1 == lines2 ? raw2 : rawChars;
                if (!looksGarbled(round1)) {
                    finishOcr(round1, round1Chars, region);
                    return;
                }
                // ② 相反极性再认一次
                Bitmap flipped = ImagePreprocessor.prepare(crop, !autoInverted);
                ocr.recognize(flipped, (lines3, raw3) -> {
                    List<OcrEngine.Line> pick = plausibility(lines3) > plausibility(round1) ? lines3 : round1;
                    finishOcr(pick, raw3, region);
                });
            });
        });
    }

    /** 这段结果像不像人话？乱码（孤立汉字多、假名太少）就判可疑 */
    private static boolean looksGarbled(List<OcrEngine.Line> lines) {
        if (lines == null || lines.isEmpty()) return true;
        int iso = 0, kana = 0, jp = 0;
        for (OcrEngine.Line l : lines) {
            String t = l.text == null ? "" : l.text;
            if (kanaCount(t) == 0) continue;   // 没有假名的行反正会被丢掉，别拿来判断
            iso += isolatedKanjiCount(t);
            kana += kanaCount(t);
            jp += jpCharCount(t);
        }
        if (jp == 0) return true;
        if (iso >= 3) return true;
        return kana * 4 < jp;
    }

    /** 识别结果的可信度打分：假名/助词越多越可信，孤立汉字/纯英文行越可疑 */
    private static int plausibility(List<OcrEngine.Line> lines) {
        if (lines == null) return -9999;
        int score = 0;
        for (OcrEngine.Line l : lines) {
            String t = l.text == null ? "" : l.text;
            score += kanaCount(t) * 2;
            score += particleCount(t) * 3;
            score -= isolatedKanjiCount(t) * 3;
            if (looksLikeUiNoise(t)) score -= 4;
        }
        return score;
    }

    /** 日语助词个数：真句子几乎不会没有助词 */
    private static int particleCount(String text) {
        if (text == null) return 0;
        int n = 0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == 'は' || c == 'が' || c == 'を' || c == 'に' || c == 'の'
                    || c == 'で' || c == 'と' || c == 'も' || c == 'へ' || c == 'や') n++;
        }
        return n;
    }


    private void finishOcr(List<OcrEngine.Line> lines, int rawChars, Rect region) {
        if (ocrRuns == 0) RunLog.add(this, "首次OCR " + rawChars + "字");
        ocrRuns++;
        lastRaw = rawChars;
        lastLines = lines.size();

        if (lines.isEmpty()) {
            busy = false;
            OverlayBus.hideSubtitle();
            return;
        }

        // 收集「像台词的行」。
        // 注意：以前要求「至少 2 个平假名」，于是「南無三っ！！！」「ドンッ！」「え？」这些
        // 短感叹/拟声词全被丢掉 —— 表现就是「有的台词死活不翻译」。
        // 现在改成「只要有 1 个假名就算日文」，再用「孤立的单汉字太多 = OCR 乱码」来挡噪声。
        List<OcrEngine.Line> cand = new ArrayList<>();
        for (OcrEngine.Line line : lines) {
            String t = line.text == null ? "" : line.text.trim();
            if (t.length() < 2) continue;
            if (kanaCount(t) < 1) continue;      // 没有假名 = 中文界面 / 我们自己的译文
            // 「え？」「あっ」这种两三个字的短句也要能翻，所以短行只要求 1 个日文字
            if (jpCharCount(t) < 2 && t.length() > 3) continue;
            if (looksLikeUiNoise(t)) continue;
            // 一长串「孤立的单个汉字」基本是 OCR 乱码（典型："立7光 出日一山z 的レ同い"）
            if (isolatedKanjiCount(t) >= 4 && kanaCount(t) <= 3) continue;
            // 长行里假名密度太低 = 汉字串被 OCR 拼出来的乱码；
            // 短行（"南無三っ！！！""ドンッ！"）不查这条，否则感叹/拟声词全没了。
            if (t.length() >= 10 && kanaCount(t) * 5 < t.length()) continue;
            cand.add(line);
        }
        if (cand.isEmpty()) {
            busy = false;
            OverlayBus.hideSubtitle();
            return;
        }

        /*
         * 按 ML Kit 的文本块聚段，而不是「按 y 排一遍就往下拼」。
         *
         * 卡牌 / 策略游戏一屏上会同时有：左边规则面板、中间卡牌、右边数值。
         * 旧的算法只看竖直距离，只要两行的 y 挨得近就拼在一起 ——
         * 于是「卡牌效果」和「左侧面板」被拼成一句话，翻出来就是
         * 「对敌方后方支援中的1个单位造成2点伤害。立7光 出日一山z 的レ同い」这种乱码。
         * 现在：同一 block 的行才算一段；不同 block 只在「同列 + 紧挨着 + 左边对得齐」时才合并。
         */
        Map<Integer, List<OcrEngine.Line>> byBlock = new LinkedHashMap<>();
        for (OcrEngine.Line line : cand) {
            List<OcrEngine.Line> list = byBlock.get(line.block);
            if (list == null) {
                list = new ArrayList<>();
                byBlock.put(line.block, list);
            }
            list.add(line);
        }
        List<List<OcrEngine.Line>> blocks = new ArrayList<>();
        for (List<OcrEngine.Line> g : byBlock.values()) {
            Collections.sort(g, (a, b) -> a.box.top - b.box.top);
            blocks.add(g);
        }
        Collections.sort(blocks, (a, b) -> a.get(0).box.top - b.get(0).box.top);

        List<List<OcrEngine.Line>> groups = new ArrayList<>();
        for (List<OcrEngine.Line> block : blocks) {
            List<OcrEngine.Line> hit = null;
            for (List<OcrEngine.Line> g : groups) {
                if (canJoinBlock(g, block)) {
                    hit = g;
                    break;
                }
            }
            if (hit == null) groups.add(new ArrayList<>(block));
            else hit.addAll(block);
        }

        // 挑「日文字数最多」的一组：galgame 里台词永远比人名/按钮长；
        // 卡牌游戏里则是效果文本最长。
        List<OcrEngine.Line> best = groups.get(0);
        int bestScore = -1;
        for (List<OcrEngine.Line> g : groups) {
            int n = 0;
            for (OcrEngine.Line l : g) n += jpCharCount(l.text);
            if (n > bestScore) {
                bestScore = n;
                best = g;
            }
        }
        Collections.sort(best, (a, b) -> a.box.top - b.box.top);

        StringBuilder sb = new StringBuilder();
        for (OcrEngine.Line l : best) {
            String t = l.text.trim();
            if (t.isEmpty()) continue;
            // 日文的换行是句子中间断开，直接拼（不加空格），翻出来才连贯
            sb.append(t);
            if (sb.length() > 240) break;
        }

        final String source = sb.toString()
                .replace("\u300c", "").replace("\u300d", "")
                .replace("\u300e", "").replace("\u300f", "")
                .trim();

        /*
         * 「翻对了又被改错」的根子：同一句话每 1.4 秒会重认一次，OCR 每次认出来的字略有不同，
         * 于是译文跟着来回变，偶尔变差的那一版还盖掉了好的。
         * 这里做防抖：和上一句「很像」就当成同一句，保留已经显示的译文，不再重翻。
         * 只有两种情况要重新翻：
         *   ① 真的换了台词（或打字机效果把句子补长）；
         *   ② 新认出来的这一版明显更「像人话」（假名/助词更多、乱码更少）—— 这是升级，不是改坏。
         */
        int score = textScore(source);
        boolean grown = !lastSource.isEmpty() && source.length() > lastSource.length()
                && source.startsWith(lastSource);
        boolean same = !grown && similarity(source, lastSource) >= 0.6;
        boolean better = score > lastScore + 2;
        if (same && !better) {
            busy = false;   // 同一句：屏幕上的译文保持不动
            return;
        }

        if (!source.equals(lastLogged)) {
            lastLogged = source;
            RunLog.add(this, "OCR(" + best.size() + "行):" + brief(source));
        }
        Translator.translate(this, source, (text, translated) -> {
            busy = false;
            lastTranslated = translated;
            RunLog.add(this, "译[" + Translator.lastEngine + "]:" + brief(text));
            // 画在用户选的位置（默认识别区上方），透明底 + 白字黑边（多行也能显示）
            if (translated) {
                lastSource = source;
                lastScore = score;
                OverlayBus.showTranslated(
                        text,
                        region,
                        LayoutStore.subtitleMode(this),
                        LayoutStore.subtitleOffset(this),
                        captureHeight);
            } else {
                OverlayBus.hideSubtitle();
            }
        });
    }

    /** 上一句已经翻译过的原文（用于「同一句不要重翻」的防抖） */
    private static String lastSource = "";
    /** 上一句的「像人话」得分，后面认出来更清楚的版本就允许升级一次 */
    private static int lastScore = Integer.MIN_VALUE;

    /** 一段日文的「像人话」程度：假名/助词多加分，孤立汉字/纯英文扣分 */
    private static int textScore(String text) {
        if (text == null) return Integer.MIN_VALUE;
        return kanaCount(text) * 2 + particleCount(text) * 3 - isolatedKanjiCount(text) * 3;
    }

    /** 两句日文的相似度（字符二元组 Dice 系数），0~1 */
    private static double similarity(String a, String b) {
        if (a == null || b == null || a.isEmpty() || b.isEmpty()) return 0;
        if (a.equals(b)) return 1;
        if (a.length() < 2 || b.length() < 2) return 0;
        java.util.Set<String> sa = new java.util.HashSet<>();
        java.util.Set<String> sb = new java.util.HashSet<>();
        for (int i = 0; i + 1 < a.length(); i++) sa.add(a.substring(i, i + 2));
        for (int i = 0; i + 1 < b.length(); i++) sb.add(b.substring(i, i + 2));
        if (sa.isEmpty() || sb.isEmpty()) return 0;
        int inter = 0;
        for (String s : sa) if (sb.contains(s)) inter++;
        return 2.0 * inter / (sa.size() + sb.size());
    }

    private static String lastLogged = "";

    private static boolean isHiragana(char c) {
        return c >= 0x3041 && c <= 0x309F;
    }

    private static boolean isKatakana(char c) {
        // 0x30FB 是「・」，算标点不算假名
        return c >= 0x30A1 && c <= 0x30FF && c != 0x30FB;
    }

    private static boolean isKanji(char c) {
        return (c >= 0x4E00 && c <= 0x9FFF);
    }

    /** 假名（平假名 + 片假名）个数。有假名是「这是日文」最硬的证据 —— 中文界面和我们自己的译文都没有假名。 */
    private static int kanaCount(String text) {
        if (text == null) return 0;
        int n = 0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (isHiragana(c) || isKatakana(c)) n++;
        }
        return n;
    }

    /** 平假名个数（片假名不算：中文界面里偶尔会有） */
    private static int hiraganaCount(String text) {
        if (text == null) return 0;
        int n = 0;
        for (int i = 0; i < text.length(); i++) {
            if (isHiragana(text.charAt(i))) n++;
        }
        return n;
    }

    /** 假名 + 汉字个数：衡量「这段话有多少实义日文字符」 */
    private static int jpCharCount(String text) {
        if (text == null) return 0;
        int n = 0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (isHiragana(c) || isKatakana(c) || isKanji(c)) n++;
        }
        return n;
    }

    /**
     * 左右都不是假名/汉字的「孤立单汉字」个数。
     * 正常日语句子里汉字要么成词（2~3 个连写）、要么带送假名；
     * OCR 乱码则是「立7光 出日一山z 的レ同い」这种一个汉字一个汉字蹦出来的样子。
     */
    private static int isolatedKanjiCount(String text) {
        if (text == null) return 0;
        int n = text.length();
        int iso = 0;
        for (int i = 0; i < n; i++) {
            char c = text.charAt(i);
            if (!isKanji(c)) continue;
            char prev = i > 0 ? text.charAt(i - 1) : ' ';
            char next = i + 1 < n ? text.charAt(i + 1) : ' ';
            boolean prevCjk = isHiragana(prev) || isKatakana(prev) || isKanji(prev);
            boolean nextCjk = isHiragana(next) || isKatakana(next) || isKanji(next);
            if (!prevCjk && !nextCjk) iso++;
        }
        return iso;
    }

    /** 一半以上是 ASCII（英文/数字/符号）→ 多半是 UI 上的数字、按钮，不是台词 */
    private static boolean looksLikeUiNoise(String text) {
        if (text == null) return true;
        int ascii = 0, total = 0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (Character.isWhitespace(c)) continue;
            total++;
            if (c < 0x80) ascii++;
        }
        return total > 0 && ascii * 2 > total;
    }

    /**
     * 两个文本块能不能当成同一段：紧挨着（行距不超过 1.2 行高）+ 同一列（横向重叠 ≥40%）
     * + 左边基本对得齐。卡牌游戏左边面板和中间卡牌就是靠这条挡住的。
     */
    private static boolean canJoinBlock(List<OcrEngine.Line> a, List<OcrEngine.Line> b) {
        if (a.isEmpty() || b.isEmpty()) return false;
        OcrEngine.Line la = a.get(a.size() - 1);
        OcrEngine.Line lb = b.get(0);
        int h = Math.max(1, Math.min(la.box.height(), lb.box.height()));
        int gap = lb.box.top - la.box.bottom;
        if (gap > Math.round(h * 1.2f) || gap < -Math.round(h * 2f)) return false;

        int overlap = Math.min(la.box.right, lb.box.right) - Math.max(la.box.left, lb.box.left);
        int minW = Math.max(1, Math.min(la.box.width(), lb.box.width()));
        if (overlap * 100 < minW * 40) return false;

        // 左边对齐（左对齐的台词）或者中心对齐（居中的台词）都算同一段
        int tol = Math.max(Math.round(h * 1.5f), 18);
        int leftDiff = Math.abs(la.box.left - lb.box.left);
        int centerDiff = Math.abs(la.box.centerX() - lb.box.centerX());
        return leftDiff <= tol || centerDiff <= tol;
    }

    private static String brief(String text) {
        if (text == null) return "";
        String t = text.replace("\n", " ").trim();
        return t.length() > 24 ? t.substring(0, 24) : t;
    }

    private Rect regionPixels(int width, int height) {
        return toPixels(normalizedRegion, width, height);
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
        RunLog.add(this, "服务销毁");
        running = false;
        busy = false;
        OverlayBus.clear();

        // 先摘掉帧回调，再关资源；顺序反了会在回调线程里抛异常导致闪退
        try {
            if (displayManager != null && displayListener != null) {
                displayManager.unregisterDisplayListener(displayListener);
            }
        } catch (Exception ignored) {
            // ignore
        }
        releaseCapture();
        try {
            if (projection != null) projection.stop();
        } catch (Exception ignored) {
            // ignore
        }
        try {
            if (ocr != null) ocr.close();
        } catch (Exception ignored) {
            // ignore
        }
        try {
            if (thread != null) thread.quitSafely();
        } catch (Exception ignored) {
            // ignore
        }
        try {
            stopForeground(true);
        } catch (Exception ignored) {
            // ignore
        }
        super.onDestroy();
    }
}