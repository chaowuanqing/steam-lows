package com.chaowuanqing.screeningo;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Rect;
import android.os.Build;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.provider.Settings;
import android.text.TextUtils;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 屏幕翻译的 JS 桥。页面里用 window.Capacitor.Plugins.ScreenLingo 调。
 *
 * 两条路：
 *   start()/stop()              无障碍取字（只对标准控件有效）
 *   requestCapture()/stopCapture()  截屏 + OCR（游戏画面用；要先给悬浮窗权限）
 */
@CapacitorPlugin(name = "ScreenLingo")
public class ScreenLingoPlugin extends Plugin {

    @Override
    public void load() {
        installCrashHandler();
    }

    /** 闪退查不到原因时，至少把崩溃栈落到文件里，下次能读出来。 */
    private void installCrashHandler() {
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            try {
                java.io.File file = new java.io.File(getContext().getFilesDir(), "last-crash.txt");
                java.io.StringWriter buffer = new java.io.StringWriter();
                error.printStackTrace(new java.io.PrintWriter(buffer));
                java.io.FileWriter writer = new java.io.FileWriter(file, false);
                writer.write(new java.util.Date().toString() + " · " + thread.getName() + "\n" + buffer);
                writer.close();
            } catch (Throwable ignored) {
                // 连崩溃都写不下来就算了
            }
            if (previous != null) previous.uncaughtException(thread, error);
        });
    }

    @PluginMethod
    public void getLastCrash(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            java.io.File file = new java.io.File(getContext().getFilesDir(), "last-crash.txt");
            if (!file.exists()) {
                ret.put("text", "");
                call.resolve(ret);
                return;
            }
            java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.FileReader(file));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) sb.append(line).append('\n');
            reader.close();
            ret.put("text", sb.toString());
        } catch (Exception e) {
            ret.put("text", "读取失败：" + e.getMessage());
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getRunLog(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("text", RunLog.read(getContext()));
        ret.put("crash", readCrashFile());
        call.resolve(ret);
    }

    private String readCrashFile() {
        try {
            java.io.File file = new java.io.File(getContext().getFilesDir(), "last-crash.txt");
            if (!file.exists()) return "";
            java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.FileReader(file));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) sb.append(line).append('\n');
            reader.close();
            return sb.toString();
        } catch (Throwable e) {
            return "";
        }
    }

    @PluginMethod
    public void clearRunLog(PluginCall call) {
        RunLog.clear(getContext());
        try {
            java.io.File file = new java.io.File(getContext().getFilesDir(), "last-crash.txt");
            if (file.exists()) file.delete();
        } catch (Throwable ignored) {
            // ignore
        }
        call.resolve();
    }

    @PluginMethod
    public void getTranslateConfig(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            ret.put("endpoint", Translator.endpoint(getContext()));
            ret.put("model", Translator.model(getContext()));
            ret.put("hasKey", !Translator.apiKey(getContext()).isEmpty());
        } catch (Throwable e) {
            ret.put("endpoint", "");
            ret.put("model", "");
            ret.put("hasKey", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void setTranslateConfig(PluginCall call) {
        String endpoint = call.getString("endpoint", "");
        String model = call.getString("model", "");
        android.content.SharedPreferences.Editor editor = Translator.prefs(getContext()).edit();
        editor.putString("endpoint", endpoint == null ? "" : endpoint.trim());
        editor.putString("model", model == null ? "" : model.trim());
        // 只有真的传了 key 才覆盖，否则「只改接口地址」会把已存的 key 清掉
        if (call.hasOption("apiKey")) {
            String key = call.getString("apiKey", "");
            editor.putString("apiKey", key == null ? "" : key.trim());
        }
        editor.apply();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            ret.put("accessibility", isAccessibilityEnabled());
            ret.put("overlay", canDrawOverlays());
            ret.put("running", TranslateAccessibilityService.isActive());
            ret.put("capturing", CaptureService.isRunning());
            ret.put("debug", CaptureService.debugInfo());
            Rect region = CaptureService.getRegion();
            JSObject r = new JSObject();
            r.put("left", region.left);
            r.put("top", region.top);
            r.put("right", region.right);
            r.put("bottom", region.bottom);
            ret.put("region", r);
            ret.put("subtitleMode", LayoutStore.subtitleMode(getContext()));
            ret.put("subtitleOffset", LayoutStore.subtitleOffset(getContext()));
        } catch (Throwable e) {
            ret.put("error", String.valueOf(e.getMessage()));
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("打不开无障碍设置：" + e.getMessage());
        }
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("打不开悬浮窗设置：" + e.getMessage());
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!isAccessibilityEnabled()) {
            call.reject("还没开启无障碍服务，先去开启");
            return;
        }
        TranslateAccessibilityService.setActive(true);
        JSObject ret = new JSObject();
        ret.put("running", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        TranslateAccessibilityService.setActive(false);
        JSObject ret = new JSObject();
        ret.put("running", false);
        call.resolve(ret);
    }

    /** 请求录屏权限：系统会弹一次授权框，授权后启动截屏翻译服务。 */
    @PluginMethod
    public void requestCapture(PluginCall call) {
        if (!canDrawOverlays()) {
            call.reject("先给「显示在其他应用上层」权限，否则译文没地方画");
            return;
        }
        MediaProjectionManager manager =
                (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (manager == null) {
            call.reject("系统不支持录屏");
            return;
        }
        try {
            startActivityForResult(call, manager.createScreenCaptureIntent(), "onCapturePermission");
        } catch (Exception e) {
            call.reject("打不开录屏授权：" + e.getMessage());
        }
    }

    @ActivityCallback
    private void onCapturePermission(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("取消了录屏授权");
            return;
        }
        Intent intent = new Intent(getContext(), CaptureService.class);
        intent.putExtra(CaptureService.EXTRA_RESULT_CODE, result.getResultCode());
        intent.putExtra(CaptureService.EXTRA_RESULT_DATA, result.getData());
        try {
            ContextCompat.startForegroundService(getContext(), intent);
        } catch (Exception e) {
            call.reject("启动截屏服务失败：" + e.getMessage());
            return;
        }
        JSObject ret = new JSObject();
        ret.put("capturing", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopCapture(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            RunLog.add(getContext(), "页面请求停止");
            getContext().stopService(new Intent(getContext(), CaptureService.class));
            ret.put("capturing", false);
        } catch (Throwable e) {
            ret.put("capturing", false);
            ret.put("error", String.valueOf(e.getMessage()));
        }
        call.resolve(ret);
    }

    /**
     * 用系统 DownloadManager 在后台下载文件（不打开浏览器）。
     * 参数：url（http/https 直链）、name（保存的文件名，可省）
     */
    private static final String PREF_DL = "screeningo_dl";
    private static final String KEY_TREE_URI = "treeUri";
    private static final String KEY_TREE_NAME = "treeName";

    /** SAF 下载进度：id → [已下载, 总大小, 状态(0 进行中 / 1 完成 / 2 失败)] */
    private static final java.util.Map<String, long[]> SAF_STATE =
            new java.util.concurrent.ConcurrentHashMap<>();
    private static final java.util.Map<String, String> SAF_NAME =
            new java.util.concurrent.ConcurrentHashMap<>();
    private static final java.util.Set<String> SAF_CANCEL =
            java.util.Collections.newSetFromMap(new java.util.concurrent.ConcurrentHashMap<String, Boolean>());
    /** 取消时保留已下的半截文件（「只删记录」用） */
    private static final java.util.Map<String, Boolean> SAF_CANCEL_KEEP =
            new java.util.concurrent.ConcurrentHashMap<>();
    /** 下载速度采样：文件名 → [上次时间, 上次字节, 平滑速度 B/s] */
    private static final java.util.Map<String, double[]> DL_RATE =
            new java.util.concurrent.ConcurrentHashMap<>();
    private static final String KEY_DL_SUBDIR = "subdir";

    private static final String DL_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

    /** 从 Content-Disposition 里取文件名（支持 filename*=UTF-8'' 和 filename="..."） */
    private static String fileNameFromDisposition(String disp) {
        if (disp == null || disp.isEmpty()) return "";
        try {
            String lower = disp.toLowerCase();
            int i = lower.indexOf("filename*=");
            if (i >= 0) {
                String v = disp.substring(i + 10).trim();
                int semi = v.indexOf(';');
                if (semi >= 0) v = v.substring(0, semi);
                v = v.trim();
                int q = v.indexOf("''");
                if (q >= 0) v = v.substring(q + 2);
                try { v = java.net.URLDecoder.decode(v, "UTF-8"); } catch (Throwable ignored) {}
                return safeFileName(v);
            }
            i = lower.indexOf("filename=");
            if (i >= 0) {
                String v = disp.substring(i + 9).trim();
                int semi = v.indexOf(';');
                if (semi >= 0) v = v.substring(0, semi);
                v = v.trim();
                if (v.length() >= 2 && v.startsWith("\"") && v.endsWith("\"")) v = v.substring(1, v.length() - 1);
                return safeFileName(v);
            }
        } catch (Throwable ignored) {}
        return "";
    }

    /**
     * 先探一下链接：确认服务器返回的是一个真文件（不是网页/错误页/空地址）。
     * 返回 { 最终地址, content-type, content-length, 文件名 }。
     * 探不到就直接抛异常 —— 不建文件、不进下载列表。
     */
    private static String[] probeDownload(String url) throws Exception {
        if (url == null || url.isEmpty()) throw new Exception("没有下载地址");
        if (!(url.startsWith("http://") || url.startsWith("https://"))) {
            throw new Exception("链接要以 http:// 或 https:// 开头");
        }
        Exception last = null;
        // 0: GET + Range 只取头；1: 普通 GET 只取头；2: HEAD（有的服务器不支持 Range/HEAD）
        for (int attempt = 0; attempt < 3; attempt++) {
            java.net.HttpURLConnection conn = null;
            try {
                conn = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", DL_UA);
                conn.setRequestProperty("Accept", "*/*");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(20000);
                if (attempt == 0) {
                    conn.setRequestMethod("GET");
                    conn.setRequestProperty("Range", "bytes=0-0");
                } else if (attempt == 1) {
                    conn.setRequestMethod("GET");
                } else {
                    conn.setRequestMethod("HEAD");
                }
                int code = conn.getResponseCode();
                String ctypeRaw = conn.getContentType();
                String ctype = ctypeRaw == null ? "" : ctypeRaw.toLowerCase();
                if (code == 405 || code == 403 || code == 400 || code == 416 || code == 501) {
                    last = new Exception("服务器返回 " + code);
                    continue;
                }
                if (code >= 400) {
                    throw new Exception("链接打不开（服务器返回 " + code + "）");
                }
                if (ctype.startsWith("text/html") || ctype.contains("application/xhtml")
                        || ctype.startsWith("application/json")) {
                    throw new Exception("这个链接打开是网页，不是可下载的文件");
                }
                String finalUrl = conn.getURL() == null ? url : conn.getURL().toString();
                long len = code == 206 ? -1 : conn.getContentLengthLong();
                String fn = fileNameFromDisposition(conn.getHeaderField("Content-Disposition"));
                return new String[]{finalUrl, ctype, String.valueOf(len), fn};
            } catch (java.net.UnknownHostException | java.net.ConnectException e) {
                throw new Exception("链接连不上：" + e.getMessage());
            } catch (Exception e) {
                String msg = String.valueOf(e.getMessage());
                if (msg.startsWith("这个链接") || msg.startsWith("链接打不开") || msg.startsWith("链接连不上")) throw e;
                last = e;
            } finally {
                try { if (conn != null) conn.disconnect(); } catch (Throwable ignored) {}
            }
        }
        throw (last == null ? new Exception("链接里没抓到文件") : last);
    }

    /** 下载到「下载/<子目录>/<文件名>」；不传 subdir 就用上次设置（默认 穗织工坊） */
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url", "");
        String name = call.getString("name", "");
        String subdir = call.getString("subdir", "");
        if (url == null || url.isEmpty()) {
            call.reject("没有下载地址");
            return;
        }
        try {
            // ★ 不管走哪条路，先确认链接真能抓到文件；抓不到就直接失败，不建文件
            String[] probe = probeDownload(url);
            String finalUrl = probe[0] == null || probe[0].isEmpty() ? url : probe[0];
            if (name == null || name.trim().isEmpty()) name = probe[3];
            url = finalUrl;

            android.app.DownloadManager dm = (android.app.DownloadManager)
                    getContext().getSystemService(android.content.Context.DOWNLOAD_SERVICE);
            if (dm == null) {
                call.reject("系统没有下载服务");
                return;
            }
            // 用户在系统选择器里选了文件夹 → 直接写进去（DownloadManager 做不到）
            String tree = getTreeUri();
            if (tree != null && !tree.isEmpty()) {
                safDownload(url, name, tree, call);
                return;
            }
            String dir = subdir != null && !subdir.isEmpty() ? subdir : getDownloadSubdir();
            dir = safeDirPath(dir);
            if (dir.isEmpty()) dir = "穗织工坊";
            String fileName = safeFileName(name);
            if (fileName.isEmpty()) fileName = "game.7z";

            android.app.DownloadManager.Request req =
                    new android.app.DownloadManager.Request(android.net.Uri.parse(url));
            req.setTitle(fileName);
            req.setDescription(dir);
            req.setNotificationVisibility(
                    android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setAllowedOverMetered(true);
            req.setAllowedOverRoaming(true);
            req.setDestinationInExternalPublicDir(
                    android.os.Environment.DIRECTORY_DOWNLOADS, dir + "/" + fileName);
            long id = dm.enqueue(req);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("id", id);
            ret.put("dir", dir);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("下载失败：" + e.getMessage());
        }
    }

    /** 让用户选一个文件夹（系统目录选择器），之后都下到这里 */
    @PluginMethod
    public void pickFolder(PluginCall call) {
        try {
            android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_OPEN_DOCUMENT_TREE);
            intent.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION
                    | android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    | android.content.Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            startActivityForResult(call, intent, "folderPicked");
        } catch (Throwable e) {
            call.reject("打不开文件夹选择器：" + e.getMessage());
        }
    }

    @ActivityCallback
    private void folderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        try {
            if (result == null || result.getResultCode() != Activity.RESULT_OK
                    || result.getData() == null || result.getData().getData() == null) {
                call.reject("没有选择文件夹");
                return;
            }
            android.net.Uri uri = result.getData().getData();
            int flags = result.getData().getFlags()
                    & (android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION
                    | android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            getContext().getContentResolver().takePersistableUriPermission(uri, flags);
            String name = uri.getLastPathSegment() == null ? "已选文件夹" : uri.getLastPathSegment();
            getContext().getSharedPreferences(PREF_DL, android.content.Context.MODE_PRIVATE)
                    .edit().putString(KEY_TREE_URI, uri.toString()).putString(KEY_TREE_NAME, name).apply();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("name", name);
            ret.put("uri", uri.toString());
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("保存文件夹失败：" + e.getMessage());
        }
    }

    private String getTreeUri() {
        return getContext().getSharedPreferences(PREF_DL, android.content.Context.MODE_PRIVATE)
                .getString(KEY_TREE_URI, "");
    }

    private String getTreeName() {
        return getContext().getSharedPreferences(PREF_DL, android.content.Context.MODE_PRIVATE)
                .getString(KEY_TREE_NAME, "");
    }

    /** 当前下载子目录（默认 穗织工坊） */
    private String getDownloadSubdir() {
        return getContext().getSharedPreferences(PREF_DL, android.content.Context.MODE_PRIVATE)
                .getString(KEY_DL_SUBDIR, "穗织工坊");
    }

    /** 当前是不是 Wi-Fi / 以太网（「仅 Wi-Fi 自动更新数据」用；判断不了按 Wi-Fi 算） */
    @PluginMethod
    public void isWifi(PluginCall call) {
        boolean wifi = true;
        String type = "unknown";
        try {
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager)
                    getContext().getSystemService(android.content.Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                android.net.Network net = cm.getActiveNetwork();
                android.net.NetworkCapabilities caps = net == null ? null : cm.getNetworkCapabilities(net);
                if (caps != null) {
                    if (caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)
                            || caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET)) {
                        wifi = true;
                        type = "wifi";
                    } else if (caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR)) {
                        wifi = false;
                        type = "cellular";
                    }
                }
            }
        } catch (Throwable ignored) {}
        JSObject ret = new JSObject();
        ret.put("wifi", wifi);
        ret.put("type", type);
        call.resolve(ret);
    }

    /** 保存 base64 图片到相册（注册时的账号卡） */
    @PluginMethod
    public void saveImage(PluginCall call) {
        String b64 = call.getString("data", "");
        String name = call.getString("name", "穗织工坊账号卡.png");
        if (b64 == null || b64.isEmpty()) { call.reject("没有图片"); return; }
        if (name == null || name.trim().isEmpty()) name = "穗织工坊账号卡.png";
        name = safeFileName(name);
        try {
            byte[] bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
            android.graphics.Bitmap bmp = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (bmp == null) { call.reject("图片解码失败"); return; }
            String saved;
            if (android.os.Build.VERSION.SDK_INT >= 29) {
                android.content.ContentValues cv = new android.content.ContentValues();
                cv.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, name);
                cv.put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/png");
                cv.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/穗织工坊");
                android.net.Uri uri = getContext().getContentResolver()
                        .insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) { call.reject("无法创建图片文件"); return; }
                java.io.OutputStream os = getContext().getContentResolver().openOutputStream(uri);
                bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, os);
                os.flush();
                os.close();
                saved = "Pictures/穗织工坊/" + name;
            } else {
                java.io.File dir = new java.io.File(
                        android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_PICTURES),
                        "穗织工坊");
                if (!dir.exists()) dir.mkdirs();
                java.io.File f = new java.io.File(dir, name);
                java.io.FileOutputStream fos = new java.io.FileOutputStream(f);
                bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, fos);
                fos.flush();
                fos.close();
                android.media.MediaScannerConnection.scanFile(getContext(),
                        new String[]{f.getAbsolutePath()}, new String[]{"image/png"}, null);
                saved = f.getAbsolutePath();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("path", saved);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("保存失败：" + e.getMessage());
        }
    }

    @PluginMethod
    public void saveImageUrl(PluginCall call) {
        final String url = call.getString("url", "");
        String nm = call.getString("name", "穗织工坊图片.png");
        if (url == null || url.isEmpty()) { call.reject("没有图片地址"); return; }
        if (nm == null || nm.trim().isEmpty()) nm = "穗织工坊图片.png";
        final String safeName = safeFileName(nm);
        new Thread(() -> {
            java.net.HttpURLConnection conn = null;
            try {
                conn = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", DL_UA);
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
                java.io.InputStream in = conn.getInputStream();
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                in.close();
                byte[] bytes = out.toByteArray();
                android.graphics.Bitmap bmp = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (bmp == null) throw new Exception("图片解码失败");
                boolean png = safeName.toLowerCase().endsWith(".png");
                String mime = png ? "image/png" : "image/jpeg";
                android.graphics.Bitmap.CompressFormat fmt = png ? android.graphics.Bitmap.CompressFormat.PNG : android.graphics.Bitmap.CompressFormat.JPEG;
                String saved;
                if (android.os.Build.VERSION.SDK_INT >= 29) {
                    android.content.ContentValues cv = new android.content.ContentValues();
                    cv.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, safeName);
                    cv.put(android.provider.MediaStore.Images.Media.MIME_TYPE, mime);
                    cv.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/穗织工坊");
                    android.net.Uri uri = getContext().getContentResolver()
                            .insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) throw new Exception("无法创建图片文件");
                    java.io.OutputStream os = getContext().getContentResolver().openOutputStream(uri);
                    bmp.compress(fmt, 95, os);
                    os.flush();
                    os.close();
                    saved = "Pictures/穗织工坊/" + safeName;
                } else {
                    java.io.File dir = new java.io.File(
                            android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_PICTURES),
                            "穗织工坊");
                    if (!dir.exists()) dir.mkdirs();
                    java.io.File f = new java.io.File(dir, safeName);
                    java.io.FileOutputStream fos = new java.io.FileOutputStream(f);
                    bmp.compress(fmt, 95, fos);
                    fos.flush();
                    fos.close();
                    android.media.MediaScannerConnection.scanFile(getContext(),
                            new String[]{f.getAbsolutePath()}, new String[]{mime}, null);
                    saved = f.getAbsolutePath();
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("path", saved);
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("保存失败：" + e.getMessage());
            } finally {
                try { if (conn != null) conn.disconnect(); } catch (Throwable ignored) {}
            }
        }).start();
    }

    @PluginMethod
    public void getDownloadDir(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("dir", getDownloadSubdir());
        ret.put("base", "下载");
        String tree = getTreeUri();
        ret.put("custom", tree != null && !tree.isEmpty());
        ret.put("treeName", getTreeName());
        call.resolve(ret);
    }

    @PluginMethod
    public void setDownloadDir(PluginCall call) {
        String dir = safeDirPath(call.getString("dir", ""));
        if (dir == null || dir.isEmpty()) {
            call.reject("目录名不能为空");
            return;
        }
        getContext().getSharedPreferences(PREF_DL, android.content.Context.MODE_PRIVATE)
                .edit().putString(KEY_DL_SUBDIR, dir).apply();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("dir", dir);
        call.resolve(ret);
    }

    /** 写进用户选的文件夹（SAF），后台线程下载 */
    private static volatile long DL_LIMIT_BPS = 0L;

    @PluginMethod
    public void setDlSpeedLimit(PluginCall call) {
        try {
            Long kb = call.getLong("kbps", 0L);
            long kbps = kb == null ? 0L : kb.longValue();
            DL_LIMIT_BPS = kbps > 0 ? kbps * 1024L : 0L;
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("kbps", kbps);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("设置限速失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    @PluginMethod
    public void fileHash(PluginCall call) {
        String path = call.getString("path", "");
        try {
            java.io.File f = new java.io.File(path);
            if (!f.isFile()) throw new Exception("文件不存在：" + path);
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            try (java.io.InputStream in = new java.io.FileInputStream(f)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            }
            byte[] d = md.digest();
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("sha256", sb.toString());
            ret.put("size", f.length());
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("校验失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    private void safDownload(final String url, final String name, final String tree, PluginCall call) {
        final String fileName = safeFileName(name).isEmpty() ? "game.bin" : safeFileName(name);
        final String id = "saf-" + System.currentTimeMillis();
        SAF_STATE.put(id, new long[]{0, -1, 0});
        SAF_NAME.put(id, fileName);
        persistSaf();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("id", id);
        ret.put("saf", true);
        ret.put("dir", getTreeName());
        call.resolve(ret);

        // 前台服务保活：退后台/锁屏时进程不被回收，SAF 下载才不会被掐断
        DownloadKeepAliveService.begin(getContext());

        new Thread(() -> {
            java.net.HttpURLConnection conn = null;
            java.io.InputStream in = null;
            java.io.OutputStream out = null;
            androidx.documentfile.provider.DocumentFile created = null;
            androidx.documentfile.provider.DocumentFile target = null;
            try {
                androidx.documentfile.provider.DocumentFile dir =
                        androidx.documentfile.provider.DocumentFile.fromTreeUri(getContext(), android.net.Uri.parse(tree));
                if (dir == null || !dir.canWrite()) throw new Exception("文件夹不可写");

                androidx.documentfile.provider.DocumentFile existing = dir.findFile(fileName);
                long existLen = 0;
                if (existing != null) { try { existLen = existing.length(); } catch (Throwable ignored) {} }
                conn = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                conn.setRequestProperty("User-Agent", DL_UA);
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(30000);
                if (existLen > 0) conn.setRequestProperty("Range", "bytes=" + existLen + "-");
                int code = conn.getResponseCode();
                if (code == 416 && existLen > 0) {
                    if (existing != null) { try { existing.delete(); } catch (Throwable ignored) {} }
                    existLen = 0;
                    conn.disconnect();
                    conn = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                    conn.setRequestProperty("User-Agent", DL_UA);
                    conn.setInstanceFollowRedirects(true);
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(30000);
                    code = conn.getResponseCode();
                }
                if (code >= 400) throw new Exception("链接打不开（服务器返回 " + code + "）");
                boolean resuming = (code == 206 && existLen > 0);
                String ctype = conn.getContentType() == null ? "" : conn.getContentType().toLowerCase();
                if (ctype.startsWith("text/html") || ctype.contains("application/xhtml")
                        || ctype.startsWith("application/json")) {
                    throw new Exception("这个链接打开是网页，不是可下载的文件");
                }
                long clen = conn.getContentLengthLong();
                long total = resuming ? (existLen + clen) : clen;
                in = conn.getInputStream();
                androidx.documentfile.provider.DocumentFile file = existing;
                if (file == null) {
                    file = dir.createFile("application/octet-stream", fileName);
                    created = file;
                }
                if (file == null) throw new Exception("无法创建文件");
                target = file;
                out = getContext().getContentResolver().openOutputStream(file.getUri(), resuming ? "wa" : "w");
                if (out == null) throw new Exception("无法写入文件");
                if (resuming) notifyProgress(fileName, existLen, total);

                byte[] buf = new byte[64 * 1024];
                long done = resuming ? existLen : 0;
                int n;
                long lastTick = 0;
                long startT = System.currentTimeMillis();
                DL_RATE.remove(fileName);
                while ((n = in.read(buf)) > 0) {
                    if (SAF_CANCEL.contains(id)) throw new Exception("用户取消了下载");
                    out.write(buf, 0, n);
                    done += n;
                    long lim = DL_LIMIT_BPS;
                    if (lim > 0) {
                        long expect = done * 1000L / lim;
                        long el = System.currentTimeMillis() - startT;
                        if (expect > el) { try { Thread.sleep(Math.min(2000L, expect - el)); } catch (InterruptedException ie) {} }
                    }
                    long[] st = SAF_STATE.get(id);
                    if (st != null) { st[0] = done; st[1] = total; }
                    long now = System.currentTimeMillis();
                    if (now - lastTick > 600) {
                        lastTick = now;
                        notifyProgress(fileName, done, total);
                    }
                }
                out.flush();
                if (total > 0 && done != total) throw new Exception("下载不完整（" + done + "/" + total + "）");
                SAF_STATE.put(id, new long[]{done, total == -1 ? done : total, 1});
                persistSaf();
                notifyProgress(fileName, done, total);
            } catch (Throwable e) {
                if (SAF_CANCEL.remove(id)) {
                    // 用户主动取消/删记录：按 del 标记决定是否删掉半截文件，别把任务重新标成「失败」
                    boolean keep = SAF_CANCEL_KEEP.remove(id) != null;
                    if (!keep) {
                        try {
                            androidx.documentfile.provider.DocumentFile dir2 =
                                    androidx.documentfile.provider.DocumentFile.fromTreeUri(getContext(), android.net.Uri.parse(tree));
                            if (dir2 != null) {
                                androidx.documentfile.provider.DocumentFile f3 = dir2.findFile(fileName);
                                if (f3 != null) f3.delete();
                            }
                        } catch (Throwable ignored) {}
                    }
                    SAF_STATE.remove(id);
                    SAF_NAME.remove(id);
                    persistSaf();
                } else {
                    // 失败：保留已下载的半截文件，下次重试/Range 续传接着下
                    SAF_STATE.put(id, new long[]{0, -1, 2});
                    persistSaf();
                    cancelProgressNotification();
                }
            } finally {
                try { if (out != null) out.close(); } catch (Throwable ignored) {}
                try { if (in != null) in.close(); } catch (Throwable ignored) {}
                try { if (conn != null) conn.disconnect(); } catch (Throwable ignored) {}
                cancelProgressNotification();
                DownloadKeepAliveService.finish(getContext());
            }
        }).start();
    }

    private android.app.Dialog webDialog = null;

    private static String webEsc(String s) {
        return String.valueOf(s == null ? "" : s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    /** WebView 打不开页面时给一个能看懂的提示页，而不是一片白 */
    private void showWebError(final android.webkit.WebView wv, final String url, final String msg) {
        String html = "<!doctype html><html><head><meta charset='utf-8'>" +
                "<meta name='viewport' content='width=device-width,initial-scale=1'></head>" +
                "<body style='margin:0;padding:24px;background:#10141C;color:#E6EDF7;font-family:sans-serif'>" +
                "<h3 style='color:#8CC6FF'>这个页面没打开</h3>" +
                "<p style='line-height:1.6'>" + webEsc(msg) + "</p>" +
                "<p style='font-size:12px;color:#8b96a8;word-break:break-all'>" + webEsc(url) + "</p>" +
                "<p style='font-size:13px;color:#8b96a8'>点上面的「↗ 浏览器」可以在系统浏览器里打开。</p>" +
                "</body></html>";
        try { wv.loadDataWithBaseURL("about:blank", html, "text/html", "utf-8", null); } catch (Throwable ignored) {}
    }

    /** 在 App 内打开网页（浮层 WebView），不再跳系统浏览器 */
    @PluginMethod
    public void openWeb(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "");
        if (url == null || url.isEmpty()) {
            call.reject("缺少 url");
            return;
        }
        final String U = url;
        final String T = title == null ? "" : title;
        getActivity().runOnUiThread(() -> {
            try {
                if (webDialog != null && webDialog.isShowing()) {
                    webDialog.dismiss();
                    webDialog = null;
                }
                android.app.Dialog d = new android.app.Dialog(getActivity(), android.R.style.Theme_Black_NoTitleBar);
                // 有的机型 Dialog 里的 WebView 不开硬件加速就是一片白
                android.view.Window dw = d.getWindow();
                if (dw != null) {
                    dw.addFlags(android.view.WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
                    dw.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(0xFF10141C));
                }
                android.widget.LinearLayout root = new android.widget.LinearLayout(getActivity());
                root.setOrientation(android.widget.LinearLayout.VERTICAL);
                root.setBackgroundColor(0xFF10141C);
                root.setLayoutParams(new android.widget.LinearLayout.LayoutParams(
                        android.widget.LinearLayout.LayoutParams.MATCH_PARENT,
                        android.widget.LinearLayout.LayoutParams.MATCH_PARENT));

                // 顶栏：返回 + 标题 + 刷新 + 系统浏览器
                android.widget.LinearLayout bar = new android.widget.LinearLayout(getActivity());
                bar.setOrientation(android.widget.LinearLayout.HORIZONTAL);
                bar.setBackgroundColor(0xFF151A24);
                bar.setPadding(16, 24, 16, 24);
                bar.setGravity(android.view.Gravity.CENTER_VERTICAL);
                android.widget.TextView back = new android.widget.TextView(getActivity());
                back.setText("← 关闭");
                back.setTextColor(0xFF8CC6FF);
                back.setTextSize(15);
                back.setPadding(0, 0, 24, 0);
                android.widget.TextView tv = new android.widget.TextView(getActivity());
                tv.setText(T.isEmpty() ? "" : T);
                tv.setTextColor(0xFFE6EDF7);
                tv.setTextSize(14);
                tv.setSingleLine(true);
                tv.setEllipsize(android.text.TextUtils.TruncateAt.END);
                android.widget.TextView reload = new android.widget.TextView(getActivity());
                reload.setText("⟳");
                reload.setTextColor(0xFF8CC6FF);
                reload.setTextSize(17);
                reload.setPadding(16, 0, 16, 0);
                android.widget.TextView openExt = new android.widget.TextView(getActivity());
                openExt.setText("↗ 浏览器");
                openExt.setTextColor(0xFF8CC6FF);
                openExt.setTextSize(13);
                openExt.setPadding(8, 0, 0, 0);
                android.widget.LinearLayout.LayoutParams lp = new android.widget.LinearLayout.LayoutParams(
                        0, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
                bar.addView(back);
                bar.addView(tv, lp);
                bar.addView(reload);
                bar.addView(openExt);

                final android.webkit.WebView wv = new android.webkit.WebView(getActivity());
                final android.webkit.WebSettings ws = wv.getSettings();
                ws.setJavaScriptEnabled(true);
                ws.setDomStorageEnabled(true);
                try { ws.setDatabaseEnabled(true); } catch (Throwable ignored) {}
                ws.setLoadWithOverviewMode(true);
                ws.setUseWideViewPort(true);
                ws.setSupportZoom(true);
                ws.setBuiltInZoomControls(true);
                ws.setDisplayZoomControls(false);
                ws.setJavaScriptCanOpenWindowsAutomatically(true);
                try {
                    ws.setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
                } catch (Throwable ignored) {}
                // 不伪装 UA：老 WebView 冒充 Chrome 131 会被站点下发不兼容的页面
                wv.setBackgroundColor(0xFFFFFFFF);
                wv.setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null);
                try {
                    android.webkit.CookieManager cm = android.webkit.CookieManager.getInstance();
                    cm.setAcceptCookie(true);
                    cm.setAcceptThirdPartyCookies(wv, true);
                } catch (Throwable ignored) {}
                wv.setWebChromeClient(new android.webkit.WebChromeClient());
                wv.setWebViewClient(new android.webkit.WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(android.webkit.WebView view, android.webkit.WebResourceRequest req) {
                        if (req == null || req.getUrl() == null) return false;
                        String s = req.getUrl().toString();
                        if (s.startsWith("http://") || s.startsWith("https://")) return false; // 交给 WebView 自己加载
                        try {
                            getActivity().startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, req.getUrl()));
                        } catch (Throwable ignored) {}
                        return true;
                    }

                    @Override
                    public boolean shouldOverrideUrlLoading(android.webkit.WebView view, String u2) {
                        if (u2 == null) return false;
                        if (u2.startsWith("http://") || u2.startsWith("https://")) return false;
                        try {
                            getActivity().startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(u2)));
                        } catch (Throwable ignored) {}
                        return true;
                    }

                    @Override
                    public void onReceivedError(android.webkit.WebView view, android.webkit.WebResourceRequest req, android.webkit.WebResourceError err) {
                        try {
                            if (req != null && req.isForMainFrame()) {
                                String m = err == null ? "网络错误" : String.valueOf(err.getDescription());
                                showWebError(view, String.valueOf(req.getUrl()), "网络错误：" + m);
                            }
                        } catch (Throwable ignored) {}
                    }

                    @Override
                    public void onReceivedHttpError(android.webkit.WebView view, android.webkit.WebResourceRequest req, android.webkit.WebResourceResponse res) {
                        try {
                            if (req != null && req.isForMainFrame() && res != null && res.getStatusCode() >= 400) {
                                showWebError(view, String.valueOf(req.getUrl()), "服务器返回 " + res.getStatusCode());
                            }
                        } catch (Throwable ignored) {}
                    }

                    @Override
                    public void onPageFinished(android.webkit.WebView view, String u3) {
                        // 稻荷GAL / 真红小站这类站点在窄屏下会把侧栏挤成一列竖排字，
                        // 强制用 device-width 视口 + 1 倍初始缩放，排版才正常
                        try {
                            view.evaluateJavascript(
                                "(function(){try{var m=document.querySelector('meta[name=viewport]');" +
                                "if(!m){m=document.createElement('meta');m.setAttribute('name','viewport');" +
                                "document.head.appendChild(m);}" +
                                "m.setAttribute('content','width=device-width, initial-scale=1, maximum-scale=5, user-scalable=yes');" +
                                "}catch(e){}})()", null);
                        } catch (Throwable ignored) {}
                    }
                });

                root.addView(bar, new android.widget.LinearLayout.LayoutParams(
                        android.widget.LinearLayout.LayoutParams.MATCH_PARENT,
                        android.widget.LinearLayout.LayoutParams.WRAP_CONTENT));
                root.addView(wv, new android.widget.LinearLayout.LayoutParams(
                        android.widget.LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

                final android.app.Dialog dd = d;
                back.setOnClickListener(v -> {
                    try { dd.dismiss(); } catch (Throwable ignored) {}
                });
                reload.setOnClickListener(v -> {
                    try { wv.reload(); } catch (Throwable ignored) {}
                });
                openExt.setOnClickListener(v -> {
                    try {
                        getActivity().startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(U)));
                    } catch (Throwable ignored) {}
                });
                d.setContentView(root);
                d.setOnDismissListener(di -> {
                    try { wv.loadUrl("about:blank"); wv.destroy(); } catch (Throwable ignored) {}
                    webDialog = null;
                });
                d.show();
                if (dw != null) {
                    dw.setLayout(android.view.WindowManager.LayoutParams.MATCH_PARENT,
                            android.view.WindowManager.LayoutParams.MATCH_PARENT);
                }
                webDialog = d;
                wv.loadUrl(U);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("打开网页失败：" + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void closeWeb(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                if (webDialog != null && webDialog.isShowing()) webDialog.dismiss();
            } catch (Throwable ignored) {}
            webDialog = null;
            JSObject ok = new JSObject();
            ok.put("ok", true);
            call.resolve(ok);
        });
    }

    private static final String KEY_SAF_HISTORY = "safHistory";
    private static boolean safHydrated = false;

    private void hydrateSaf() {
        if (safHydrated) return;
        safHydrated = true;
        try {
            String raw = getContext().getSharedPreferences(PREF_DL, android.content.Context.MODE_PRIVATE)
                    .getString(KEY_SAF_HISTORY, "");
            if (raw == null || raw.isEmpty()) return;
            for (String line : raw.split("\n")) {
                String[] p = line.split("\\|", 5);
                if (p.length < 5) continue;
                SAF_NAME.put(p[0], p[1]);
                SAF_STATE.put(p[0], new long[]{Long.parseLong(p[2]), Long.parseLong(p[3]), Long.parseLong(p[4])});
            }
        } catch (Throwable ignored) {}
    }

    private void persistSaf() {
        try {
            StringBuilder sb = new StringBuilder();
            for (java.util.Map.Entry<String, long[]> e : SAF_STATE.entrySet()) {
                long[] st = e.getValue();
                String nm = SAF_NAME.containsKey(e.getKey()) ? SAF_NAME.get(e.getKey()) : "file";
                sb.append(e.getKey()).append('|').append(nm.replace("|", "_"))
                  .append('|').append(st[0]).append('|').append(st[1]).append('|').append(st[2]).append('\n');
            }
            getContext().getSharedPreferences(PREF_DL, android.content.Context.MODE_PRIVATE)
                    .edit().putString(KEY_SAF_HISTORY, sb.toString()).apply();
        } catch (Throwable ignored) {}
    }

    private static final String KEY_HIDDEN_DM = "hiddenDmIds";

    /** 「只删记录」的 DownloadManager 记录 id：系统里的记录不动（文件也保留），只在 App 列表里隐藏 */
    private java.util.Set<String> readHiddenDm() {
        java.util.Set<String> set = new java.util.HashSet<>();
        try {
            String raw = getContext().getSharedPreferences(PREF_DL, android.content.Context.MODE_PRIVATE)
                    .getString(KEY_HIDDEN_DM, "");
            if (raw != null) {
                for (String line : raw.split("\n")) {
                    String s = line.trim();
                    if (!s.isEmpty()) set.add(s);
                }
            }
        } catch (Throwable ignored) {}
        return set;
    }

    private void writeHiddenDm(java.util.Set<String> set) {
        try {
            StringBuilder sb = new StringBuilder();
            int n = 0;
            for (String s : set) {
                if (n++ >= 200) break;
                if (sb.length() > 0) sb.append('\n');
                sb.append(s);
            }
            getContext().getSharedPreferences(PREF_DL, android.content.Context.MODE_PRIVATE)
                    .edit().putString(KEY_HIDDEN_DM, sb.toString()).apply();
        } catch (Throwable ignored) {}
    }

    /** 按本地 Uri 删磁盘上的下载文件（DownloadManager 记录用） */
    private boolean deleteLocalUri(String localUri) {
        if (localUri == null || localUri.isEmpty()) return false;
        try {
            android.net.Uri u = android.net.Uri.parse(localUri);
            if ("file".equals(u.getScheme())) {
                String p = u.getPath();
                if (p != null) {
                    java.io.File f = new java.io.File(p);
                    if (f.exists()) return f.delete();
                }
                return false;
            }
            if ("content".equals(u.getScheme())) {
                return getContext().getContentResolver().delete(u, null, null) > 0;
            }
        } catch (Throwable ignored) {}
        return false;
    }

    /**
     * 删除 / 停止一个下载。
     * deleteFile=true（默认）：删记录 + 删本地文件；false：只删记录，文件留着。
     */
    @PluginMethod
    public void removeDownload(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || id.isEmpty()) { call.reject("缺少 id"); return; }
        Boolean delOpt = call.getBoolean("deleteFile", true);
        boolean deleteFile = delOpt == null || delOpt;
        try {
            if (id.startsWith("saf-")) {
                String nm = SAF_NAME.get(id);
                long[] st = SAF_STATE.get(id);
                boolean active = st != null && st[2] == 0;
                if (active) {
                    // 正在下载：取消掉；keep=true 时线程会保留已写的半截文件
                    SAF_CANCEL.add(id);
                    if (!deleteFile) SAF_CANCEL_KEEP.put(id, true);
                }
                SAF_STATE.remove(id);
                SAF_NAME.remove(id);
                persistSaf();
                cancelProgressNotification();
                // 删掉已经下到文件夹里的文件（只在 deleteFile=true 时）
                if (deleteFile && nm != null) {
                    try {
                        String tree = getTreeUri();
                        if (tree != null && !tree.isEmpty()) {
                            androidx.documentfile.provider.DocumentFile dir =
                                    androidx.documentfile.provider.DocumentFile.fromTreeUri(getContext(), android.net.Uri.parse(tree));
                            if (dir != null) {
                                androidx.documentfile.provider.DocumentFile f2 = dir.findFile(nm);
                                if (f2 != null) f2.delete();
                            }
                        }
                    } catch (Throwable ignored) {}
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("deletedFile", deleteFile);
                call.resolve(ret);
                return;
            }
            long dlId = Long.parseLong(id);
            if (!deleteFile) {
                // 只删记录：系统记录先留着（直接 dm.remove 可能会连文件一起删掉），
                // 记进隐藏表，listDownloads 过滤掉；文件原地保留
                java.util.Set<String> hidden = readHiddenDm();
                hidden.add(String.valueOf(dlId));
                writeHiddenDm(hidden);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("deletedFile", false);
                call.resolve(ret);
                return;
            }
            android.app.DownloadManager dm = (android.app.DownloadManager)
                    getContext().getSystemService(android.content.Context.DOWNLOAD_SERVICE);
            if (dm == null) { call.reject("系统没有下载服务"); return; }
            // 先拿到本地文件位置并删掉文件，再删系统记录
            boolean fileDeleted = false;
            try {
                android.app.DownloadManager.Query q = new android.app.DownloadManager.Query();
                q.setFilterById(dlId);
                android.database.Cursor c = dm.query(q);
                if (c != null) {
                    if (c.moveToFirst()) {
                        int idx = c.getColumnIndex(android.app.DownloadManager.COLUMN_LOCAL_URI);
                        if (idx >= 0) fileDeleted = deleteLocalUri(c.getString(idx));
                    }
                    c.close();
                }
            } catch (Throwable ignored) {}
            int removed = dm.remove(dlId);
            JSObject ret = new JSObject();
            ret.put("ok", removed > 0 || fileDeleted);
            ret.put("deletedFile", fileDeleted || removed > 0);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("删除失败：" + e.getMessage());
        }
    }

    /** 按文件名删本地文件（本地记录条目「删文件」用）：先找 SAF 选的文件夹，再找「下载/<子目录>/」 */
    @PluginMethod
    public void deleteDownloadedFile(PluginCall call) {
        String name = safeFileName(call.getString("name", ""));
        String dir = safeDirPath(call.getString("dir", ""));
        if (dir.isEmpty()) dir = getDownloadSubdir();
        if (name.isEmpty()) { call.reject("缺少文件名"); return; }
        boolean deleted = false;
        // 1) SAF 文件夹
        try {
            String tree = getTreeUri();
            if (tree != null && !tree.isEmpty()) {
                androidx.documentfile.provider.DocumentFile d =
                        androidx.documentfile.provider.DocumentFile.fromTreeUri(getContext(), android.net.Uri.parse(tree));
                if (d != null) {
                    androidx.documentfile.provider.DocumentFile f = d.findFile(name);
                    if (f != null) deleted = f.delete() || deleted;
                }
            }
        } catch (Throwable ignored) {}
        // 2) 公共「下载」目录：下载/<子目录>/<文件名>，以及下载/<文件名>
        try {
            java.io.File base = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS);
            java.io.File f1 = new java.io.File(new java.io.File(base, dir), name);
            if (f1.exists()) deleted = f1.delete() || deleted;
            java.io.File f2 = new java.io.File(base, name);
            if (f2.exists()) deleted = f2.delete() || deleted;
        } catch (Throwable ignored) {}
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("deletedFile", deleted);
        call.resolve(ret);
    }

    /** 撤掉「正在下载」的通知（取消 / 失败 / 删除时用） */
    private void cancelProgressNotification() {
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager)
                    getContext().getSystemService(android.content.Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(7301);
        } catch (Throwable ignored) {}
    }

    private String fmtEtaSec(long sec) {
        if (sec < 60) return sec + " 秒";
        if (sec < 3600) return (sec / 60) + " 分 " + (sec % 60) + " 秒";
        return (sec / 3600) + " 小时 " + ((sec % 3600) / 60) + " 分";
    }

    /** 通知栏进度（下载中用低优先级通知，完成后撤掉） */
    private void notifyProgress(String fileName, long done, long total) {
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager)
                    getContext().getSystemService(android.content.Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            int pct = total > 0 ? (int) Math.min(100, done * 100 / total) : 0;
            String eta = "";
            long now = System.currentTimeMillis();
            double[] rate = DL_RATE.get(fileName);
            if (rate == null) {
                rate = new double[]{now, done, 0};
                DL_RATE.put(fileName, rate);
            } else {
                double dt = (now - rate[0]) / 1000.0;
                if (dt >= 0.2 && done >= rate[1]) {
                    double inst = (done - rate[1]) / dt;
                    if (inst > 0) rate[2] = rate[2] > 0 ? rate[2] * 0.65 + inst * 0.35 : inst;
                }
                rate[0] = now;
                rate[1] = done;
            }
            if (total > 0 && done < total && rate[2] > 0) {
                long sec = Math.max(1, Math.round((total - done) / rate[2]));
                eta = " · 预计剩余 " + fmtEtaSec(sec);
            }
            android.app.Notification.Builder b = new android.app.Notification.Builder(getContext());
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                android.app.NotificationChannel ch = new android.app.NotificationChannel("sz-download-progress", "下载进度", android.app.NotificationManager.IMPORTANCE_LOW);
                nm.createNotificationChannel(ch);
                b.setChannelId("sz-download-progress");
            }
            b.setContentTitle("正在下载：" + fileName);
            b.setContentText(total > 0 ? (pct + "% · " + (done / 1048576) + "MB / " + (total / 1048576) + "MB" + eta) : ((done / 1048576) + "MB" + eta));
            b.setSmallIcon(android.R.drawable.stat_sys_download);
            b.setProgress(100, pct, total <= 0);
            b.setOngoing(true);
            nm.notify(7301, b.build());
            if (total > 0 && done >= total) nm.cancel(7301);
        } catch (Throwable ignored) {}
    }

    /**
     * 原生 HTTP GET：给周报抓「周边」资讯用。
     * WebView 里 fetch 百度会被 CORS 挡，这里用原生请求就没事。
     */
    @PluginMethod
    public void httpGet(PluginCall call) {
        final String url = call.getString("url", "");
        if (url == null || url.isEmpty()) { call.reject("缺少 url"); return; }
        final String ua = call.getString("ua",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36");
        new Thread(() -> {
            java.net.HttpURLConnection conn = null;
            try {
                conn = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                conn.setRequestProperty("User-Agent", ua);
                conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,ja;q=0.8");
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(15000);
                conn.setInstanceFollowRedirects(true);
                int code = conn.getResponseCode();
                String ctype = String.valueOf(conn.getContentType());
                java.io.InputStream in = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                long total = 0;
                while (in != null && (n = in.read(buf)) > 0) {
                    total += n;
                    if (total > 2000000L) break;
                    bos.write(buf, 0, n);
                }
                byte[] bytes = bos.toByteArray();
                java.nio.charset.Charset cs = java.nio.charset.StandardCharsets.UTF_8;
                String lower = ctype.toLowerCase();
                if (lower.contains("gbk") || lower.contains("gb2312") || lower.contains("gb18030")) {
                    cs = java.nio.charset.Charset.forName("GB18030");
                }
                JSObject ret = new JSObject();
                ret.put("status", code);
                ret.put("body", new String(bytes, cs));
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("请求失败：" + e.getMessage());
            } finally {
                try { if (conn != null) conn.disconnect(); } catch (Throwable ignored) {}
            }
        }).start();
    }

    /** 列出最近的下载（进度 / 状态 / 是否完成） */
    @PluginMethod
    public void listDownloads(PluginCall call) {
        try {
            hydrateSaf();
            android.app.DownloadManager dm = (android.app.DownloadManager)
                    getContext().getSystemService(android.content.Context.DOWNLOAD_SERVICE);
            if (dm == null) {
                call.reject("系统没有下载服务");
                return;
            }
            android.app.DownloadManager.Query q = new android.app.DownloadManager.Query();
            q.setFilterById();
            q.setFilterByStatus(android.app.DownloadManager.STATUS_RUNNING
                    | android.app.DownloadManager.STATUS_PENDING
                    | android.app.DownloadManager.STATUS_PAUSED
                    | android.app.DownloadManager.STATUS_SUCCESSFUL
                    | android.app.DownloadManager.STATUS_FAILED);
            com.getcapacitor.JSArray arr = new com.getcapacitor.JSArray();
            java.util.Set<String> hiddenIds = readHiddenDm();
            android.database.Cursor c = dm.query(q);
            if (c != null) {
                int limit = Math.min(c.getCount(), 20);
                while (c.moveToNext() && arr.length() < limit) {
                    long rowId = c.getLong(c.getColumnIndexOrThrow(android.app.DownloadManager.COLUMN_ID));
                    if (hiddenIds.contains(String.valueOf(rowId))) continue;   // 「只删记录」隐藏掉的
                    JSObject o = new JSObject();
                    o.put("id", rowId);
                    o.put("title", c.getString(c.getColumnIndexOrThrow(android.app.DownloadManager.COLUMN_TITLE)));
                    o.put("status", c.getInt(c.getColumnIndexOrThrow(android.app.DownloadManager.COLUMN_STATUS)));
                    long so = c.getLong(c.getColumnIndexOrThrow(android.app.DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                    long tot = c.getLong(c.getColumnIndexOrThrow(android.app.DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                    o.put("bytes", so);
                    o.put("total", tot);
                    int reason = -1;
                    try {
                        reason = c.getInt(c.getColumnIndexOrThrow(android.app.DownloadManager.COLUMN_REASON));
                    } catch (Throwable ignored) {}
                    o.put("reason", reason);
                    arr.put(o);
                }
                c.close();
            }
            // SAF 下载中的任务
            for (java.util.Map.Entry<String, long[]> e : SAF_STATE.entrySet()) {
                long[] st = e.getValue();
                JSObject o = new JSObject();
                o.put("id", e.getKey());   // 保持 "saf-..." 原键，删除时才对得上
                o.put("title", SAF_NAME.containsKey(e.getKey()) ? SAF_NAME.get(e.getKey()) : "文件");
                o.put("status", st[2] == 1 ? 8 : (st[2] == 2 ? 16 : 1));
                o.put("bytes", st[0]);
                o.put("total", st[1]);
                o.put("reason", -1);
                arr.put(o);
            }
            JSObject ret = new JSObject();
            ret.put("items", arr);
            String treeName = getTreeName();
            ret.put("dir", treeName != null && !treeName.isEmpty() ? treeName : getDownloadSubdir());
            ret.put("custom", treeName != null && !treeName.isEmpty());
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("读取下载失败：" + e.getMessage());
        }
    }

    /** 目录路径：允许 / 分隔的多级目录，逐段清洗 */
    private static String safeDirPath(String name) {
        if (name == null) return "";
        String[] parts = name.replace('\\', '/').split("/");
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            String seg = safeFileName(p).trim();
            if (seg.isEmpty() || seg.equals("..") || seg.equals(".")) continue;
            if (sb.length() > 0) sb.append('/');
            sb.append(seg);
            if (sb.length() > 100) break;
        }
        return sb.toString();
    }

    /** 去掉文件名里的非法字符 */
    private static String safeFileName(String name) {
        if (name == null) return "";
        String s = name.replaceAll("[\\\\/:*?\"<>|\\r\\n\\t]", "_").trim();
        return s.length() > 120 ? s.substring(0, 120) : s;
    }

    /** 设置识别区域，参数是整屏百分比（0~100）。保留旧接口，新页面用 setLayout。 */
    @PluginMethod
    public void setRegion(PluginCall call) {
        Integer left = call.getInt("left", 4);
        Integer top = call.getInt("top", 60);
        Integer right = call.getInt("right", 96);
        Integer bottom = call.getInt("bottom", 98);
        CaptureService.setRegion(getContext(), left, top, right, bottom);
        JSObject ret = layoutJson();
        call.resolve(ret);
    }

    /** 读当前的「识别区域 + 译文位置」设置 */
    @PluginMethod
    public void getLayout(PluginCall call) {
        call.resolve(layoutJson());
    }

    /**
     * 改「识别区域 + 译文位置」。传了哪个字段就改哪个，没传的保持原值。
     * 区域是整屏百分比；subtitleMode：0 识别区上方 / 1 识别区下方 / 2 屏幕顶部 / 3 屏幕底部；
     * subtitleOffset 是整屏高度的百分比微调（-40 ~ 40）。
     */
    @PluginMethod
    public void setLayout(PluginCall call) {
        Rect cur = CaptureService.getRegion();
        Integer left = call.getInt("left", cur.left);
        Integer top = call.getInt("top", cur.top);
        Integer right = call.getInt("right", cur.right);
        Integer bottom = call.getInt("bottom", cur.bottom);
        CaptureService.setRegion(getContext(), left, top, right, bottom);
        if (call.hasOption("subtitleMode")) {
            LayoutStore.saveSubtitleMode(getContext(), call.getInt("subtitleMode", 0));
        }
        if (call.hasOption("subtitleOffset")) {
            LayoutStore.saveSubtitleOffset(getContext(), call.getInt("subtitleOffset", 0));
        }
        RunLog.add(getContext(), "布局改到 " + CaptureService.getRegion().toShortString()
                + " 字幕 mode=" + LayoutStore.subtitleMode(getContext())
                + " offset=" + LayoutStore.subtitleOffset(getContext()));
        JSObject ret = layoutJson();
        ret.put("ok", true);
        call.resolve(ret);
    }

    /** 在屏幕上画几秒虚线框，预览「识别区域 / 译文位置」 */
    @PluginMethod
    public void previewLayout(PluginCall call) {
        if (!canDrawOverlays()) {
            call.reject("先给「显示在其他应用上层」权限，否则画不出预览框");
            return;
        }
        int[] size = CaptureService.displaySize(getContext());
        if (size == null) {
            android.util.DisplayMetrics dm = getContext().getResources().getDisplayMetrics();
            size = new int[]{dm.widthPixels, dm.heightPixels};
        }
        Rect region = CaptureService.toPixels(CaptureService.getRegion(), size[0], size[1]);
        int mode = call.hasOption("subtitleMode")
                ? call.getInt("subtitleMode", LayoutStore.subtitleMode(getContext()))
                : LayoutStore.subtitleMode(getContext());
        int offset = call.hasOption("subtitleOffset")
                ? call.getInt("subtitleOffset", LayoutStore.subtitleOffset(getContext()))
                : LayoutStore.subtitleOffset(getContext());

        final JSObject ret = new JSObject();
        boolean started = OverlayBus.previewLayout(region, mode, offset, size[1], 5000, (ok, subtitle) -> {
            ret.put("ok", ok);
            ret.put("region", rectJson(region));
            if (subtitle != null) ret.put("subtitle", rectJson(subtitle));
            call.resolve(ret);
        });
        if (!started) {
            call.reject("悬浮层没建起来（检查悬浮窗权限）");
        }
    }

    private JSObject layoutJson() {
        JSObject ret = new JSObject();
        Rect r = CaptureService.getRegion();
        ret.put("left", r.left);
        ret.put("top", r.top);
        ret.put("right", r.right);
        ret.put("bottom", r.bottom);
        ret.put("subtitleMode", LayoutStore.subtitleMode(getContext()));
        ret.put("subtitleOffset", LayoutStore.subtitleOffset(getContext()));
        return ret;
    }

    private static JSObject rectJson(Rect r) {
        JSObject o = new JSObject();
        o.put("left", r.left);
        o.put("top", r.top);
        o.put("right", r.right);
        o.put("bottom", r.bottom);
        return o;
    }

    private boolean canDrawOverlays() {
        if (android.os.Build.VERSION.SDK_INT < 23) return true;
        return Settings.canDrawOverlays(getContext());
    }

    private boolean isAccessibilityEnabled() {
        Context context = getContext();
        String expected = context.getPackageName() + "/" + TranslateAccessibilityService.class.getName();
        String enabled = Settings.Secure.getString(
                context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (enabled == null) return false;
        TextUtils.SimpleStringSplitter splitter = new TextUtils.SimpleStringSplitter(':');
        splitter.setString(enabled);
        while (splitter.hasNext()) {
            if (expected.equalsIgnoreCase(splitter.next())) return true;
        }
        return false;
    }

    // ================================================================
    // 文件管理 / 解压（文件页用，实现在 FsManager）
    // ================================================================

    @PluginMethod
    public void fsRoots(PluginCall call) {
        try {
            call.resolve(FsManager.roots(getContext()));
        } catch (Throwable e) {
            // 拿不到系统根目录也别让文件页空掉：给标准路径兜底
            try {
                call.resolve(FsManager.fallbackRoots(getContext()));
            } catch (Throwable e2) {
                call.reject(String.valueOf(e.getMessage() == null ? e : e.getMessage()));
            }
        }
    }

    @PluginMethod
    public void fsAllFiles(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", FsManager.hasAllFiles(getContext()));
        ret.put("sdk", android.os.Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    @PluginMethod
    public void fsRequestAllFiles(PluginCall call) {
        boolean granted = false;
        try { granted = FsManager.hasAllFiles(getContext()); } catch (Throwable ignored) {}
        if (!granted) {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                // Android 11+：跳到「所有文件访问」授权页
                try { FsManager.requestAllFiles(getContext()); } catch (Throwable ignored) {}
            } else if (android.os.Build.VERSION.SDK_INT >= 23 && getActivity() != null) {
                // Android 10 及以下：直接弹系统权限对话框
                try {
                    getActivity().requestPermissions(new String[]{
                            android.Manifest.permission.READ_EXTERNAL_STORAGE,
                            android.Manifest.permission.WRITE_EXTERNAL_STORAGE}, 7791);
                } catch (Throwable ignored) {}
            }
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void fsReadBase64(PluginCall call) {
        String path = call.getString("path", "");
        try {
            java.io.File f = new java.io.File(path);
            if (!f.isFile()) throw new Exception("文件不存在：" + path);
            long len = f.length();
            if (len > 8 * 1024 * 1024) throw new Exception("文件太大（上限 8MB）");
            byte[] bs = java.nio.file.Files.readAllBytes(f.toPath());
            String b64 = android.util.Base64.encodeToString(bs, android.util.Base64.NO_WRAP);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("data", b64);
            ret.put("size", bs.length);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("读取失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    @PluginMethod
    public void fsWriteBase64(PluginCall call) {
        String path = call.getString("path", "");
        String data = call.getString("data", "");
        try {
            if (path == null || path.isEmpty()) throw new Exception("缺少路径");
            byte[] bs = android.util.Base64.decode(data == null ? "" : data, android.util.Base64.DEFAULT);
            java.io.File f = new java.io.File(path);
            if (f.getParentFile() != null) f.getParentFile().mkdirs();
            java.nio.file.Files.write(f.toPath(), bs);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("path", f.getAbsolutePath());
            ret.put("size", bs.length);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("写入失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    @PluginMethod
    public void fsList(PluginCall call) {
        try {
            call.resolve(FsManager.list(call.getString("path", "")));
        } catch (Throwable e) {
            call.reject(String.valueOf(e.getMessage() == null ? e : e.getMessage()));
        }
    }

    @PluginMethod
    public void fsMkdir(PluginCall call) {
        try {
            FsManager.mkdir(call.getString("path", ""));
            JSObject ok = new JSObject();
            ok.put("ok", true);
            call.resolve(ok);
        } catch (Throwable e) {
            call.reject(String.valueOf(e.getMessage() == null ? e : e.getMessage()));
        }
    }

    @PluginMethod
    public void fsRename(PluginCall call) {
        try {
            FsManager.rename(call.getString("path", ""), call.getString("name", ""));
            JSObject ok = new JSObject();
            ok.put("ok", true);
            call.resolve(ok);
        } catch (Throwable e) {
            call.reject(String.valueOf(e.getMessage() == null ? e : e.getMessage()));
        }
    }

    @PluginMethod
    public void fsDelete(PluginCall call) {
        try {
            java.util.List<String> list = new java.util.ArrayList<>();
            com.getcapacitor.JSArray arr = call.getArray("paths");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    String s = arr.getString(i);
                    if (s != null) list.add(s);
                }
            }
            call.resolve(FsManager.delete(list));
        } catch (Throwable e) {
            call.reject(String.valueOf(e.getMessage() == null ? e : e.getMessage()));
        }
    }

    @PluginMethod
    public void fsOpen(PluginCall call) {
        try {
            FsManager.openFile(getContext(), call.getString("path", ""));
            JSObject ok = new JSObject();
            ok.put("ok", true);
            call.resolve(ok);
        } catch (Throwable e) {
            call.reject(String.valueOf(e.getMessage() == null ? e : e.getMessage()));
        }
    }

    @PluginMethod
    public void fsArchiveList(PluginCall call) {
        try {
            call.resolve(FsManager.archiveList(call.getString("path", ""), call.getString("password", "")));
        } catch (Throwable e) {
            call.reject(String.valueOf(e.getMessage() == null ? e : e.getMessage()));
        }
    }

    @PluginMethod
    public void fsExtract(PluginCall call) {
        try {
            String path = call.getString("path", "");
            String dest = call.getString("dest", "");
            String password = call.getString("password", "");
            if (path == null || path.isEmpty()) throw new Exception("没有压缩包路径");
            if (dest == null || dest.isEmpty()) throw new Exception("没有解压目标");
            java.util.List<String> names = new java.util.ArrayList<>();
            com.getcapacitor.JSArray arr = call.getArray("names");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    String s = arr.getString(i);
                    if (s != null) names.add(s);
                }
            }
            String job = FsManager.startExtract(path, dest, password, names);
            JSObject out = new JSObject();
            out.put("job", job);
            call.resolve(out);
        } catch (Throwable e) {
            call.reject(String.valueOf(e.getMessage() == null ? e : e.getMessage()));
        }
    }

    @PluginMethod
    public void fsZip(PluginCall call) {
        try {
            java.util.List<String> paths = new java.util.ArrayList<>();
            com.getcapacitor.JSArray arr = call.getArray("paths");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    String s = arr.getString(i);
                    if (s != null) paths.add(s);
                }
            }
            if (paths.isEmpty()) throw new Exception("没有选中要压缩的文件");
            String dest = call.getString("dest", "");
            if (dest == null || dest.isEmpty()) throw new Exception("没有压缩目标路径");
            String job = FsManager.startZip(paths, dest);
            JSObject out = new JSObject();
            out.put("job", job);
            call.resolve(out);
        } catch (Throwable e) {
            call.reject(String.valueOf(e.getMessage() == null ? e : e.getMessage()));
        }
    }

    @PluginMethod
    public void fsCopy(PluginCall call) {
        try {
            java.util.List<String> paths = new java.util.ArrayList<>();
            com.getcapacitor.JSArray arr = call.getArray("paths");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    String s = arr.getString(i);
                    if (s != null) paths.add(s);
                }
            }
            if (paths.isEmpty()) throw new Exception("没有选中要处理的文件");
            String dest = call.getString("dest", "");
            if (dest == null || dest.isEmpty()) throw new Exception("没有目标文件夹");
            boolean move = "move".equals(call.getString("mode", "copy"));
            String job = FsManager.startCopy(paths, dest, move);
            JSObject out = new JSObject();
            out.put("job", job);
            call.resolve(out);
        } catch (Throwable e) {
            call.reject(String.valueOf(e.getMessage() == null ? e : e.getMessage()));
        }
    }

    @PluginMethod
    public void fsJob(PluginCall call) {
        call.resolve(FsManager.job(call.getString("id", "")));
    }

    @PluginMethod
    public void fsJobCancel(PluginCall call) {
        FsManager.cancel(call.getString("id", ""));
        JSObject ok = new JSObject();
        ok.put("ok", true);
        call.resolve(ok);
    }

    /** 消息通知：保存账号 token/开关，并启动/停止后台轮询服务（不打开 App 也能收提醒） */
    @PluginMethod
    public void setNotifySettings(PluginCall call) {
        try {
            Context ctx = getContext();
            SharedPreferences sp = ctx.getSharedPreferences("sz_notify", Context.MODE_PRIVATE);
            SharedPreferences.Editor ed = sp.edit();
            String token = call.getString("token", "");
            if (token == null) token = "";
            boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false)) && !token.isEmpty();
            ed.putString("token", token);
            ed.putBoolean("enabled", enabled);
            ed.putBoolean("reply", Boolean.TRUE.equals(call.getBoolean("reply", true)));
            ed.putBoolean("friend", Boolean.TRUE.equals(call.getBoolean("friend", true)));
            ed.putBoolean("audit", Boolean.TRUE.equals(call.getBoolean("audit", true)));
            ed.putBoolean("fg", true);
            String base = call.getString("base", "https://suizhi-relay.pages.dev");
            if (base != null && !base.isEmpty()) ed.putString("base", base);
            ed.apply();
            if (enabled) {
                if (Build.VERSION.SDK_INT >= 33) {
                    if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                        Activity act = getActivity();
                        if (act != null) act.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 8811);
                    }
                }
                // 已经在跑就不重复 startForegroundService（反复从后台拉起会触发系统限制/闪退）
                if (!NotifyService.isRunning()) {
                    try {
                        Intent i = new Intent(ctx, NotifyService.class);
                        ContextCompat.startForegroundService(ctx, i);
                    } catch (Throwable ignored) {}
                }
            } else {
                try { ctx.stopService(new Intent(ctx, NotifyService.class)); } catch (Throwable ignored) {}
            }
            JSObject ok = new JSObject();
            ok.put("ok", true);
            call.resolve(ok);
        } catch (Throwable e) {
            call.reject(String.valueOf(e.getMessage() == null ? e : e.getMessage()));
        }
    }

    private String pendingNotifyLink = "";

    @PluginMethod
    public void getPendingLink(PluginCall call) {
        JSObject out = new JSObject();
        out.put("link", pendingNotifyLink == null ? "" : pendingNotifyLink);
        pendingNotifyLink = "";
        call.resolve(out);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        try {
            if (intent != null) {
                String link = intent.getStringExtra("sz_link");
                if (link != null && !link.isEmpty()) pendingNotifyLink = link;
            }
        } catch (Throwable ignored) {}
        super.handleOnNewIntent(intent);
    }

    @Override
    protected void handleOnResume() {
        try {
            getContext().getSharedPreferences("sz_notify", Context.MODE_PRIVATE).edit().putBoolean("fg", true).apply();
            Activity act = getActivity();
            Intent it = act == null ? null : act.getIntent();
            if (it != null) {
                String link = it.getStringExtra("sz_link");
                if (link != null && !link.isEmpty()) {
                    pendingNotifyLink = link;
                    it.removeExtra("sz_link");
                }
            }
        } catch (Throwable ignored) {}
        super.handleOnResume();
    }

    @Override
    protected void handleOnPause() {
        try {
            getContext().getSharedPreferences("sz_notify", Context.MODE_PRIVATE).edit().putBoolean("fg", false).apply();
        } catch (Throwable ignored) {}
        super.handleOnPause();
    }

    // ================= 内置 KiriKiri2（KR）游戏启动 =================

    private java.io.File krRoot() {
        java.io.File base = getContext().getExternalFilesDir(null);
        if (base == null) base = getContext().getFilesDir();
        java.io.File dir = new java.io.File(base, "kr");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private java.io.File krFindXp3(java.io.File dir, int depth) {
        if (dir == null || !dir.isDirectory() || depth < 0) return null;
        // 先找引擎入口 data.xp3（整个目录树里），找不到再退而求其次找任意 .xp3。
        // 之前是按目录遍历顺序取第一个 .xp3：压缩包解开后若根目录下同时有「补丁/附录」之类的 xp3，
        // 会拿到 patch.xp3 当入口，KR 引擎启动报 "Cannot find storage startup.tjs"。
        java.io.File d = krFindXp3Pass(dir, depth, true);
        if (d != null) return d;
        return krFindXp3Pass(dir, depth, false);
    }

    private java.io.File krFindXp3Pass(java.io.File dir, int depth, boolean wantData) {
        if (dir == null || !dir.isDirectory() || depth < 0) return null;
        java.io.File[] children = dir.listFiles();
        if (children == null) return null;
        if (wantData) {
            java.io.File data = new java.io.File(dir, "data.xp3");
            if (data.isFile()) return data;
            for (java.io.File c : children) {
                if (c.isDirectory()) {
                    java.io.File f = krFindXp3Pass(c, depth - 1, true);
                    if (f != null) return f;
                }
            }
            return null;
        }
        for (java.io.File c : children) {
            if (c.isFile() && c.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".xp3")) return c;
        }
        for (java.io.File c : children) {
            if (c.isDirectory()) {
                java.io.File f = krFindXp3Pass(c, depth - 1, false);
                if (f != null) return f;
            }
        }
        return null;
    }

    private static final String[] ONS_SCRIPTS = {
            "nscript.dat", "0.txt", "00.txt", "nscr_sec.dat", "onscript.nt2", "onscript.nt3"
    };

    private boolean krHasOnsScript(java.io.File dir) {
        if (dir == null || !dir.isDirectory()) return false;
        java.io.File[] kids = dir.listFiles();
        if (kids == null) return false;
        for (java.io.File c : kids) {
            if (c == null || !c.isFile()) continue;
            String n = c.getName().toLowerCase(java.util.Locale.ROOT);
            for (String s : ONS_SCRIPTS) if (s.equals(n)) return true;
        }
        return false;
    }

    private java.io.File krFindOnsDir(java.io.File dir, int depth) {
        if (dir == null || !dir.isDirectory() || depth < 0) return null;
        if (krHasOnsScript(dir)) return dir;
        if (depth == 0) return null;
        java.io.File[] kids = dir.listFiles();
        if (kids == null) return null;
        for (java.io.File c : kids) {
            if (c != null && c.isDirectory()) {
                java.io.File f = krFindOnsDir(c, depth - 1);
                if (f != null) return f;
            }
        }
        return null;
    }

    private String krEngineOf(java.io.File dir) {
        if (dir == null || !dir.isDirectory()) return "kr";
        if (krFindXp3(dir, 0) != null) return "kr";
        if (krHasOnsScript(dir)) return "ons";
        return krFindOnsDir(dir, 3) != null ? "ons" : "kr";
    }

    private boolean krOnsAvailable() {
        try {
            Class.forName("com.yuri.onscripter.ONScripter");
            return true;
        } catch (Throwable e) { return false; }
    }

    private java.io.File krSaveDir(java.io.File gameDir, String id) {
        java.io.File base = new java.io.File(krRoot(), "save");
        java.io.File d = new java.io.File(base, krSafeName(id));
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private String krSafeName(String s) {
        s = (s == null ? "" : s).trim();
        if (s.isEmpty()) s = "KR游戏";
        s = s.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_");
        if (s.length() > 60) s = s.substring(0, 60);
        return s.isEmpty() ? "KR游戏" : s;
    }

    private void krCopyTree(androidx.documentfile.provider.DocumentFile src, java.io.File dst, long[] stats, long[] lastEmit) throws Exception {
        if (src == null) return;
        if (!dst.exists() && !dst.mkdirs()) throw new Exception("无法创建目录：" + dst.getAbsolutePath());
        androidx.documentfile.provider.DocumentFile[] children = src.listFiles();
        if (children == null) return;
        byte[] buf = new byte[64 * 1024];
        for (androidx.documentfile.provider.DocumentFile c : children) {
            if (c == null) continue;
            String name = c.getName();
            if (name == null || name.isEmpty() || ".".equals(name) || "..".equals(name)) continue;
            if (c.isDirectory()) {
                krCopyTree(c, new java.io.File(dst, name), stats, lastEmit);
            } else {
                java.io.InputStream in = null;
                java.io.OutputStream out = null;
                try {
                    in = getContext().getContentResolver().openInputStream(c.getUri());
                    if (in == null) continue;
                    out = new java.io.FileOutputStream(new java.io.File(dst, name));
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        stats[0] += n;
                        long now = System.currentTimeMillis();
                        if (now - lastEmit[0] > 600) {
                            lastEmit[0] = now;
                            krNotify("copy", -1, "正在复制游戏文件… 已复制 " + String.format(java.util.Locale.ROOT, "%.1f", stats[0] / 1048576.0) + " MB");
                        }
                    }
                    out.flush();
                } finally {
                    try { if (in != null) in.close(); } catch (Throwable ignored) {}
                    try { if (out != null) out.close(); } catch (Throwable ignored) {}
                }
            }
        }
    }

    private void krDelete(java.io.File f) {
        if (f == null || !f.exists()) return;
        java.io.File[] kids = f.listFiles();
        if (kids != null) for (java.io.File k : kids) krDelete(k);
        f.delete();
    }

    private boolean krEngineAvailable() {
        if (Build.VERSION.SDK_INT < 29) return false;
        boolean abiOk = false;
        String[] abis = Build.SUPPORTED_ABIS;
        if (abis != null) for (String a : abis) if ("arm64-v8a".equals(a) || "armeabi-v7a".equals(a)) { abiOk = true; break; }
        if (!abiOk) return false;
        try {
            Class.forName("org.tvp.kirikiri2.KR2Activity", false, ScreenLingoPlugin.class.getClassLoader());
            return true;
        } catch (Throwable e) { return false; }
    }

    private String krNameOf(java.io.File dir) {
        try {
            java.io.File nf = new java.io.File(dir, ".krname");
            if (nf.isFile()) {
                byte[] b = java.nio.file.Files.readAllBytes(nf.toPath());
                String s = new String(b, java.nio.charset.StandardCharsets.UTF_8).trim();
                if (!s.isEmpty()) return s;
            }
        } catch (Throwable ignored) {}
        return dir.getName();
    }

    private java.io.File krStoreFile() { return new java.io.File(krRoot(), "games.json"); }

    private org.json.JSONArray krLoadStore() {
        try {
            java.io.File f = krStoreFile();
            if (f.isFile()) {
                String s = new String(java.nio.file.Files.readAllBytes(f.toPath()), java.nio.charset.StandardCharsets.UTF_8);
                org.json.JSONArray arr = new org.json.JSONArray(s);
                if (arr != null) return arr;
            }
        } catch (Throwable ignored) {}
        return new org.json.JSONArray();
    }

    private void krSaveStore(org.json.JSONArray arr) {
        try {
            java.io.FileOutputStream out = new java.io.FileOutputStream(krStoreFile());
            out.write(arr.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
            out.flush();
            out.close();
        } catch (Throwable ignored) {}
    }

    private org.json.JSONObject krStoreEntry(String id) {
        org.json.JSONArray arr = krLoadStore();
        for (int i = 0; i < arr.length(); i++) {
            try {
                org.json.JSONObject o = arr.optJSONObject(i);
                if (o != null && id.equals(o.optString("id", ""))) return o;
            } catch (Throwable ignored) {}
        }
        return null;
    }

    private java.io.File krDirForId(String id) {
        try {
            org.json.JSONObject o = krStoreEntry(id);
            if (o != null) {
                String p = o.optString("path", "");
                if (!p.isEmpty()) return new java.io.File(p);
            }
        } catch (Throwable ignored) {}
        return new java.io.File(krRoot(), id);
    }

    private String krNameForId(String id) {
        try {
            org.json.JSONObject o = krStoreEntry(id);
            if (o != null) {
                String n = o.optString("name", "");
                if (!n.isEmpty()) return n;
            }
        } catch (Throwable ignored) {}
        return krNameOf(krDirForId(id));
    }

    private void krStorePut(String id, String name, java.io.File dir, java.io.File xp3, String engine) {
        org.json.JSONArray arr = krLoadStore();
        org.json.JSONArray out = new org.json.JSONArray();
        for (int i = 0; i < arr.length(); i++) {
            try {
                org.json.JSONObject o = arr.optJSONObject(i);
                if (o != null && !id.equals(o.optString("id", ""))) out.put(o);
            } catch (Throwable ignored) {}
        }
        try {
            org.json.JSONObject o = new org.json.JSONObject();
            o.put("id", id);
            o.put("name", name);
            o.put("path", dir.getAbsolutePath());
            o.put("xp3", xp3 == null ? "" : xp3.getAbsolutePath());
            o.put("engine", engine == null || engine.isEmpty() ? "kr" : engine);
            out.put(o);
        } catch (Throwable ignored) {}
        krSaveStore(out);
    }

    private java.io.File winRoot() {
        java.io.File d = new java.io.File(krRoot(), "win");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private java.io.File winStoreFile() { return new java.io.File(krRoot(), "win-games.json"); }

    private java.io.File winFindExe(java.io.File dir, int depth) {
        if (dir == null || !dir.isDirectory() || depth < 0) return null;
        java.io.File[] kids = dir.listFiles();
        if (kids == null) return null;
        java.io.File best = null;
        long bestSize = -1;
        for (java.io.File c : kids) {
            if (c == null || !c.isFile()) continue;
            String n = c.getName().toLowerCase(java.util.Locale.ROOT);
            if (!n.endsWith(".exe")) continue;
            if (n.contains("unins") || n.contains("setup") || n.contains("install") || n.contains("crash") || n.contains("config") || n.contains("redist")) continue;
            if (c.length() > bestSize) { best = c; bestSize = c.length(); }
        }
        if (best != null) return best;
        if (depth == 0) return null;
        for (java.io.File c : kids) {
            if (c != null && c.isDirectory()) {
                java.io.File f = winFindExe(c, depth - 1);
                if (f != null) return f;
            }
        }
        return null;
    }

    private void winStorePut(String id, String name, java.io.File exe) {
        org.json.JSONArray arr = winLoad();
        org.json.JSONArray out = new org.json.JSONArray();
        for (int i = 0; i < arr.length(); i++) {
            try {
                org.json.JSONObject o = arr.optJSONObject(i);
                if (o != null && !id.equals(o.optString("id", ""))) out.put(o);
            } catch (Throwable ignored) {}
        }
        try {
            org.json.JSONObject o = new org.json.JSONObject();
            o.put("id", id);
            o.put("name", name);
            o.put("path", exe.getAbsolutePath());
            o.put("dir", exe.getParentFile() == null ? "" : exe.getParentFile().getAbsolutePath());
            o.put("exe", exe.getName());
            out.put(o);
        } catch (Throwable ignored) {}
        winSave(out);
    }

    private org.json.JSONArray winLoad() {
        try {
            if (winStoreFile().isFile()) {
                String s = new String(java.nio.file.Files.readAllBytes(winStoreFile().toPath()), java.nio.charset.StandardCharsets.UTF_8);
                return new org.json.JSONArray(s);
            }
        } catch (Throwable ignored) {}
        return new org.json.JSONArray();
    }

    private void winSave(org.json.JSONArray arr) {
        try {
            java.io.FileOutputStream out = new java.io.FileOutputStream(winStoreFile());
            out.write(arr.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
            out.flush();
            out.close();
        } catch (Throwable ignored) {}
    }

    private boolean winPkgInstalled(String pkg) {
        try {
            getContext().getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (Throwable e) { return false; }
    }

    private boolean winActivityExists(String pkg, String cls) {
        try {
            Intent i = new Intent();
            i.setClassName(pkg, cls);
            return i.resolveActivity(getContext().getPackageManager()) != null;
        } catch (Throwable e) { return false; }
    }

    private static volatile boolean winSetupCancelled = false;

    // Winlator 运行时源码在 app 模块（namespace com.winlator），插件模块用反射调用
    private void winNotify(String stage, String text) {
        try {
            JSObject d = new JSObject();
            d.put("stage", stage);
            d.put("text", text);
            notifyListeners("winSetup", d);
        } catch (Throwable ignored) {}
    }

    @PluginMethod
    public void winCancelSetup(PluginCall call) {
        winSetupCancelled = true;
        try {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable ignored) {}
    }

    private void winInstallRootfs() throws Exception {
        java.io.File rootDir = null;
        try {
            Class<?> rfsCls = Class.forName("com.winlator.xenvironment.RootFS");
            Object rfs = rfsCls.getMethod("find", Context.class).invoke(null, getContext());
            rootDir = (java.io.File) rfsCls.getMethod("getRootDir").invoke(rfs);
            Class<?> tc = Class.forName("com.winlator.core.TarCompressorUtils");
            Class<?> typeCls = Class.forName("com.winlator.core.TarCompressorUtils$Type");
            Object zstd = null;
            for (Object v : typeCls.getEnumConstants()) {
                if ("ZSTD".equals(String.valueOf(v))) { zstd = v; break; }
            }
            if (zstd == null) throw new Exception("找不到 ZSTD 类型");
            final Class<?> listenerCls = Class.forName("com.winlator.core.TarCompressorUtils$OnExtractFileListener");
            final long[] doneBytes = new long[]{0};
            final long[] lastEmit = new long[]{0};
            Object listener = java.lang.reflect.Proxy.newProxyInstance(
                    listenerCls.getClassLoader(), new Class[]{listenerCls},
                    (proxy, method, args) -> {
                        if ("onExtractFile".equals(method.getName()) && args != null && args.length >= 2) {
                            if (winSetupCancelled) throw new RuntimeException("SETUP_CANCELLED");
                            long sz = args[1] instanceof Number ? ((Number) args[1]).longValue() : 0L;
                            doneBytes[0] += Math.max(0L, sz);
                            long now = System.currentTimeMillis();
                            if (now - lastEmit[0] > 500) {
                                lastEmit[0] = now;
                                String cur = args[0] instanceof java.io.File ? ((java.io.File) args[0]).getName() : "";
                                winNotify("install", "正在解压 Windows 运行环境… 已解压 " + (doneBytes[0] / 1048576L) + "MB" + (cur.isEmpty() ? "" : " · " + cur) + "（可点取消）");
                            }
                            return args[0];
                        }
                        return null;
                    });
            java.lang.reflect.Method extract = tc.getMethod("extract", typeCls, Context.class, String.class, java.io.File.class, listenerCls);
            boolean ok = Boolean.TRUE.equals(extract.invoke(null, zstd, getContext(), "rootfs.tzst", rootDir, listener));
            if (winSetupCancelled) throw new Exception("已取消初始化 Windows 运行环境");
            if (!ok) throw new Exception("rootfs 解压失败（可能空间不足）");
            Class<?> ri = Class.forName("com.winlator.xenvironment.RootFSInstaller");
            Object ver = ri.getField("LATEST_VERSION").get(null);
            int version = ((Number) ver).intValue();
            rfsCls.getMethod("createRFSVersionFile", int.class).invoke(rfs, version);
        } catch (Throwable e) {
            Throwable c = e.getCause() == null ? e : e.getCause();
            if (winSetupCancelled || "SETUP_CANCELLED".equals(c.getMessage()) || (c.getMessage() != null && c.getMessage().contains("SETUP_CANCELLED"))) {
                if (rootDir != null) { try { krDelete(rootDir); } catch (Throwable ignored) {} }
                throw new Exception("已取消初始化 Windows 运行环境");
            }
            throw new Exception("初始化 Windows 运行环境失败：" + (c.getMessage() == null ? "未知错误" : c.getMessage()));
        }
    }

    private int winCreateDefaultContainer() throws Exception {
        try {
            Class<?> cmCls = Class.forName("com.winlator.container.ContainerManager");
            Object cm = cmCls.getConstructor(Context.class).newInstance(getContext());
            java.lang.reflect.Method create = cmCls.getDeclaredMethod("createContainer", org.json.JSONObject.class);
            create.setAccessible(true);
            org.json.JSONObject data = new org.json.JSONObject();
            data.put("name", "Windows");
            Object c = create.invoke(cm, data);
            if (c == null) throw new Exception("createContainer 返回空");
            java.lang.reflect.Field idField = c.getClass().getField("id");
            return idField.getInt(c);
        } catch (Throwable e) {
            Throwable c = e.getCause() == null ? e : e.getCause();
            throw new Exception("创建 Windows 容器失败：" + (c.getMessage() == null ? "未知错误" : c.getMessage()));
        }
    }

    private int winEnsureRuntime() throws Exception {
        winSetupCancelled = false;
        if (!winRuntimeValid()) {
            winNotify("install", "首次初始化 Windows 运行环境，正在解压 rootfs，可能需要几分钟…");
            winInstallRootfs();
        }
        if (winSetupCancelled) throw new Exception("已取消初始化 Windows 运行环境");
        int cid = winFirstContainerId();
        if (cid < 0) {
            winNotify("container", "正在创建 Windows 默认容器…");
            cid = winCreateDefaultContainer();
        }
        if (winSetupCancelled) throw new Exception("已取消初始化 Windows 运行环境");
        if (!winRuntimeValid() || cid < 0) throw new Exception("Windows 运行环境初始化不完整");
        return cid;
    }

    private boolean winRuntimeValid() {
        try {
            Class<?> cls = Class.forName("com.winlator.xenvironment.RootFS");
            Object fs = cls.getMethod("find", Context.class).invoke(null, getContext());
            if (fs == null) return false;
            Object ok = cls.getMethod("isValid").invoke(fs);
            return Boolean.TRUE.equals(ok);
        } catch (Throwable e) { return false; }
    }

    private int winFirstContainerId() {
        try {
            Class<?> cmCls = Class.forName("com.winlator.container.ContainerManager");
            Object cm = cmCls.getConstructor(Context.class).newInstance(getContext());
            Object listObj = cmCls.getMethod("getContainers").invoke(cm);
            if (!(listObj instanceof java.util.List)) return -1;
            java.util.List<?> list = (java.util.List<?>) listObj;
            if (list.isEmpty()) return -1;
            Object c = list.get(0);
            java.lang.reflect.Field idField = c.getClass().getField("id");
            return idField.getInt(c);
        } catch (Throwable e) { return -1; }
    }

    private void winOpenManager() throws Exception {
        Intent i = new Intent();
        i.setClassName(getContext().getPackageName(), "com.winlator.MainActivity");
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
    }

    private String winOpenInstalledApp() {
        String[] pkgs = {"com.winlator", "com.winlator.cmod", "com.xiaoji.gamehub"};
        for (String pkg : pkgs) {
            try {
                Intent li = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
                if (li != null) {
                    li.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(li);
                    return pkg;
                }
            } catch (Throwable ignored) {}
        }
        return "";
    }

    private String krDisplayNameOf(java.io.File dir) {
        String name = krNameOf(dir);
        return name == null || name.trim().isEmpty() ? dir.getName() : name.trim();
    }

    private void krNotify(String stage, int percent, String text) {
        try {
            JSObject d = new JSObject();
            d.put("stage", stage);
            d.put("percent", percent);
            d.put("text", text);
            notifyListeners("krImport", d);
        } catch (Throwable ignored) {}
    }

    private static final java.util.Map<String, double[]> KR_RATE =
            new java.util.concurrent.ConcurrentHashMap<>();

    /** 根据本轮进度采样算解压速度/预计剩余（bytes 优先，没总字节就用文件个数近似） */
    private String krRateText(String key, long bytesDone, long bytesTotal, int done, int total) {
        long now = System.currentTimeMillis();
        boolean useBytes = bytesTotal > 0;
        boolean useCount = !useBytes && total > 0;
        if (!useBytes && !useCount) return "";
        double[] r = KR_RATE.get(key);
        double value = useBytes ? Math.max(0, bytesDone) : Math.max(0, done);
        double limit = useBytes ? (double) bytesTotal : (double) total;
        if (r == null) {
            r = new double[]{now, value, 0};
            KR_RATE.put(key, r);
            return "";
        }
        double dt = (now - r[0]) / 1000.0;
        if (dt >= 0.2 && value >= r[1]) {
            double inst = (value - r[1]) / dt;
            if (inst > 0) r[2] = r[2] > 0 ? r[2] * 0.65 + inst * 0.35 : inst;
        }
        r[0] = now;
        r[1] = value;
        if (r[2] <= 0 || value >= limit) return "";
        long sec = Math.max(1, Math.round((limit - value) / r[2]));
        return " · 预计剩余 " + fmtEtaSec(sec);
    }

    private void krResolveUi(PluginCall call, JSObject ret) {
        try {
            Activity act = getActivity();
            if (act != null) act.runOnUiThread(() -> { try { call.resolve(ret); } catch (Throwable ignored) {} });
            else call.resolve(ret);
        } catch (Throwable e) { try { call.resolve(ret); } catch (Throwable ignored) {} }
    }

    private void krRejectUi(PluginCall call, String msg) {
        try {
            Activity act = getActivity();
            if (act != null) act.runOnUiThread(() -> { try { call.reject(msg); } catch (Throwable ignored) {} });
            else call.reject(msg);
        } catch (Throwable e) { try { call.reject(msg); } catch (Throwable ignored) {} }
    }

    private boolean krHasXp3Direct(androidx.documentfile.provider.DocumentFile dir) {
        if (dir == null) return false;
        androidx.documentfile.provider.DocumentFile[] kids = dir.listFiles();
        if (kids == null) return false;
        for (androidx.documentfile.provider.DocumentFile c : kids) {
            if (c == null || c.isDirectory()) continue;
            String n = c.getName();
            if (n != null && n.toLowerCase(java.util.Locale.ROOT).endsWith(".xp3")) return true;
        }
        return false;
    }

    @PluginMethod
    public void krList(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("available", krEngineAvailable());
        ret.put("onsAvailable", krOnsAvailable());
        ret.put("dir", krRoot().getAbsolutePath());
        com.getcapacitor.JSArray arr = new com.getcapacitor.JSArray();
        try {
            java.util.Set<String> added = new java.util.HashSet<>();
            // 1) 用户导入的原路径（文件夹不复制）
            org.json.JSONArray store = krLoadStore();
            for (int i = 0; i < store.length(); i++) {
                org.json.JSONObject g = store.optJSONObject(i);
                if (g == null) continue;
                String id = g.optString("id", "");
                String p = g.optString("path", "");
                if (id.isEmpty() || p.isEmpty()) continue;
                java.io.File d = new java.io.File(p);
                String engine = g.optString("engine", "");
                java.io.File xp3 = null;
                String storedXp3 = g.optString("xp3", "");
                if (!storedXp3.isEmpty()) {
                    java.io.File sx = new java.io.File(storedXp3);
                    if (sx.isFile()) xp3 = sx;
                }
                if (xp3 == null) xp3 = krFindXp3(d, 4);
                java.io.File onsDir = krFindOnsDir(d, 4);
                if (engine.isEmpty()) engine = xp3 != null ? "kr" : (onsDir != null ? "ons" : "kr");
                if ("ons".equals(engine)) {
                    if (onsDir == null) continue;
                    d = onsDir;
                } else {
                    if (xp3 == null) continue;
                }
                JSObject o = new JSObject();
                o.put("id", id);
                o.put("name", g.optString("name", krNameOf(d)));
                o.put("path", d.getAbsolutePath());
                o.put("xp3", xp3 == null ? "" : xp3.getAbsolutePath());
                o.put("engine", engine);
                o.put("enc", g.optString("enc", "sjis"));
                arr.put(o);
                added.add(id);
            }
            // 2) 旧版复制到 kr/<id> 的文件夹
            java.io.File[] dirs = krRoot().listFiles();
            if (dirs != null) {
                for (java.io.File d : dirs) {
                    if (!d.isDirectory() || d.getName().startsWith(".") || added.contains(d.getName())) continue;
                    java.io.File xp3 = krFindXp3(d, 4);
                    java.io.File onsDir = xp3 == null ? krFindOnsDir(d, 4) : null;
                    if (xp3 == null && onsDir == null) continue;
                    java.io.File realDir = onsDir != null ? onsDir : d;
                    JSObject o = new JSObject();
                    o.put("id", d.getName());
                    o.put("name", krNameOf(realDir));
                    o.put("path", realDir.getAbsolutePath());
                    o.put("xp3", xp3 == null ? "" : xp3.getAbsolutePath());
                    o.put("engine", xp3 != null ? "kr" : "ons");
                    o.put("enc", "sjis");
                    arr.put(o);
                }
            }
        } catch (Throwable e) {
            call.reject("读取游戏列表失败：" + e.getMessage());
            return;
        }
        ret.put("games", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void pickKrGame(PluginCall call) {
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            startActivityForResult(call, intent, "krFolderPicked");
        } catch (Throwable e) {
            call.reject("打不开文件夹选择器：" + e.getMessage());
        }
    }

    @ActivityCallback
    private void krFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK
                || result.getData() == null || result.getData().getData() == null) {
            call.reject("没有选择游戏文件夹");
            return;
        }
        final Uri treeUri = result.getData().getData();
        try {
            int flags = result.getData().getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION;
            getContext().getContentResolver().takePersistableUriPermission(treeUri, flags);
        } catch (Throwable ignored) {}
        final String display;
        try {
            androidx.documentfile.provider.DocumentFile tree = androidx.documentfile.provider.DocumentFile.fromTreeUri(getContext(), treeUri);
            String n = tree == null ? null : tree.getName();
            display = (n == null || n.trim().isEmpty()) ? "KR游戏" : n.trim();
        } catch (Throwable e) {
            call.reject("读取文件夹失败：" + e.getMessage());
            return;
        }
        final String id = krSafeName(display) + "_" + System.currentTimeMillis();
        final java.io.File dest = new java.io.File(krRoot(), id);
        new Thread(() -> {
            try {
                androidx.documentfile.provider.DocumentFile tree = androidx.documentfile.provider.DocumentFile.fromTreeUri(getContext(), treeUri);
                if (tree == null) throw new Exception("无法读取选中的文件夹");
                krNotify("check", 0, "正在检查游戏文件夹…");
                androidx.documentfile.provider.DocumentFile gameRoot = tree;
                if (!krHasXp3Direct(tree)) {
                    // 允许用户选了上一级：如果里面只有一个子文件夹直接包含 xp3，就复制那个子文件夹
                    androidx.documentfile.provider.DocumentFile found = null;
                    int gameDirs = 0;
                    androidx.documentfile.provider.DocumentFile[] kids = tree.listFiles();
                    if (kids != null) {
                        for (androidx.documentfile.provider.DocumentFile c : kids) {
                            if (c != null && c.isDirectory() && krHasXp3Direct(c)) { found = c; gameDirs++; }
                        }
                    }
                    if (found == null) throw new Exception("没找到 data.xp3 / *.xp3，请选择 KR 游戏根目录（含 data.xp3 的那一层）");
                    if (gameDirs > 1) throw new Exception("这个文件夹里有多款 KR 游戏，请选择其中一款的文件夹");
                    gameRoot = found;
                }
                krNotify("copy", 0, "正在复制游戏文件…");
                long[] stats = new long[]{0};
                long[] lastEmit = new long[]{0};
                krCopyTree(gameRoot, dest, stats, lastEmit);
                krNotify("find", 90, "复制完成，正在识别 data.xp3…");
                java.io.File xp3 = krFindXp3(dest, 3);
                if (xp3 == null) {
                    krDelete(dest);
                    throw new Exception("文件夹里没有找到 data.xp3 或 .xp3 文件，不是 KR 游戏目录");
                }
                try {
                    java.io.FileOutputStream nf = new java.io.FileOutputStream(new java.io.File(dest, ".krname"));
                    nf.write(display.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                    nf.close();
                } catch (Throwable ignored) {}
                krNotify("done", 100, "导入完成");
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("id", id);
                ret.put("name", display);
                ret.put("path", dest.getAbsolutePath());
                ret.put("xp3", xp3.getAbsolutePath());
                krResolveUi(call, ret);
            } catch (Throwable e) {
                krDelete(dest);
                krRejectUi(call, "导入失败：" + (e.getMessage() == null ? "复制游戏失败" : e.getMessage()));
            }
        }, "sz-kr-import").start();
    }

    private String krXmlEscape(String s) {
        return String.valueOf(s == null ? "" : s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&apos;");
    }

    private void krWriteRecent(java.io.File xp3) throws Exception {
        String xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<RecentPathList>\n    <Item Path=\"" + krXmlEscape(xp3.getAbsolutePath()) + "\"/>\n</RecentPathList>\n";
        java.io.File base = new java.io.File(getContext().getFilesDir(), ".preference");
        if (!base.exists()) base.mkdirs();
        java.io.FileOutputStream out = new java.io.FileOutputStream(new java.io.File(base, "recentpath.xml"));
        out.write(xml.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        out.flush();
        out.close();
        java.io.File ext = getContext().getExternalFilesDir(null);
        if (ext != null) {
            java.io.File b2 = new java.io.File(ext, ".preference");
            if (!b2.exists()) b2.mkdirs();
            java.io.FileOutputStream o2 = new java.io.FileOutputStream(new java.io.File(b2, "recentpath.xml"));
            o2.write(xml.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            o2.flush();
            o2.close();
        }
    }

    @PluginMethod
    public void krLaunch(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || id.isEmpty()) { call.reject("缺少游戏 id"); return; }
        try {
            java.io.File dir = krDirForId(id);
            org.json.JSONObject ent0 = krStoreEntry(id);
            String storedEngine = ent0 == null ? "" : ent0.optString("engine", "");
            String storedXp3 = ent0 == null ? "" : ent0.optString("xp3", "");
            java.io.File gameDir = krFindOnsDir(dir, 3);
            java.io.File xp3 = null;
            if (!storedXp3.isEmpty()) {
                java.io.File sx = new java.io.File(storedXp3);
                if (sx.isFile()) xp3 = sx;
            }
            if (xp3 == null) xp3 = krFindXp3(dir, 6);
            boolean wantOns = "ons".equals(storedEngine) || (!"kr".equals(storedEngine) && gameDir != null && xp3 == null);
            if (wantOns && gameDir != null) {
                if (!krOnsAvailable()) { call.reject("当前安装包不含 ONS 引擎"); return; }
                java.util.ArrayList<String> args = new java.util.ArrayList<>();
                args.add("--root"); args.add(gameDir.getAbsolutePath());
                java.io.File font = new java.io.File(gameDir, "default.ttf");
                if (font.isFile()) { args.add("--font"); args.add(font.getAbsolutePath()); }
                java.io.File sd = krSaveDir(gameDir, id);
                args.add("--save-dir"); args.add(sd.getAbsolutePath());
                String enc = "sjis";
                try {
                    org.json.JSONObject ent = krStoreEntry(id);
                    if (ent != null) enc = ent.optString("enc", "sjis");
                } catch (Throwable ignored) {}
                if (!"gbk".equals(enc) && !"sjis".equals(enc) && !"utf8".equals(enc)) enc = "sjis";
                args.add("--enc:" + enc);
                args.add("--fullscreen2");
                args.add("--no-video");
                Intent intent = new Intent();
                intent.setClassName(getContext().getPackageName(), "com.yuri.onscripter.ONScripter");
                intent.putStringArrayListExtra("gameargs", args);
                intent.putExtra("ignorecutout", true);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("engine", "ons");
                ret.put("path", gameDir.getAbsolutePath());
                call.resolve(ret);
                return;
            }
            if (!krEngineAvailable()) {
                call.reject("当前手机/系统不支持内置 KR 引擎（需要 Android 10+ 和 arm64/armv7）");
                return;
            }
            if (xp3 == null) { call.reject("找不到 data.xp3、.xp3 或 ONS 脚本文件"); return; }
            krWriteRecent(xp3);
            Intent intent = new Intent();
            intent.setClassName(getContext().getPackageName(), "org.tvp.kirikiri2.KR2Activity");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("engine", "kr");
            ret.put("xp3", xp3.getAbsolutePath());
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("启动失败：" + (e.getMessage() == null ? "引擎启动失败" : e.getMessage()));
        }
    }

    // 已识别的游戏手动更换启动文件（.xp3 / ONS 脚本 / .exe），按文件类型切换引擎
    @PluginMethod
    public void krSetEntry(PluginCall call) {
        String id = call.getString("id", "");
        String path = call.getString("path", "");
        if (id == null || id.isEmpty() || path == null || path.isEmpty()) { call.reject("缺少游戏 id 或启动文件路径"); return; }
        try {
            java.io.File f = new java.io.File(path);
            if (!f.isFile()) throw new Exception("启动文件不存在：" + path);
            String name = krNameForId(id);
            if (name == null || name.isEmpty()) {
                String nm = f.getName();
                int dot = nm.lastIndexOf('.');
                name = dot > 0 ? nm.substring(0, dot) : nm;
            }
            String ext = f.getName().toLowerCase(java.util.Locale.ROOT);
            // 先从两个列表移除旧记录
            org.json.JSONArray krArr = krLoadStore();
            org.json.JSONArray krOut = new org.json.JSONArray();
            for (int i = 0; i < krArr.length(); i++) {
                try {
                    org.json.JSONObject o = krArr.optJSONObject(i);
                    if (o != null && !id.equals(o.optString("id", ""))) krOut.put(o);
                } catch (Throwable ignored) {}
            }
            krSaveStore(krOut);
            org.json.JSONArray winArr = winLoad();
            org.json.JSONArray winOut = new org.json.JSONArray();
            for (int i = 0; i < winArr.length(); i++) {
                try {
                    org.json.JSONObject o = winArr.optJSONObject(i);
                    if (o != null && !id.equals(o.optString("id", ""))) winOut.put(o);
                } catch (Throwable ignored) {}
            }
            winSave(winOut);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("id", id);
            ret.put("name", name);
            if (ext.endsWith(".exe") || ext.endsWith(".bat")) {
                winStorePut(id, name, f);
                ret.put("engine", "win");
                ret.put("path", f.getAbsolutePath());
                ret.put("xp3", "");
            } else if (ext.endsWith(".xp3")) {
                java.io.File gd = f.getParentFile();
                krStorePut(id, name, gd, f, "kr");
                ret.put("engine", "kr");
                ret.put("path", gd.getAbsolutePath());
                ret.put("xp3", f.getAbsolutePath());
            } else {
                java.io.File gd = f.getParentFile();
                krStorePut(id, name, gd, null, "ons");
                ret.put("engine", "ons");
                ret.put("path", gd.getAbsolutePath());
                ret.put("xp3", "");
            }
            ret.put("message", "启动文件已更换");
            krResolveUi(call, ret);
        } catch (Throwable e) {
            call.reject("更换启动文件失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    @PluginMethod
    public void krSetOnsEnc(PluginCall call) {
        String id = call.getString("id", "");
        String enc = call.getString("enc", "sjis");
        if (id == null || id.isEmpty()) { call.reject("缺少游戏 id"); return; }
        if (!"gbk".equals(enc) && !"sjis".equals(enc) && !"utf8".equals(enc)) enc = "sjis";
        try {
            org.json.JSONArray arr = krLoadStore();
            boolean found = false;
            for (int i = 0; i < arr.length(); i++) {
                org.json.JSONObject o = arr.optJSONObject(i);
                if (o != null && id.equals(o.optString("id", ""))) { o.put("enc", enc); found = true; }
            }
            if (found) krSaveStore(arr);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("enc", enc);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("保存编码失败：" + e.getMessage());
        }
    }

    @PluginMethod
    public void krRemove(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || id.isEmpty()) { call.reject("缺少游戏 id"); return; }
        try {
            java.io.File dir = krDirForId(id);
            // 从列表里移除
            org.json.JSONArray arr = krLoadStore();
            org.json.JSONArray out = new org.json.JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                try {
                    org.json.JSONObject o = arr.optJSONObject(i);
                    if (o != null && !id.equals(o.optString("id", ""))) out.put(o);
                } catch (Throwable ignored) {}
            }
            krSaveStore(out);
            // 只删穗织工坊自己目录里的副本；用户原来的文件夹不删
            String rootPath = krRoot().getAbsolutePath() + java.io.File.separator;
            if (dir.getAbsolutePath().startsWith(rootPath) && dir.exists()) krDelete(dir);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("删除失败：" + e.getMessage());
        }
    }

    private android.graphics.Bitmap krDecodeIcon(String data) {
        if (data == null || data.isEmpty()) return null;
        try {
            int comma = data.indexOf(',');
            String b64 = comma >= 0 ? data.substring(comma + 1) : data;
            byte[] bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
            android.graphics.BitmapFactory.Options o = new android.graphics.BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
            if (o.outWidth <= 0 || o.outHeight <= 0) return null;
            int sample = 1;
            while (o.outWidth / sample > 512 || o.outHeight / sample > 512) sample *= 2;
            o.inJustDecodeBounds = false;
            o.inSampleSize = sample;
            android.graphics.Bitmap b = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
            if (b == null) return null;
            int side = Math.min(b.getWidth(), b.getHeight());
            android.graphics.Bitmap sq = android.graphics.Bitmap.createBitmap(b, (b.getWidth() - side) / 2, (b.getHeight() - side) / 2, side, side);
            android.graphics.Bitmap out = android.graphics.Bitmap.createScaledBitmap(sq, 192, 192, true);
            if (sq != b) b.recycle();
            if (out != sq) sq.recycle();
            return out;
        } catch (Throwable e) { return null; }
    }

    @PluginMethod
    public void krShortcut(PluginCall call) {
        if (Build.VERSION.SDK_INT < 26) {
            call.reject("当前系统不支持桌面快捷方式（需要 Android 8+）");
            return;
        }
        String id = call.getString("id", "");
        if (id == null || id.isEmpty()) { call.reject("缺少游戏 id"); return; }
        try {
            java.io.File dir = krDirForId(id);
            java.io.File xp3 = krFindXp3(dir, 4);
            java.io.File onsDir = xp3 == null ? krFindOnsDir(dir, 3) : null;
            if (xp3 == null && onsDir == null) { call.reject("找不到这个游戏"); return; }
            android.content.pm.ShortcutManager sm = (android.content.pm.ShortcutManager)
                    getContext().getSystemService(Context.SHORTCUT_SERVICE);
            if (sm == null || !sm.isRequestPinShortcutSupported()) {
                call.reject("这个桌面不支持创建快捷方式");
                return;
            }
            String name = krNameForId(id);
            String shortName = name.length() > 10 ? name.substring(0, 10) : name;
            Intent intent = new Intent(getContext(), KrShortcutActivity.class);
            intent.setAction(Intent.ACTION_VIEW);
            intent.putExtra("id", id);
            android.graphics.Bitmap iconBmp = krDecodeIcon(call.getString("icon", ""));
            android.graphics.drawable.Icon icon = iconBmp != null
                    ? android.graphics.drawable.Icon.createWithBitmap(iconBmp)
                    : android.graphics.drawable.Icon.createWithResource(getContext(), getContext().getApplicationInfo().icon);
            android.content.pm.ShortcutInfo info = new android.content.pm.ShortcutInfo.Builder(getContext(), "kr_" + id)
                    .setShortLabel(shortName)
                    .setLongLabel(name)
                    .setIcon(icon)
                    .setIntent(intent)
                    .build();
            boolean requested = sm.requestPinShortcut(info, null);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("requested", requested);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("创建快捷方式失败：" + (e.getMessage() == null ? "系统不允许" : e.getMessage()));
        }
    }

    @PluginMethod
    public void pickKrArchive(PluginCall call) {
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                    "application/zip", "application/x-zip-compressed", "application/x-rar-compressed",
                    "application/vnd.rar", "application/x-7z-compressed", "application/octet-stream"
            });
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(call, intent, "krArchivePicked");
        } catch (Throwable e) {
            call.reject("打不开文件选择器：" + e.getMessage());
        }
    }

    private String krUriName(Uri uri) {
        try {
            android.database.Cursor c = getContext().getContentResolver().query(uri,
                    new String[]{android.provider.OpenableColumns.DISPLAY_NAME}, null, null, null);
            if (c != null) {
                try {
                    if (c.moveToFirst()) {
                        String s = c.getString(0);
                        if (s != null && !s.trim().isEmpty()) return s.trim();
                    }
                } finally { c.close(); }
            }
        } catch (Throwable ignored) {}
        String last = uri == null ? null : uri.getLastPathSegment();
        return last == null ? "游戏压缩包.zip" : last;
    }

    private long krUriSize(Uri uri) {
        try {
            android.database.Cursor c = getContext().getContentResolver().query(uri,
                    new String[]{android.provider.OpenableColumns.SIZE}, null, null, null);
            if (c != null) {
                try { if (c.moveToFirst() && !c.isNull(0)) return c.getLong(0); } finally { c.close(); }
            }
        } catch (Throwable ignored) {}
        return -1;
    }

    @ActivityCallback
    private void krArchivePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK
                || result.getData() == null || result.getData().getData() == null) {
            call.reject("没有选择压缩包");
            return;
        }
        final Uri uri = result.getData().getData();
        final String display = krUriName(uri);
        new Thread(() -> {
            java.io.File tmp = null;
            java.io.File dest = null;
            try {
                String lower = display.toLowerCase(java.util.Locale.ROOT);
                int dot = lower.lastIndexOf('.');
                String ext = dot >= 0 ? lower.substring(dot) : ".zip";
                String base = dot > 0 ? display.substring(0, dot) : display;
                String id = krSafeName(base) + "_" + System.currentTimeMillis();
                java.io.File extBase = getContext().getExternalFilesDir(null);
                if (extBase == null) extBase = getContext().getCacheDir();
                java.io.File tmpDir = new java.io.File(extBase, ".kr-import");
                if (!tmpDir.exists()) tmpDir.mkdirs();
                tmp = new java.io.File(tmpDir, "import-" + System.currentTimeMillis() + ext);
                long total = krUriSize(uri);
                java.io.InputStream in = getContext().getContentResolver().openInputStream(uri);
                if (in == null) throw new Exception("打不开压缩包");
                java.io.FileOutputStream out = new java.io.FileOutputStream(tmp);
                byte[] buf = new byte[64 * 1024];
                int n;
                long copied = 0;
                long lastEmit = 0;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    copied += n;
                    long now = System.currentTimeMillis();
                    if (now - lastEmit > 400) {
                        lastEmit = now;
                        int pct = total > 0 ? (int) Math.min(100, copied * 100 / total) : -1;
                        krNotify("copy", pct, "正在复制压缩包…" + (pct >= 0 ? pct + "%" : "") + " " + (copied / 1048576) + "MB");
                    }
                }
                out.flush();
                out.close();
                in.close();
                dest = new java.io.File(krRoot(), id);
                krNotify("extract", 0, "正在解压压缩包…");
                final String jobId = FsManager.startExtract(tmp.getAbsolutePath(), dest.getAbsolutePath(), "", new java.util.ArrayList<>());
                String status = "running";
                String message = "";
                long lastExtractEmit = 0;
                for (int i = 0; i < 28800; i++) {
                    JSObject j = FsManager.job(jobId);
                    status = j.getString("status", "running");
                    message = j.getString("message", "");
                    if (!"running".equals(status)) break;
                    long now = System.currentTimeMillis();
                    if (now - lastExtractEmit > 400) {
                        lastExtractEmit = now;
                        long bd = j.optLong("bytesDone", -1L);
                        long bt = j.optLong("bytesTotal", -1L);
                        int d = j.optInt("done", 0);
                        int tt = j.optInt("total", -1);
                        int pct = bt > 0 ? (int) Math.min(100, bd * 100 / bt) : (tt > 0 ? (int) Math.min(100, d * 100 / tt) : -1);
                        String cur = j.optString("current", "");
                        String eta = krRateText(jobId + ":e", bd, bt, d, tt);
                        krNotify("extract", pct, "正在解压压缩包…" + (pct >= 0 ? pct + "%" : "") + (cur == null || cur.isEmpty() ? "" : " · " + cur) + eta);
                    }
                    try { Thread.sleep(250L); } catch (InterruptedException e) { break; }
                }
                if (!"done".equals(status)) {
                    throw new Exception(message == null || message.isEmpty() ? "解压失败" : message);
                }
                java.io.File xp3 = krFindXp3(dest, 4);
                if (xp3 == null) throw new Exception("压缩包里没有找到 data.xp3 或其他 .xp3 文件");
                try {
                    java.io.FileOutputStream nf = new java.io.FileOutputStream(new java.io.File(dest, ".krname"));
                    nf.write(base.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                    nf.close();
                } catch (Throwable ignored) {}
                krNotify("done", 100, "安装完成");
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("id", id);
                ret.put("name", base);
                ret.put("path", dest.getAbsolutePath());
                ret.put("xp3", xp3.getAbsolutePath());
                krResolveUi(call, ret);
            } catch (Throwable e) {
                if (dest != null) krDelete(dest);
                krRejectUi(call, "安装压缩包失败：" + (e.getMessage() == null ? "解压失败" : e.getMessage()));
            } finally {
                if (tmp != null) { try { tmp.delete(); } catch (Throwable ignored) {} }
            }
        }, "sz-kr-archive").start();
    }

    /** 通过 App 内文件浏览器选到的真实路径导入文件夹（不复制，直接登记原路径） */
    @PluginMethod
    public void krImportFolderPath(PluginCall call) {
        String path = call.getString("path", "");
        final String entry0 = call.getString("entry", "");
        if (path == null || path.isEmpty()) { call.reject("没有文件夹路径"); return; }
        new Thread(() -> {
            try {
                java.io.File dir = new java.io.File(path);
                if (!dir.isDirectory()) throw new Exception("不是文件夹：" + path);
                if (!dir.canRead()) throw new Exception("没有权限读取这个文件夹（请先授予「所有文件访问」权限）");
                krNotify("check", 0, "正在检查游戏文件夹…");

                // 手动指定启动文件（自动识别不出来时由用户选）
                if (entry0 != null && !entry0.trim().isEmpty()) {
                    java.io.File ef = new java.io.File(entry0.trim());
                    if (!ef.isFile()) throw new Exception("启动文件不存在：" + entry0);
                    String el = ef.getName().toLowerCase(java.util.Locale.ROOT);
                    if (el.endsWith(".xp3")) {
                        java.io.File gdir = ef.getParentFile();
                        String name = krDisplayNameOf(gdir);
                        String id = "p_" + Integer.toHexString(gdir.getAbsolutePath().hashCode());
                        krStorePut(id, name, gdir, ef, "kr");
                        JSObject ret = new JSObject();
                        ret.put("ok", true); ret.put("id", id); ret.put("name", name);
                        ret.put("path", gdir.getAbsolutePath()); ret.put("xp3", ef.getAbsolutePath());
                        ret.put("engine", "kr"); ret.put("count", 1); ret.put("message", "已导入：" + name);
                        krResolveUi(call, ret); return;
                    }
                    if (el.endsWith(".exe") || el.endsWith(".bat")) {
                        String wname = el.endsWith(".exe") ? ef.getName().substring(0, ef.getName().length() - 4) : ef.getName();
                        String wid = "w_" + Integer.toHexString(ef.getAbsolutePath().hashCode());
                        winStorePut(wid, wname, ef);
                        JSObject wr = new JSObject();
                        wr.put("ok", true); wr.put("id", wid); wr.put("name", wname);
                        wr.put("path", ef.getAbsolutePath()); wr.put("engine", "win"); wr.put("count", 1);
                        wr.put("message", "已导入：" + wname);
                        krResolveUi(call, wr); return;
                    }
                    java.io.File gdir = ef.getParentFile();
                    String name = krDisplayNameOf(gdir);
                    String id = "p_" + Integer.toHexString(gdir.getAbsolutePath().hashCode());
                    krStorePut(id, name, gdir, null, "ons");
                    JSObject ret = new JSObject();
                    ret.put("ok", true); ret.put("id", id); ret.put("name", name);
                    ret.put("path", gdir.getAbsolutePath()); ret.put("xp3", "");
                    ret.put("engine", "ons"); ret.put("count", 1); ret.put("message", "已导入：" + name);
                    krResolveUi(call, ret); return;
                }

                // 自动识别：可能一层套一层，或者一个文件夹里装了很多个游戏
                java.util.List<java.io.File> roots = new java.util.ArrayList<>();
                krCollectGameDirs(dir, 0, roots);
                int count = 0;
                com.getcapacitor.JSArray imported = new com.getcapacitor.JSArray();
                JSObject firstObj = null;
                for (java.io.File gd : roots) {
                    if (count >= 50) break;
                    java.io.File xp = krFindXp3(gd, 0);
                    String eng = xp != null ? "kr" : (krHasOnsScript(gd) ? "ons" : "");
                    if (eng.isEmpty()) continue;
                    // PC 资源常见情况：exe 和 data.xp3 在同一个目录（PC 版 KiriKiri 游戏）。
                    // 只要同目录有主 exe，就优先按 Windows 游戏收，避免被标成 KR。
                    java.io.File directExe = winFindExe(gd, 0);
                    if (directExe != null) {
                        String wname = directExe.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".exe")
                                ? directExe.getName().substring(0, directExe.getName().length() - 4) : directExe.getName();
                        String wid = "w_" + Integer.toHexString(directExe.getAbsolutePath().hashCode());
                        winStorePut(wid, wname, directExe);
                        JSObject wo = new JSObject();
                        wo.put("id", wid); wo.put("name", wname); wo.put("path", directExe.getAbsolutePath());
                        wo.put("engine", "win"); wo.put("xp3", "");
                        imported.put(wo);
                        if (firstObj == null) firstObj = wo;
                        count++;
                        continue;
                    }
                    String name = krDisplayNameOf(gd);
                    String gid = "p_" + Integer.toHexString(gd.getAbsolutePath().hashCode());
                    krStorePut(gid, name, gd, xp, eng);
                    JSObject o = new JSObject();
                    o.put("id", gid); o.put("name", name); o.put("path", gd.getAbsolutePath());
                    o.put("engine", eng); o.put("xp3", xp == null ? "" : xp.getAbsolutePath());
                    imported.put(o);
                    if (firstObj == null) firstObj = o;
                    count++;
                }
                if (count > 0) {
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("count", count);
                    ret.put("items", imported);
                    ret.put("id", firstObj == null ? "" : firstObj.getString("id", ""));
                    ret.put("name", firstObj == null ? "" : firstObj.getString("name", ""));
                    ret.put("path", firstObj == null ? dir.getAbsolutePath() : firstObj.getString("path", ""));
                    ret.put("engine", firstObj == null ? "" : firstObj.getString("engine", ""));
                    ret.put("message", count > 1 ? ("找到 " + count + " 个游戏，已全部导入") : ("已导入：" + (firstObj == null ? "" : firstObj.getString("name", ""))));
                    krResolveUi(call, ret);
                    return;
                }

                java.io.File wx = winFindExe(dir, 8);
                if (wx != null) {
                    String wname = wx.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".exe")
                            ? wx.getName().substring(0, wx.getName().length() - 4) : wx.getName();
                    String wid = "w_" + Integer.toHexString(wx.getAbsolutePath().hashCode());
                    winStorePut(wid, wname, wx);
                    JSObject wr = new JSObject();
                    wr.put("ok", true); wr.put("id", wid); wr.put("name", wname);
                    wr.put("path", wx.getAbsolutePath()); wr.put("engine", "win"); wr.put("count", 1);
                    krResolveUi(call, wr);
                    return;
                }
                throw new Exception("没找到 KR 的 data.xp3、ONS 的脚本或 Windows 的 exe，请手动选择启动文件");
            } catch (Throwable e) {
                krRejectUi(call, "导入文件夹失败：" + (e.getMessage() == null ? "读取失败" : e.getMessage()));
            }
        }, "sz-kr-folder-path").start();
    }

    /** 递归找「游戏目录」：自身是游戏（顶层有 xp3 或 ONS 脚本）就不再往下钻；最多 4 层、50 个 */
    private void krCollectGameDirs(java.io.File dir, int depth, java.util.List<java.io.File> out) {
        if (dir == null || !dir.isDirectory() || depth > 4 || out.size() >= 50) return;
        if (krFindXp3(dir, 0) != null || krHasOnsScript(dir)) { out.add(dir); return; }
        java.io.File[] kids = dir.listFiles();
        if (kids == null) return;
        for (java.io.File c : kids) {
            if (c != null && c.isDirectory()) krCollectGameDirs(c, depth + 1, out);
        }
    }

    /** 通过真实路径直接解压压缩包（不再复制压缩包，避免空间翻倍和解压一半失败） */
    @PluginMethod
    public void krImportArchivePath(PluginCall call) {
        String path = call.getString("path", "");
        String givenName = call.getString("name", "");
        String pw0 = call.getString("password", "");
        final String password = pw0 == null ? "" : pw0;
        if (path == null || path.isEmpty()) { call.reject("没有压缩包路径"); return; }
        new Thread(() -> {
            java.io.File dest = null;
            try {
                java.io.File archive = new java.io.File(path);
                if (!archive.isFile()) throw new Exception("压缩包不存在：" + path);
                String display = givenName != null && !givenName.trim().isEmpty() ? givenName.trim() : archive.getName();
                int dot = display.lastIndexOf('.');
                String base = dot > 0 ? display.substring(0, dot) : display;
                if (!FsManager.isArchive(archive.getName())) throw new Exception("不支持这个压缩格式：" + archive.getName());
                String id = "a_" + krSafeName(base) + "_" + System.currentTimeMillis();
                dest = new java.io.File(krRoot(), id);
                krNotify("extract", 0, "正在解压压缩包…");
                String jobId = FsManager.startExtract(archive.getAbsolutePath(), dest.getAbsolutePath(), password, new java.util.ArrayList<>());
                String status = "running";
                String message = "";
                long lastEmit = 0;
                for (int i = 0; i < 28800; i++) {
                    JSObject j = FsManager.job(jobId);
                    status = j.getString("status", "running");
                    message = j.getString("message", "");
                    if (!"running".equals(status)) break;
                    long now = System.currentTimeMillis();
                    if (now - lastEmit > 400) {
                        lastEmit = now;
                        long bd = j.optLong("bytesDone", -1L);
                        long bt = j.optLong("bytesTotal", -1L);
                        int d = j.optInt("done", 0);
                        int tt = j.optInt("total", -1);
                        int pct = bt > 0 ? (int) Math.min(100, bd * 100 / bt) : (tt > 0 ? (int) Math.min(100, d * 100 / tt) : -1);
                        String cur = j.optString("current", "");
                        String eta = krRateText(jobId + ":e", bd, bt, d, tt);
                        krNotify("extract", pct, "正在解压压缩包…" + (pct >= 0 ? pct + "%" : "") + (cur == null || cur.isEmpty() ? "" : " · " + cur) + eta);
                    }
                    try { Thread.sleep(250L); } catch (InterruptedException e) { break; }
                }
                if (!"done".equals(status)) {
                    throw new Exception(message == null || message.isEmpty() ? "解压失败" : message);
                }
                java.io.File xp3 = krFindXp3(dest, 4);
                java.io.File onsDir = xp3 == null ? krFindOnsDir(dest, 4) : null;
                if (xp3 == null && onsDir == null) {
                    java.io.File wx = winFindExe(dest, 4);
                    if (wx != null) {
                        String wid = "w_" + Integer.toHexString(wx.getAbsolutePath().hashCode());
                        winStorePut(wid, base, wx);
                        krNotify("done", 100, "Windows 游戏安装完成");
                        JSObject wr = new JSObject();
                        wr.put("ok", true);
                        wr.put("id", wid);
                        wr.put("name", base);
                        wr.put("path", wx.getAbsolutePath());
                        wr.put("engine", "win");
                        krResolveUi(call, wr);
                        return;
                    }
                    throw new Exception("压缩包里没有找到 KR 的 data.xp3 / .xp3、ONS 的 nscript.dat / 0.txt，也没找到 Windows 的 exe");
                }
                String engine = xp3 != null ? "kr" : "ons";
                java.io.File gameDir = xp3 != null ? dest : onsDir;
                try {
                    java.io.FileOutputStream nf = new java.io.FileOutputStream(new java.io.File(gameDir, ".krname"));
                    nf.write(base.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                    nf.close();
                } catch (Throwable ignored) {}
                krStorePut(id, base, gameDir, xp3, engine);
                krNotify("done", 100, "安装完成");
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("id", id);
                ret.put("name", base);
                ret.put("path", gameDir.getAbsolutePath());
                ret.put("xp3", xp3 == null ? "" : xp3.getAbsolutePath());
                ret.put("engine", engine);
                krResolveUi(call, ret);
            } catch (Throwable e) {
                if (dest != null) krDelete(dest);
                krRejectUi(call, "安装压缩包失败：" + (e.getMessage() == null ? "解压失败" : e.getMessage()));
            }
        }, "sz-kr-archive-path").start();
    }

    // 游戏补丁：解压覆盖到游戏目录（KR/ONS/Windows 通用）
    @PluginMethod
    public void krImportPatch(PluginCall call) {
        String path = call.getString("path", "");
        String target = call.getString("target", "");
        String pw0 = call.getString("password", "");
        final String password = pw0 == null ? "" : pw0;
        if (path == null || path.isEmpty()) { call.reject("没有补丁压缩包路径"); return; }
        if (target == null || target.isEmpty()) { call.reject("没有游戏目录"); return; }
        new Thread(() -> {
            try {
                java.io.File archive = new java.io.File(path);
                if (!archive.isFile()) throw new Exception("补丁文件不存在：" + path);
                if (!FsManager.isArchive(archive.getName())) throw new Exception("不支持这个压缩格式：" + archive.getName());
                java.io.File t = new java.io.File(target);
                if (t.isFile()) t = t.getParentFile();
                if (t == null || !t.isDirectory()) throw new Exception("找不到游戏目录：" + target);
                krNotify("extract", 0, "正在安装补丁…");
                String jobId = FsManager.startExtract(archive.getAbsolutePath(), t.getAbsolutePath(), password, new java.util.ArrayList<>());
                String status = "running";
                String message = "";
                long lastEmit = 0;
                for (int i = 0; i < 28800; i++) {
                    JSObject j = FsManager.job(jobId);
                    status = j.getString("status", "running");
                    message = j.getString("message", "");
                    if (!"running".equals(status)) break;
                    long now = System.currentTimeMillis();
                    if (now - lastEmit > 400) {
                        lastEmit = now;
                        long bd = j.optLong("bytesDone", -1L);
                        long bt = j.optLong("bytesTotal", -1L);
                        int d = j.optInt("done", 0);
                        int tt = j.optInt("total", -1);
                        int pct = bt > 0 ? (int) Math.min(100, bd * 100 / bt) : (tt > 0 ? (int) Math.min(100, d * 100 / tt) : -1);
                        String cur = j.optString("current", "");
                        String eta = krRateText(jobId + ":pe", bd, bt, d, tt);
                        krNotify("extract", pct, "正在安装补丁…" + (pct >= 0 ? pct + "%" : "") + (cur == null || cur.isEmpty() ? "" : " · " + cur) + eta);
                    }
                    try { Thread.sleep(250L); } catch (InterruptedException e) { break; }
                }
                if (!"done".equals(status)) {
                    throw new Exception(message == null || message.isEmpty() ? "补丁解压失败" : message);
                }
                krNotify("done", 100, "补丁已安装");
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("message", "补丁已自动安装到游戏目录");
                ret.put("target", t.getAbsolutePath());
                krResolveUi(call, ret);
            } catch (Throwable e) {
                krRejectUi(call, "安装补丁失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
            }
        }, "sz-kr-patch").start();
    }

    // ---------------- Windows 原生（实验）：导入 exe，通过 Winlator 外置协议启动 ----------------
    // ================= 补丁管理（备份/启用/停用/卸载/冲突） =================
    private java.io.File krPatchDir() {
        java.io.File d = new java.io.File(krRoot(), "patches");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private org.json.JSONArray krPatchLoad() {
        try {
            java.io.File f = new java.io.File(krRoot(), "patches.json");
            if (!f.isFile()) return new org.json.JSONArray();
            return new org.json.JSONArray(new String(java.nio.file.Files.readAllBytes(f.toPath()), java.nio.charset.StandardCharsets.UTF_8));
        } catch (Throwable e) { return new org.json.JSONArray(); }
    }

    private void krPatchSave(org.json.JSONArray arr) {
        try {
            java.io.File f = new java.io.File(krRoot(), "patches.json");
            java.nio.file.Files.write(f.toPath(), arr.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        } catch (Throwable ignored) {}
    }

    private void krWalkFiles(java.io.File dir, java.util.List<java.io.File> out) {
        if (dir == null || !dir.isDirectory() || out.size() > 20000) return;
        java.io.File[] ks = dir.listFiles();
        if (ks == null) return;
        for (java.io.File k : ks) {
            if (k == null || k.getName().startsWith(".")) continue;
            if (k.isDirectory()) krWalkFiles(k, out);
            else if (k.isFile()) out.add(k);
        }
    }

    private String krRel(java.io.File base, java.io.File f) {
        String b = base.getAbsolutePath();
        String p = f.getAbsolutePath();
        if (p.startsWith(b)) { p = p.substring(b.length()); if (p.startsWith("/")) p = p.substring(1); }
        return p;
    }

    private void krCopy(java.io.File src, java.io.File dst) throws java.io.IOException {
        dst.getParentFile().mkdirs();
        try (java.io.InputStream in = new java.io.FileInputStream(src); java.io.OutputStream out = new java.io.FileOutputStream(dst)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    private void krDeleteTree(java.io.File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            java.io.File[] ks = f.listFiles();
            if (ks != null) for (java.io.File k : ks) krDeleteTree(k);
        }
        f.delete();
    }

    @PluginMethod
    public void patchList(PluginCall call) {
        String target = call.getString("target", "");
        org.json.JSONArray arr = krPatchLoad();
        com.getcapacitor.JSArray out = new com.getcapacitor.JSArray();
        for (int i = 0; i < arr.length(); i++) {
            org.json.JSONObject m = arr.optJSONObject(i);
            if (m == null) continue;
            if (target != null && !target.isEmpty() && !target.equals(m.optString("target", ""))) continue;
            JSObject o = new JSObject();
            o.put("id", m.optString("id", ""));
            o.put("name", m.optString("name", ""));
            o.put("target", m.optString("target", ""));
            o.put("time", m.optLong("time", 0L));
            o.put("state", m.optString("state", "enabled"));
            o.put("fileCount", m.optJSONArray("files") == null ? 0 : m.optJSONArray("files").length());
            o.put("backedUp", m.optLong("backedUp", 0L));
            try { Object cs = m.opt("conflicts"); if (cs != null && cs != org.json.JSONObject.NULL) o.put("conflicts", cs); } catch (Throwable ignored) {}
            out.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("items", out);
        call.resolve(ret);
    }

    @PluginMethod
    public void patchApply(PluginCall call) {
        final String path = call.getString("path", "");
        final String target0 = call.getString("target", "");
        final String pw0 = call.getString("password", "");
        final String password = pw0 == null ? "" : pw0;
        final String name0 = call.getString("name", "");
        if (path == null || path.isEmpty() || target0 == null || target0.isEmpty()) { call.reject("缺少补丁路径或游戏目录"); return; }
        new Thread(() -> {
            try {
                java.io.File archive = new java.io.File(path);
                if (!archive.isFile()) throw new Exception("补丁文件不存在：" + path);
                java.io.File t = new java.io.File(target0);
                if (t.isFile()) t = t.getParentFile();
                if (t == null || !t.isDirectory()) throw new Exception("找不到游戏目录：" + target0);
                java.io.File tmp = new java.io.File(krRoot(), "patch_tmp_" + System.currentTimeMillis());
                tmp.mkdirs();
                krNotify("extract", 0, "正在解压补丁…");
                String jobId = FsManager.startExtract(archive.getAbsolutePath(), tmp.getAbsolutePath(), password, new java.util.ArrayList<>());
                String status = "running";
                String message = "";
                for (int i = 0; i < 28800; i++) {
                    JSObject jj = FsManager.job(jobId);
                    status = jj.getString("status", "running");
                    message = jj.getString("message", "");
                    if (!"running".equals(status)) break;
                    Thread.sleep(100);
                }
                if (!"done".equals(status)) throw new Exception("解压失败：" + (message == null || message.isEmpty() ? status : message));
                java.util.List<java.io.File> srcFiles = new java.util.ArrayList<>();
                krWalkFiles(tmp, srcFiles);
                if (srcFiles.isEmpty()) throw new Exception("补丁包里没有文件");
                String pid = "p" + System.currentTimeMillis();
                java.io.File bakDir = new java.io.File(krPatchDir(), pid + "_bak");
                java.io.File patDir = new java.io.File(krPatchDir(), pid + "_patched");
                org.json.JSONArray conflicts = new org.json.JSONArray();
                org.json.JSONArray manifests = krPatchLoad();
                java.util.Set<String> newRel = new java.util.HashSet<>();
                for (java.io.File sf : srcFiles) newRel.add(krRel(tmp, sf));
                for (int i = 0; i < manifests.length(); i++) {
                    org.json.JSONObject m = manifests.optJSONObject(i);
                    if (m == null || !"enabled".equals(m.optString("state", ""))) continue;
                    if (!m.optString("target", "").equals(t.getAbsolutePath())) continue;
                    org.json.JSONArray fs = m.optJSONArray("files");
                    if (fs == null) continue;
                    for (int k = 0; k < fs.length(); k++) {
                        String relk = fs.optString(k, "");
                        if (!newRel.contains(relk)) continue;
                        // 内容比对：新补丁里这个文件如果和已启用补丁覆盖后的副本内容完全一样，不算冲突
                        java.io.File oldPatched = new java.io.File(new java.io.File(krPatchDir(), m.optString("id", "") + "_patched"), relk);
                        java.io.File newFile = new java.io.File(tmp, relk);
                        if (krSameBytes(newFile, oldPatched)) continue;
                        conflicts.put(m.optString("name", ""));
                        break;
                    }
                }
                org.json.JSONArray recFiles = new org.json.JSONArray();
                int backedUp = 0;
                for (java.io.File sf : srcFiles) {
                    String rel = krRel(tmp, sf);
                    java.io.File tf = new java.io.File(t, rel);
                    java.io.File bf = new java.io.File(bakDir, rel);
                    java.io.File pf = new java.io.File(patDir, rel);
                    boolean existed = tf.isFile();
                    if (existed) { krCopy(tf, bf); backedUp++; }
                    krCopy(sf, pf);
                    krCopy(sf, tf);
                    recFiles.put(rel);
                }
                org.json.JSONObject m = new org.json.JSONObject();
                m.put("id", pid);
                m.put("name", (name0 == null || name0.isEmpty()) ? archive.getName() : name0);
                m.put("archive", archive.getAbsolutePath());
                m.put("target", t.getAbsolutePath());
                m.put("time", System.currentTimeMillis());
                m.put("state", "enabled");
                m.put("files", recFiles);
                m.put("backedUp", backedUp);
                if (conflicts.length() > 0) m.put("conflicts", conflicts);
                manifests.put(m);
                krPatchSave(manifests);
                krDeleteTree(tmp);
                String cmsg = conflicts.length() > 0 ? ("；与 " + conflicts.toString() + " 有重叠文件（冲突）") : "";
                krResolveUi(call, patchResult(pid, (name0 == null || name0.isEmpty()) ? archive.getName() : name0, recFiles.length(), backedUp, "补丁已安装：覆盖 " + recFiles.length() + " 个文件，备份原文件 " + backedUp + " 个" + cmsg));
            } catch (Throwable e) {
                krRejectUi(call, "安装补丁失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
            }
        }, "sz-patch-apply").start();
    }

    /** 两个文件内容是否完全相同（大小不同直接 false） */
    private boolean krSameBytes(java.io.File a, java.io.File b) {
        if (a == null || b == null || !a.isFile() || !b.isFile()) return false;
        if (a.length() != b.length()) return false;
        java.io.FileInputStream in1 = null, in2 = null;
        try {
            in1 = new java.io.FileInputStream(a); in2 = new java.io.FileInputStream(b);
            byte[] x = new byte[65536], y = new byte[65536];
            while (true) {
                int n1 = in1.read(x), n2 = in2.read(y);
                if (n1 != n2) return false;
                if (n1 <= 0) return true;
                for (int i = 0; i < n1; i++) if (x[i] != y[i]) return false;
            }
        } catch (Throwable e) { return false; }
        finally {
            try { if (in1 != null) in1.close(); } catch (Throwable ignored) {}
            try { if (in2 != null) in2.close(); } catch (Throwable ignored) {}
        }
    }

    private JSObject patchResult(String id, String name, int fileCount, int backedUp, String message) {
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("id", id);
        ret.put("name", name);
        ret.put("fileCount", fileCount);
        ret.put("backedUp", backedUp);
        ret.put("message", message);
        return ret;
    }

    private int patchFind(org.json.JSONArray arr, String id) {
        for (int i = 0; i < arr.length(); i++) {
            org.json.JSONObject m = arr.optJSONObject(i);
            if (m != null && id.equals(m.optString("id", ""))) return i;
        }
        return -1;
    }

    private void patchRestore(org.json.JSONObject m, boolean restoreBackup) throws Exception {
        java.io.File t = new java.io.File(m.optString("target", ""));
        org.json.JSONArray fs = m.optJSONArray("files");
        if (fs == null) return;
        String pid = m.optString("id", "");
        java.io.File bakDir = new java.io.File(krPatchDir(), pid + "_bak");
        for (int i = 0; i < fs.length(); i++) {
            String rel = fs.optString(i, "");
            java.io.File tf = new java.io.File(t, rel);
            java.io.File bf = new java.io.File(bakDir, rel);
            if (bf.isFile()) { if (restoreBackup) krCopy(bf, tf); }
            else if (tf.isFile()) tf.delete();
        }
    }

    @PluginMethod
    public void patchSetState(PluginCall call) {
        String id = call.getString("id", "");
        String state = call.getString("state", "");
        if (id == null || id.isEmpty()) { call.reject("缺少补丁 id"); return; }
        try {
            org.json.JSONArray arr = krPatchLoad();
            int idx = patchFind(arr, id);
            if (idx < 0) throw new Exception("找不到这个补丁记录");
            org.json.JSONObject m = arr.getJSONObject(idx);
            boolean enable = "enabled".equals(state);
            if (enable) {
                java.io.File patDir = new java.io.File(krPatchDir(), m.optString("id", "") + "_patched");
                java.io.File t = new java.io.File(m.optString("target", ""));
                org.json.JSONArray fs = m.optJSONArray("files");
                if (fs == null || fs.length() == 0) throw new Exception("补丁文件记录为空，无法启用");
                for (int i = 0; i < fs.length(); i++) {
                    String rel = fs.optString(i, "");
                    java.io.File pf = new java.io.File(patDir, rel);
                    java.io.File tf = new java.io.File(t, rel);
                    if (!pf.isFile()) throw new Exception("补丁副本丢失：" + rel);
                    krCopy(pf, tf);
                }
                m.put("state", "enabled");
            } else {
                patchRestore(m, true);
                m.put("state", "disabled");
            }
            krPatchSave(arr);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("state", enable ? "enabled" : "disabled");
            ret.put("message", enable ? "已启用补丁" : "已停用补丁（已还原被覆盖的原文件）");
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("操作失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    @PluginMethod
    public void patchRemove(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || id.isEmpty()) { call.reject("缺少补丁 id"); return; }
        try {
            org.json.JSONArray arr = krPatchLoad();
            int idx = patchFind(arr, id);
            if (idx < 0) throw new Exception("找不到这个补丁记录");
            org.json.JSONObject m = arr.getJSONObject(idx);
            if ("enabled".equals(m.optString("state", ""))) patchRestore(m, true);
            krDeleteTree(new java.io.File(krPatchDir(), id + "_bak"));
            krDeleteTree(new java.io.File(krPatchDir(), id + "_patched"));
            org.json.JSONArray out = new org.json.JSONArray();
            for (int i = 0; i < arr.length(); i++) if (i != idx) out.put(arr.get(i));
            krPatchSave(out);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("message", "已卸载补丁（原文件已还原）");
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("卸载失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    @PluginMethod
    public void winImportExe(PluginCall call) {
        String path = call.getString("path", "");
        String givenName = call.getString("name", "");
        if (path == null || path.isEmpty()) { call.reject("没有 exe 路径"); return; }
        try {
            java.io.File exe = new java.io.File(path);
            if (!exe.isFile()) throw new Exception("文件不存在：" + path);
            String lower = exe.getName().toLowerCase(java.util.Locale.ROOT);
            if (!lower.endsWith(".exe") && !lower.endsWith(".bat")) throw new Exception("请选择 .exe 或 .bat 文件");
            String name = givenName != null && !givenName.trim().isEmpty() ? givenName.trim() : exe.getName();
            if (name.toLowerCase(java.util.Locale.ROOT).endsWith(".exe") || name.toLowerCase(java.util.Locale.ROOT).endsWith(".bat")) {
                name = name.substring(0, name.lastIndexOf('.'));
            }
            if (name.trim().isEmpty()) name = exe.getName();
            String id = "w_" + Integer.toHexString(path.hashCode());
            org.json.JSONArray arr = winLoad();
            org.json.JSONArray out = new org.json.JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                try {
                    org.json.JSONObject o = arr.optJSONObject(i);
                    if (o != null && !id.equals(o.optString("id", ""))) out.put(o);
                } catch (Throwable ignored) {}
            }
            org.json.JSONObject o = new org.json.JSONObject();
            o.put("id", id);
            o.put("name", name);
            o.put("path", exe.getAbsolutePath());
            o.put("dir", exe.getParentFile() == null ? "" : exe.getParentFile().getAbsolutePath());
            o.put("exe", exe.getName());
            out.put(o);
            winSave(out);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("id", id);
            ret.put("name", name);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("导入 Windows 游戏失败：" + (e.getMessage() == null ? "读取失败" : e.getMessage()));
        }
    }

    @PluginMethod
    public void winList(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ok", true);
        com.getcapacitor.JSArray arr = new com.getcapacitor.JSArray();
        org.json.JSONArray store = winLoad();
        for (int i = 0; i < store.length(); i++) {
            try {
                org.json.JSONObject o = store.optJSONObject(i);
                if (o == null) continue;
                java.io.File exe = new java.io.File(o.optString("path", ""));
                JSObject g = new JSObject();
                g.put("id", o.optString("id", ""));
                g.put("name", o.optString("name", exe.getName()));
                g.put("path", o.optString("path", ""));
                g.put("exe", o.optString("exe", exe.getName()));
                g.put("dir", o.optString("dir", ""));
                g.put("exists", exe.isFile());
                arr.put(g);
            } catch (Throwable ignored) {}
        }
        ret.put("games", arr);
        JSObject inst = new JSObject();
        inst.put("builtin", true);
        inst.put("ready", winRuntimeValid() && winFirstContainerId() >= 0);
        inst.put("winlator", winPkgInstalled("com.winlator"));
        inst.put("winlatorCmod", winPkgInstalled("com.winlator.cmod"));
        inst.put("gamehub", winPkgInstalled("com.xiaoji.gamehub"));
        inst.put("protocol", winActivityExists("com.winlator", "com.winlator.XServerDisplayActivity")
                || winActivityExists("com.winlator.cmod", "com.winlator.cmod.XServerDisplayActivity"));
        ret.put("installed", inst);
        call.resolve(ret);
    }

    @PluginMethod
    public void winLaunch(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || id.isEmpty()) { call.reject("缺少 Windows 游戏 id"); return; }
        try {
            org.json.JSONObject found = null;
            org.json.JSONArray store = winLoad();
            for (int i = 0; i < store.length(); i++) {
                org.json.JSONObject o = store.optJSONObject(i);
                if (o != null && id.equals(o.optString("id", ""))) { found = o; break; }
            }
            if (found == null) throw new Exception("找不到这个 Windows 游戏");
            String override = call.getString("exe", "");
            java.io.File exe = new java.io.File(override != null && !override.isEmpty() ? override : found.optString("path", ""));
            if (!exe.isFile()) throw new Exception("exe 文件不存在，可能被移动或删除了");
            String dir = found.optString("dir", exe.getParentFile() == null ? "" : exe.getParentFile().getAbsolutePath());
            // 首次启动自动解压 rootfs + 创建默认容器，然后直接拉起内置 XServer；不需要先点 Windows 管理器
            final String exePath = exe.getAbsolutePath();
            final String xargs0 = call.getString("args", "");
            final String xargs = xargs0 == null ? "" : xargs0.trim();
            new Thread(() -> {
                try {
                    int cid = winEnsureRuntime();
                    winNotify("launch", "正在启动 Windows 引擎…");
                    Intent wi = new Intent();
                    wi.setClassName(getContext().getPackageName(), "com.winlator.XServerDisplayActivity");
                    wi.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    wi.putExtra("container_id", cid);
                    wi.putExtra("exec_path", exePath);
                    if (!xargs.isEmpty()) wi.putExtra("exec_args", xargs);
                    getContext().startActivity(wi);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("mode", "builtin");
                    ret.put("message", "已用内置 Windows 引擎启动");
                    krResolveUi(call, ret);
                } catch (Throwable e) {
                    krRejectUi(call, "启动 Windows 游戏失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
                }
            }, "sz-win-launch").start();
            return;
        } catch (Throwable e) {
            call.reject("启动 Windows 游戏失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    @PluginMethod
    public void winExes(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || id.isEmpty()) { call.reject("缺少 Windows 游戏 id"); return; }
        try {
            org.json.JSONArray store = winLoad();
            org.json.JSONObject found = null;
            for (int i = 0; i < store.length(); i++) {
                org.json.JSONObject o = store.optJSONObject(i);
                if (o != null && id.equals(o.optString("id", ""))) { found = o; break; }
            }
            if (found == null) throw new Exception("找不到这个 Windows 游戏");
            String dir = found.optString("dir", "");
            if (dir.isEmpty()) {
                java.io.File exe0 = new java.io.File(found.optString("path", ""));
                dir = exe0.getParentFile() == null ? "" : exe0.getParentFile().getAbsolutePath();
            }
            java.io.File base = new java.io.File(dir);
            if (!base.isDirectory()) throw new Exception("游戏目录不存在：" + dir);
            java.util.List<java.io.File> out = new java.util.ArrayList<>();
            winScanExes(base, 4, out);
            java.util.Collections.sort(out, new java.util.Comparator<java.io.File>() {
                public int compare(java.io.File a, java.io.File b) { return Long.compare(b.length(), a.length()); }
            });
            com.getcapacitor.JSArray arr = new com.getcapacitor.JSArray();
            int n = 0;
            String curPath = found.optString("path", "");
            for (java.io.File f : out) {
                JSObject o = new JSObject();
                o.put("path", f.getAbsolutePath());
                o.put("name", f.getName());
                o.put("size", f.length());
                o.put("current", f.getAbsolutePath().equals(curPath));
                arr.put(o);
                if (++n >= 80) break;
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("dir", dir);
            ret.put("items", arr);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("查找 exe 失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    private void winScanExes(java.io.File dir, int depth, java.util.List<java.io.File> out) {
        if (dir == null || !dir.isDirectory() || depth < 0 || out.size() >= 200) return;
        java.io.File[] ks = dir.listFiles();
        if (ks == null) return;
        for (java.io.File f : ks) {
            if (f == null || f.getName().startsWith(".")) continue;
            if (f.isDirectory()) winScanExes(f, depth - 1, out);
            else {
                String n = f.getName().toLowerCase(java.util.Locale.ROOT);
                if (n.endsWith(".exe") || n.endsWith(".bat")) out.add(f);
            }
        }
    }

    @PluginMethod
    public void winSetExe(PluginCall call) {
        String id = call.getString("id", "");
        String path = call.getString("path", "");
        if (id == null || id.isEmpty() || path == null || path.isEmpty()) { call.reject("缺少 id 或 exe 路径"); return; }
        try {
            java.io.File exe = new java.io.File(path);
            if (!exe.isFile()) throw new Exception("exe 文件不存在：" + path);
            String lower = exe.getName().toLowerCase(java.util.Locale.ROOT);
            if (!lower.endsWith(".exe") && !lower.endsWith(".bat")) throw new Exception("要选 .exe 或 .bat 文件");
            org.json.JSONArray arr = winLoad();
            boolean found = false;
            for (int i = 0; i < arr.length(); i++) {
                org.json.JSONObject o = arr.optJSONObject(i);
                if (o != null && id.equals(o.optString("id", ""))) {
                    o.put("path", exe.getAbsolutePath());
                    o.put("exe", exe.getName());
                    String d = exe.getParentFile() == null ? o.optString("dir", "") : exe.getParentFile().getAbsolutePath();
                    o.put("dir", d);
                    found = true;
                }
            }
            if (!found) throw new Exception("找不到这个 Windows 游戏");
            winSave(arr);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("path", exe.getAbsolutePath());
            ret.put("name", exe.getName());
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("设置 exe 失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    @PluginMethod
    public void dirStats(PluginCall call) {
        String path = call.getString("path", "");
        if (path == null || path.isEmpty()) { call.reject("缺少目录路径"); return; }
        try {
            java.io.File dir = new java.io.File(path);
            if (!dir.exists()) throw new Exception("目录不存在：" + path);
            final long[] total = new long[]{0};
            final int[] cnt = new int[]{0};
            java.util.List<java.io.File> files = new java.util.ArrayList<>();
            collectStats(dir, total, cnt, files);
            java.util.Collections.sort(files, new java.util.Comparator<java.io.File>() {
                public int compare(java.io.File a, java.io.File b) { return Long.compare(b.length(), a.length()); }
            });
            com.getcapacitor.JSArray top = new com.getcapacitor.JSArray();
            for (int i = 0; i < Math.min(files.size(), 20); i++) {
                JSObject o = new JSObject();
                java.io.File f = files.get(i);
                o.put("path", f.getAbsolutePath());
                o.put("name", f.getName());
                o.put("size", f.length());
                top.put(o);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("path", dir.getAbsolutePath());
            ret.put("bytes", total[0]);
            ret.put("files", cnt[0]);
            ret.put("top", top);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("统计失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    private void collectStats(java.io.File f, long[] total, int[] cnt, java.util.List<java.io.File> files) {
        if (f == null || cnt[0] > 200000) return;
        if (f.isDirectory()) {
            java.io.File[] ks = f.listFiles();
            if (ks == null) return;
            for (java.io.File k : ks) collectStats(k, total, cnt, files);
        } else if (f.isFile()) {
            cnt[0]++;
            total[0] += f.length();
            files.add(f);
        }
    }

    @PluginMethod
    public void winSaveInfo(PluginCall call) {
        try {
            java.io.File root = null;
            try {
                Class<?> rfsCls = Class.forName("com.winlator.xenvironment.RootFS");
                Object rfs = rfsCls.getMethod("find", Context.class).invoke(null, getContext());
                if (rfs != null) root = (java.io.File) rfsCls.getMethod("getRootDir").invoke(rfs);
            } catch (Throwable ignored) {}
            if (root == null) root = new java.io.File(getContext().getFilesDir(), "rootfs");
            com.getcapacitor.JSArray arr = new com.getcapacitor.JSArray();
            java.io.File home = new java.io.File(root, "home");
            java.io.File[] hs = home.listFiles();
            if (hs != null) for (java.io.File h : hs) {
                if (h == null || !h.isDirectory() || !h.getName().startsWith("xuser-")) continue;
                java.io.File users = new java.io.File(h, ".wine/drive_c/users");
                java.io.File[] us = users.listFiles();
                if (us == null) continue;
                for (java.io.File u : us) {
                    if (u == null || !u.isDirectory() || "Public".equalsIgnoreCase(u.getName()) || "Public Documents".equalsIgnoreCase(u.getName())) continue;
                    String[] rels = { "AppData/Roaming", "AppData/Local", "AppData/LocalLow", "Documents", "Saved Games", "Desktop" };
                    for (String rel : rels) {
                        java.io.File d = new java.io.File(u, rel);
                        if (!d.isDirectory()) continue;
                        JSObject o = new JSObject();
                        o.put("path", d.getAbsolutePath());
                        o.put("label", h.getName() + " / " + u.getName() + " / " + rel.replace("AppData/", ""));
                        o.put("container", h.getName());
                        arr.put(o);
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("root", root.getAbsolutePath());
            ret.put("dirs", arr);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("查找 Windows 存档目录失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    @PluginMethod
    public void winInstallEngine(PluginCall call) {
        try {
            winOpenManager();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("installed", true);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("打开内置 Windows 管理器失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    @PluginMethod
    public void winOpenApp(PluginCall call) {
        try {
            winOpenManager();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("app", "builtin");
            call.resolve(ret);
            return;
        } catch (Throwable ignored) {}
        String opened = winOpenInstalledApp();
        if (opened.isEmpty()) { call.reject("内置 Windows 引擎不可用，也没有安装 Winlator / 盖世游戏"); return; }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("app", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void winRemove(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || id.isEmpty()) { call.reject("缺少 id"); return; }
        try {
            org.json.JSONArray arr = winLoad();
            org.json.JSONArray out = new org.json.JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                org.json.JSONObject o = arr.optJSONObject(i);
                if (o != null && !id.equals(o.optString("id", ""))) out.put(o);
            }
            winSave(out);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable e) { call.reject("删除失败：" + e.getMessage()); }
    }
}
