package com.chaowuanqing.screeningo;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.webkit.MimeTypeMap;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;

import org.apache.commons.compress.archivers.ArchiveEntry;
import org.apache.commons.compress.archivers.sevenz.SevenZArchiveEntry;
import org.apache.commons.compress.archivers.sevenz.SevenZFile;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream;
import org.apache.commons.compress.compressors.gzip.GzipCompressorInputStream;
import org.apache.commons.compress.compressors.xz.XZCompressorInputStream;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.ConcurrentModificationException;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * 文件管理 + 解压/压缩（文件页用）。
 *
 * 支持解压：zip / 7z / rar / tar / tar.gz(tgz) / tar.bz2 / tar.xz / gz / bz2 / xz
 * 压缩：zip（java.util.zip，不用第三方）
 *
 * 所有耗时操作都开后台线程，进度写进 Job，页面用 fsJob 轮询。
 */
public final class FsManager {

    private FsManager() {}

    private static final Map<String, Job> JOBS = new ConcurrentHashMap<>();
    private static final long JOB_KEEP_MS = 10 * 60 * 1000L;

    public static final class Job {
        public final String id;
        public final String title;
        public volatile String status = "running";   // running / done / error / canceled
        public volatile int done = 0;
        public volatile int total = -1;
        public volatile long bytesDone = 0;
        public volatile long bytesTotal = -1;
        public volatile String current = "";
        public volatile String message = "";
        public volatile boolean cancel = false;
        public volatile long startedAt = System.currentTimeMillis();

        Job(String id, String title) {
            this.id = id;
            this.title = title == null ? "" : title;
        }
    }

    /** 取消用（解压/压缩线程里抛这个） */
    private static final class Canceled extends Exception {
        Canceled() { super("已取消"); }
    }

    // ---------------------------------------------------------------- 路径 / 权限

    public static boolean hasAllFiles(Context ctx) {
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                return Environment.isExternalStorageManager();
            } catch (Throwable e) {
                return false;
            }
        }
        // Android 10 及以下：没有「所有文件访问」这个开关，靠传统 READ/WRITE 权限
        try {
            if (ctx == null) return false;
            return ctx.checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED;
        } catch (Throwable e) {
            return false;
        }
    }

    /** 兼容旧调用：没有 ctx 时只能按系统版本粗判 */
    public static boolean hasAllFiles() {
        if (Build.VERSION.SDK_INT < 30) return true;
        try {
            return Environment.isExternalStorageManager();
        } catch (Throwable e) {
            return false;
        }
    }

    public static JSObject roots(Context ctx) {
        JSObject ret = new JSObject();
        com.getcapacitor.JSArray list = new com.getcapacitor.JSArray();
        Set<String> seen = new HashSet<>();

        File primary = null;
        try {
            primary = Environment.getExternalStorageDirectory();
        } catch (Throwable ignored) {}
        if (primary != null && seen.add(primary.getAbsolutePath())) {
            JSObject o = new JSObject();
            o.put("name", "内部存储");
            o.put("path", primary.getAbsolutePath());
            list.put(o);
        }
        if (primary != null) {
            File dl = new File(primary, "Download");
            if (seen.add(dl.getAbsolutePath())) {
                JSObject o = new JSObject();
                o.put("name", "下载");
                o.put("path", dl.getAbsolutePath());
                list.put(o);
            }
            File sz = new File(dl, "穗织工坊");
            if (seen.add(sz.getAbsolutePath())) {
                JSObject o = new JSObject();
                o.put("name", "穗织工坊下载");
                o.put("path", sz.getAbsolutePath());
                list.put(o);
            }
        }
        // 外置 SD 卡（如果有）：/storage/XXXX-XXXX
        try {
            File[] dirs = ctx.getExternalFilesDirs(null);
            if (dirs != null) {
                for (File d : dirs) {
                    if (d == null) continue;
                    String p = d.getAbsolutePath();
                    int idx = p.indexOf("/Android/");
                    if (idx <= 0) continue;
                    String cardRoot = p.substring(0, idx);
                    if (seen.add(cardRoot)) {
                        JSObject o = new JSObject();
                        o.put("name", "存储卡");
                        o.put("path", cardRoot);
                        list.put(o);
                    }
                }
            }
        } catch (Throwable ignored) {}

        // 整个手机：根目录 / 和 /storage（能看到 sdcard、emulated 等）
        try {
            String[] extra = {"/", "/storage"};
            String[] names = {"手机根目录", "存储设备"};
            for (int i = 0; i < extra.length; i++) {
                if (seen.add(extra[i])) {
                    JSObject o = new JSObject();
                    o.put("name", names[i]);
                    o.put("path", extra[i]);
                    list.put(o);
                }
            }
        } catch (Throwable ignored) {}

        ret.put("roots", list);
        ret.put("allFiles", hasAllFiles(ctx));
        ret.put("sdk", Build.VERSION.SDK_INT);
        return ret;
    }

    /** 兜底：连存储根都读不到时，至少给一个标准路径，页面不至于空着 */
    public static JSObject fallbackRoots(Context ctx) {
        JSObject ret = new JSObject();
        com.getcapacitor.JSArray list = new com.getcapacitor.JSArray();
        String[] paths = {"/storage/emulated/0", "/sdcard", "/storage/self/primary"};
        for (String p : paths) {
            JSObject o = new JSObject();
            o.put("name", "内部存储");
            o.put("path", p);
            list.put(o);
        }
        ret.put("roots", list);
        ret.put("allFiles", hasAllFiles(ctx));
        ret.put("sdk", Build.VERSION.SDK_INT);
        ret.put("fallback", true);
        return ret;
    }

    public static void requestAllFiles(Context ctx) {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= 30) {
                intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                        Uri.parse("package:" + ctx.getPackageName()));
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + ctx.getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
        } catch (Throwable e) {
            try {
                if (Build.VERSION.SDK_INT >= 30) {
                    Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(fallback);
                }
            } catch (Throwable ignored) {}
        }
    }

    // ---------------------------------------------------------------- 列目录

    public static JSObject list(String path) throws Exception {
        if (path == null || path.trim().isEmpty()) {
            throw new Exception("没有路径");
        }
        File dir = new File(path);
        if (!dir.exists()) throw new Exception("这个文件夹不存在：" + path);
        if (!dir.isDirectory()) throw new Exception("不是文件夹：" + path);
        if (!dir.canRead()) throw new Exception("没有权限读这个文件夹（去设置里给「所有文件访问」权限）");

        File[] children = dir.listFiles();
        if (children == null) {
            throw new Exception("读不了这个文件夹（没权限，或者系统限制）");
        }
        List<File> files = new ArrayList<>();
        Collections.addAll(files, children);
        Collections.sort(files, new Comparator<File>() {
            @Override
            public int compare(File a, File b) {
                boolean da = a.isDirectory(), db = b.isDirectory();
                if (da != db) return da ? -1 : 1;
                return a.getName().toLowerCase(Locale.ROOT).compareTo(b.getName().toLowerCase(Locale.ROOT));
            }
        });

        com.getcapacitor.JSArray items = new com.getcapacitor.JSArray();
        for (File f : files) {
            if (f.getName().startsWith(".")) continue;   // 隐藏文件先不显示，和 ZA 默认一致
            JSObject o = new JSObject();
            o.put("name", f.getName());
            o.put("path", f.getAbsolutePath());
            o.put("dir", f.isDirectory());
            o.put("size", f.isDirectory() ? 0 : f.length());
            o.put("time", f.lastModified());
            o.put("archive", f.isFile() && isArchive(f.getName()));
            items.put(o);
        }

        JSObject ret = new JSObject();
        ret.put("path", dir.getAbsolutePath());
        ret.put("parent", parentOf(dir.getAbsolutePath()));
        ret.put("items", items);
        return ret;
    }

    private static String parentOf(String path) {
        if (path == null) return "";
        String p = path;
        if (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
        int idx = p.lastIndexOf('/');
        if (idx <= 0) return "/";
        return p.substring(0, idx);
    }

    // ---------------------------------------------------------------- 常规文件操作

    public static void mkdir(String path) throws Exception {
        File dir = new File(path);
        if (dir.exists()) throw new Exception("已经存在了");
        if (!dir.mkdirs()) throw new Exception("创建失败（权限？）");
    }

    public static void rename(String path, String newName) throws Exception {
        File src = new File(path);
        if (!src.exists()) throw new Exception("文件不存在");
        String name = newName == null ? "" : newName.trim();
        if (name.isEmpty()) throw new Exception("名字不能为空");
        if (name.contains("/") || name.contains("\\")) throw new Exception("名字里不能带斜杠");
        File dst = new File(src.getParentFile(), name);
        if (dst.exists()) throw new Exception("同名的已经存在了");
        if (!src.renameTo(dst)) throw new Exception("重命名失败（权限？）");
    }

    public static JSObject delete(List<String> paths) {
        int count = 0;
        List<String> errors = new ArrayList<>();
        for (String p : paths) {
            try {
                File f = new File(p);
                if (!f.exists()) continue;
                if (deleteRecursive(f)) count++;
                else errors.add(f.getName());
            } catch (Throwable e) {
                errors.add(String.valueOf(e.getMessage()));
            }
        }
        JSObject ret = new JSObject();
        ret.put("deleted", count);
        ret.put("errors", errors);
        return ret;
    }

    private static boolean deleteRecursive(File f) {
        if (f.isDirectory()) {
            File[] cs = f.listFiles();
            if (cs != null) for (File c : cs) deleteRecursive(c);
        }
        return f.delete();
    }

    public static void openFile(Context ctx, String path) throws Exception {
        File file = new File(path);
        if (!file.exists()) throw new Exception("文件不存在");
        String mime = mimeOf(file.getName());
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", file);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, mime);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(intent);
        } catch (Throwable e) {
            throw new Exception("手机上没有能打开这个文件的应用");
        }
    }

    private static String mimeOf(String name) {
        String ext = "";
        int idx = name.lastIndexOf('.');
        if (idx >= 0) ext = name.substring(idx + 1).toLowerCase(Locale.ROOT);
        String mime = null;
        try {
            mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        } catch (Throwable ignored) {}
        return mime == null ? "application/octet-stream" : mime;
    }

    // ---------------------------------------------------------------- 压缩包：预览

    public static boolean isArchive(String name) {
        String n = String.valueOf(name == null ? "" : name).toLowerCase(Locale.ROOT);
        if (n.endsWith(".zip")) return true;
        if (n.endsWith(".7z")) return true;
        if (n.endsWith(".rar")) return true;
        if (n.endsWith(".tar")) return true;
        if (n.endsWith(".tar.gz") || n.endsWith(".tgz")) return true;
        if (n.endsWith(".tar.bz2") || n.endsWith(".tbz") || n.endsWith(".tbz2")) return true;
        if (n.endsWith(".tar.xz") || n.endsWith(".txz")) return true;
        if (n.endsWith(".gz") || n.endsWith(".bz2") || n.endsWith(".xz")) return true;
        return false;
    }

    /** 列压缩包内容（不解压）。需要密码而没给时返回 encrypted=true。 */
    public static JSObject archiveList(String path, String password) throws Exception {
        final File file = new File(path);
        if (!file.exists()) throw new Exception("文件不存在");
        final com.getcapacitor.JSArray items = new com.getcapacitor.JSArray();
        boolean encrypted = false;
        String lower = file.getName().toLowerCase(Locale.ROOT);

        if (lower.endsWith(".zip")) {
            net.lingala.zip4j.ZipFile zf = new net.lingala.zip4j.ZipFile(file);
            if (zf.isEncrypted()) {
                if (password == null || password.isEmpty()) {
                    JSObject ret = new JSObject();
                    ret.put("encrypted", true);
                    ret.put("items", items);
                    return ret;
                }
                zf.setPassword(password.toCharArray());
            }
            List<net.lingala.zip4j.model.FileHeader> hs = zf.getFileHeaders();
            for (net.lingala.zip4j.model.FileHeader h : hs) {
                if (items.length() >= 5000) break;
                JSObject o = new JSObject();
                o.put("name", h.getFileName());
                o.put("size", h.getUncompressedSize());
                o.put("dir", h.isDirectory());
                items.put(o);
            }
        } else if (lower.endsWith(".7z")) {
            SevenZFile.Builder builder = SevenZFile.builder().setFile(file);
            if (password != null && !password.isEmpty()) builder.setPassword(password.toCharArray());
            SevenZFile z = builder.get();
            try {
                SevenZArchiveEntry e;
                while ((e = z.getNextEntry()) != null) {
                    if (items.length() >= 5000) break;
                    JSObject o = new JSObject();
                    o.put("name", e.getName());
                    o.put("size", e.getSize());
                    o.put("dir", e.isDirectory());
                    items.put(o);
                }
            } finally {
                try { z.close(); } catch (Throwable ignored) {}
            }
        } else if (lower.endsWith(".rar")) {
            com.github.junrar.Archive ar = new com.github.junrar.Archive(file, password);
            try {
                if (ar.isEncrypted() && (password == null || password.isEmpty())) {
                    JSObject ret = new JSObject();
                    ret.put("encrypted", true);
                    ret.put("items", items);
                    return ret;
                }
                for (com.github.junrar.rarfile.FileHeader h : ar.getFileHeaders()) {
                    if (items.length() >= 5000) break;
                    JSObject o = new JSObject();
                    o.put("name", h.getFileName().replace('\\', '/'));
                    o.put("size", h.getFullUnpackSize());
                    o.put("dir", h.isDirectory());
                    items.put(o);
                }
            } finally {
                try { ar.close(); } catch (Throwable ignored) {}
            }
        } else {
            // tar / tar.gz / gz …：顺序扫一遍
            InputStream in = openArchiveStream(file);
            try {
                if (isTar(lower)) {
                    TarArchiveInputStream tis = new TarArchiveInputStream(in);
                    ArchiveEntry ae;
                    while ((ae = tis.getNextEntry()) != null) {
                        if (items.length() >= 5000) break;
                        JSObject o = new JSObject();
                        o.put("name", ae.getName());
                        o.put("size", ae.getSize());
                        o.put("dir", ae.isDirectory());
                        items.put(o);
                    }
                } else {
                    JSObject o = new JSObject();
                    o.put("name", singleName(file.getName()));
                    o.put("size", file.length());
                    o.put("dir", false);
                    items.put(o);
                }
            } finally {
                try { in.close(); } catch (Throwable ignored) {}
            }
        }

        JSObject ret = new JSObject();
        ret.put("encrypted", encrypted);
        ret.put("items", items);
        return ret;
    }

    // ---------------------------------------------------------------- 解压

    /** 解压全部（或只解压 only 里的条目），返回 job id。 */
    public static String startExtract(String archivePath, String destPath, String password, List<String> only) {
        Job job = newJob("解压 " + new File(archivePath).getName());
        final File src = new File(archivePath);
        final File dest = new File(destPath);
        final String pass = password;
        final Set<String> onlySet = only == null || only.isEmpty() ? null : new HashSet<>(only);
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (!dest.exists() && !dest.mkdirs()) throw new Exception("建不了目标文件夹");
                    extract(src, dest, pass, job, onlySet);
                    if (job.cancel) throw new Canceled();
                    job.status = "done";
                    job.done = Math.max(job.done, 1);
                } catch (Canceled c) {
                    job.status = "canceled";
                    job.message = "已取消";
                } catch (Throwable e) {
                    job.status = "error";
                    job.message = String.valueOf(e.getMessage() == null ? e : e.getMessage());
                }
            }
        }, "sz-extract");
        t.setDaemon(true);
        t.start();
        return job.id;
    }

    private static void extract(File src, File dest, String password, Job job, Set<String> only) throws Exception {
        String lower = src.getName().toLowerCase(Locale.ROOT);
        if (lower.endsWith(".zip")) {
            extractZip(src, dest, password, job, only);
        } else if (lower.endsWith(".7z")) {
            extract7z(src, dest, password, job, only);
        } else if (lower.endsWith(".rar")) {
            extractRar(src, dest, password, job, only);
        } else if (isTar(lower)) {
            InputStream in = openArchiveStream(src);
            try {
                extractTar(in, dest, job, only);
            } finally {
                try { in.close(); } catch (Throwable ignored) {}
            }
        } else if (lower.endsWith(".gz") || lower.endsWith(".bz2") || lower.endsWith(".xz")) {
            InputStream in = openArchiveStream(src);
            try {
                job.total = 1;
                File out = safeFile(dest, singleName(src.getName()));
                copyTo(in, out, job);
                job.done = 1;
            } finally {
                try { in.close(); } catch (Throwable ignored) {}
            }
        } else {
            throw new Exception("不支持的压缩格式：" + src.getName());
        }
    }

    private static void extractZip(File src, File dest, String password, Job job, Set<String> only) throws Exception {
        net.lingala.zip4j.ZipFile zf = new net.lingala.zip4j.ZipFile(src);
        if (zf.isEncrypted()) {
            if (password == null || password.isEmpty()) throw new Exception("这个压缩包有密码，先填密码");
            zf.setPassword(password.toCharArray());
        }
        List<net.lingala.zip4j.model.FileHeader> hs = zf.getFileHeaders();
        job.total = hs.size();
        for (net.lingala.zip4j.model.FileHeader h : hs) {
            if (job.cancel) throw new Canceled();
            String name = h.getFileName();
            if (only != null && !only.contains(name)) { job.done++; continue; }
            job.current = name;
            File out = safeFile(dest, name);
            if (h.isDirectory()) {
                out.mkdirs();
            } else {
                File parent = out.getParentFile();
                if (parent != null) parent.mkdirs();
                zf.extractFile(h, dest.getAbsolutePath());
            }
            job.done++;
        }
    }

    private static void extract7z(File src, File dest, String password, Job job, Set<String> only) throws Exception {
        SevenZFile.Builder builder = SevenZFile.builder().setFile(src);
        if (password != null && !password.isEmpty()) builder.setPassword(password.toCharArray());
        SevenZFile z;
        try {
            z = builder.get();
        } catch (Throwable e) {
            throw new Exception("打不开这个 7z（可能要密码：" + e.getMessage() + "）");
        }
        byte[] buf = new byte[128 * 1024];
        try {
            SevenZArchiveEntry e;
            while ((e = z.getNextEntry()) != null) {
                if (job.cancel) throw new Canceled();
                String name = e.getName().replace('\\', '/');
                if (only != null && !only.contains(name)) continue;
                job.current = name;
                File out = safeFile(dest, name);
                if (e.isDirectory()) {
                    out.mkdirs();
                } else {
                    File parent = out.getParentFile();
                    if (parent != null) parent.mkdirs();
                    OutputStream os = new BufferedOutputStream(new FileOutputStream(out));
                    try {
                        int len;
                        while ((len = z.read(buf, 0, buf.length)) > 0) {
                            os.write(buf, 0, len);
                            job.bytesDone += len;
                            if (job.cancel) throw new Canceled();
                        }
                    } finally {
                        try { os.close(); } catch (Throwable ignored) {}
                    }
                }
                job.done++;
            }
        } finally {
            try { z.close(); } catch (Throwable ignored) {}
        }
    }

    private static void extractRar(File src, File dest, String password, Job job, Set<String> only) throws Exception {
        com.github.junrar.Archive ar = new com.github.junrar.Archive(src, password);
        try {
            if (ar.isEncrypted() && (password == null || password.isEmpty())) {
                throw new Exception("这个压缩包有密码，先填密码");
            }
            List<com.github.junrar.rarfile.FileHeader> hs = ar.getFileHeaders();
            job.total = hs.size();
            for (com.github.junrar.rarfile.FileHeader h : hs) {
                if (job.cancel) throw new Canceled();
                String name = h.getFileName().replace('\\', '/');
                if (only != null && !only.contains(name)) { job.done++; continue; }
                job.current = name;
                File out = safeFile(dest, name);
                if (h.isDirectory()) {
                    out.mkdirs();
                } else {
                    File parent = out.getParentFile();
                    if (parent != null) parent.mkdirs();
                    OutputStream os = new BufferedOutputStream(new FileOutputStream(out));
                    try {
                        ar.extractFile(h, os);
                    } finally {
                        try { os.close(); } catch (Throwable ignored) {}
                    }
                }
                job.done++;
            }
        } finally {
            try { ar.close(); } catch (Throwable ignored) {}
        }
    }

    private static void extractTar(InputStream in, File dest, Job job, Set<String> only) throws Exception {
        TarArchiveInputStream tis = new TarArchiveInputStream(in);
        byte[] buf = new byte[128 * 1024];
        ArchiveEntry ae;
        while ((ae = tis.getNextEntry()) != null) {
            if (job.cancel) throw new Canceled();
            String name = ae.getName().replace('\\', '/');
            if (only != null && !only.contains(name)) continue;
            job.current = name;
            File out = safeFile(dest, name);
            if (ae.isDirectory()) {
                out.mkdirs();
            } else {
                File parent = out.getParentFile();
                if (parent != null) parent.mkdirs();
                OutputStream os = new BufferedOutputStream(new FileOutputStream(out));
                try {
                    int len;
                    while ((len = tis.read(buf, 0, buf.length)) > 0) {
                        os.write(buf, 0, len);
                        job.bytesDone += len;
                        if (job.cancel) throw new Canceled();
                    }
                } finally {
                    try { os.close(); } catch (Throwable ignored) {}
                }
            }
            job.done++;
        }
    }

    private static boolean isTar(String lower) {
        return lower.endsWith(".tar")
                || lower.endsWith(".tar.gz") || lower.endsWith(".tgz")
                || lower.endsWith(".tar.bz2") || lower.endsWith(".tbz") || lower.endsWith(".tbz2")
                || lower.endsWith(".tar.xz") || lower.endsWith(".txz");
    }

    private static InputStream openArchiveStream(File file) throws Exception {
        String lower = file.getName().toLowerCase(Locale.ROOT);
        BufferedInputStream bis = new BufferedInputStream(new java.io.FileInputStream(file), 128 * 1024);
        if (lower.endsWith(".gz") || lower.endsWith(".tgz")) return new GzipCompressorInputStream(bis);
        if (lower.endsWith(".bz2") || lower.endsWith(".tbz") || lower.endsWith(".tbz2")) return new BZip2CompressorInputStream(bis);
        if (lower.endsWith(".xz") || lower.endsWith(".txz")) return new XZCompressorInputStream(bis);
        return bis;
    }

    /** gzip 解压出来的文件名：去掉 .gz / .bz2 / .xz */
    private static String singleName(String name) {
        String n = name;
        String lower = n.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".gz") || lower.endsWith(".bz2") || lower.endsWith(".xz")) {
            return n.substring(0, n.length() - 3);
        }
        return n + ".out";
    }

    // ---------------------------------------------------------------- 压缩（zip）

    public static String startZip(List<String> paths, String destPath) {
        Job job = newJob("压缩到 " + new File(destPath).getName());
        final List<File> files = new ArrayList<>();
        for (String p : paths) files.add(new File(p));
        final File dest = new File(destPath);
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                boolean ok = false;
                try {
                    File parent = dest.getParentFile();
                    if (parent != null && !parent.exists()) parent.mkdirs();
                    zipFiles(files, dest, job);
                    if (job.cancel) throw new Canceled();
                    ok = true;
                    job.status = "done";
                    job.done = Math.max(job.done, 1);
                } catch (Canceled c) {
                    job.status = "canceled";
                    job.message = "已取消";
                } catch (Throwable e) {
                    job.status = "error";
                    job.message = String.valueOf(e.getMessage() == null ? e : e.getMessage());
                } finally {
                    if (!ok) {
                        try { dest.delete(); } catch (Throwable ignored) {}
                    }
                }
            }
        }, "sz-zip");
        t.setDaemon(true);
        t.start();
        return job.id;
    }

    private static void zipFiles(List<File> files, File dest, Job job) throws Exception {
        long totalBytes = 0;
        for (File f : files) totalBytes += sizeOf(f);
        job.bytesTotal = totalBytes;
        ZipOutputStream zos = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(dest)));
        try {
            for (File f : files) {
                addToZip(f, "", zos, job);
            }
        } finally {
            try { zos.close(); } catch (Throwable ignored) {}
        }
    }

    private static void addToZip(File f, String prefix, ZipOutputStream zos, Job job) throws Exception {
        if (job.cancel) throw new Canceled();
        String entryName = prefix.isEmpty() ? f.getName() : prefix + "/" + f.getName();
        if (f.isDirectory()) {
            File[] cs = f.listFiles();
            if (cs == null || cs.length == 0) {
                zos.putNextEntry(new ZipEntry(entryName + "/"));
                zos.closeEntry();
                return;
            }
            for (File c : cs) addToZip(c, entryName, zos, job);
            return;
        }
        job.current = entryName;
        zos.putNextEntry(new ZipEntry(entryName));
        InputStream in = new BufferedInputStream(new java.io.FileInputStream(f), 128 * 1024);
        try {
            byte[] buf = new byte[128 * 1024];
            int len;
            while ((len = in.read(buf)) > 0) {
                zos.write(buf, 0, len);
                job.bytesDone += len;
                if (job.cancel) throw new Canceled();
            }
        } finally {
            try { in.close(); } catch (Throwable ignored) {}
        }
        zos.closeEntry();
        job.done++;
    }

    private static long sizeOf(File f) {
        if (f.isFile()) return f.length();
        long n = 0;
        File[] cs = f.listFiles();
        if (cs != null) for (File c : cs) n += sizeOf(c);
        return n;
    }

    // ---------------------------------------------------------------- 复制 / 移动

    public static String startCopy(List<String> paths, String destPath, boolean move) {
        Job job = newJob((move ? "移动 " : "复制 ") + paths.size() + " 项");
        final List<File> files = new ArrayList<>();
        for (String p : paths) files.add(new File(p));
        final File destDir = new File(destPath);
        final boolean isMove = move;
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (!destDir.exists() && !destDir.mkdirs()) throw new Exception("建不了目标文件夹");
                    long total = 0;
                    for (File f : files) total += sizeOf(f);
                    job.bytesTotal = total;
                    for (File src : files) {
                        if (job.cancel) throw new Canceled();
                        if (!src.exists()) { job.done++; continue; }
                        String srcCanon = src.getCanonicalPath();
                        String destCanon = destDir.getCanonicalPath();
                        if (destCanon.equals(srcCanon) || destCanon.startsWith(srcCanon + File.separator)) {
                            throw new Exception("不能把文件夹放到它自己里面：" + src.getName());
                        }
                        File target = targetFor(src, destDir);
                        if (target.equals(src)) {
                            if (isMove) { job.done++; continue; }   // 本来就在目标目录
                            // 复制到同一个文件夹 = 复制一份副本，和 ZA 一样
                            target = duplicateName(src, destDir);
                        }
                        job.current = src.getName();
                        if (isMove) {
                            // 先试直接改名（同一分区最快），不行再复制后删
                            if (!src.renameTo(target)) {
                                copyRec(src, target, job);
                                deleteRecursive(src);
                            } else {
                                job.bytesDone += sizeOf(target);
                            }
                        } else {
                            copyRec(src, target, job);
                        }
                        job.done++;
                    }
                    job.status = "done";
                    job.done = Math.max(job.done, 1);
                } catch (Canceled c) {
                    job.status = "canceled";
                    job.message = "已取消";
                } catch (Throwable e) {
                    job.status = "error";
                    job.message = String.valueOf(e.getMessage() == null ? e : e.getMessage());
                }
            }
        }, "sz-copy");
        t.setDaemon(true);
        t.start();
        return job.id;
    }

    /** 同一个文件夹里再复制一份：xxx (2).ext */
    private static File duplicateName(File src, File dir) {
        String name = src.getName();
        String stem = name;
        String ext = "";
        int dot = name.lastIndexOf('.');
        if (dot > 0) {
            stem = name.substring(0, dot);
            ext = name.substring(dot);
        }
        for (int i = 2; i < 1000; i++) {
            File c = new File(dir, stem + " (" + i + ")" + ext);
            if (!c.exists()) return c;
        }
        return new File(dir, stem + "-" + System.currentTimeMillis() + ext);
    }

    /** 目标重名就加 (2)(3)…；如果目标其实就是源自己（同一目录），返回源本身 */
    private static File targetFor(File src, File destDir) {
        File base = new File(destDir, src.getName());
        if (!base.exists()) return base;
        if (base.getAbsolutePath().equals(src.getAbsolutePath())) return src;
        String name = src.getName();
        String stem = name;
        String ext = "";
        int dot = name.lastIndexOf('.');
        if (dot > 0) {
            stem = name.substring(0, dot);
            ext = name.substring(dot);
        }
        for (int i = 2; i < 1000; i++) {
            File c = new File(destDir, stem + " (" + i + ")" + ext);
            if (!c.exists()) return c;
        }
        return new File(destDir, stem + "-" + System.currentTimeMillis() + ext);
    }

    private static void copyRec(File src, File dst, Job job) throws Exception {
        if (job.cancel) throw new Canceled();
        if (src.isDirectory()) {
            if (!dst.exists() && !dst.mkdirs()) throw new Exception("建不了文件夹：" + dst.getName());
            File[] cs = src.listFiles();
            if (cs != null) {
                for (File c : cs) copyRec(c, new File(dst, c.getName()), job);
            }
            return;
        }
        File parent = dst.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        InputStream in = new BufferedInputStream(new java.io.FileInputStream(src), 128 * 1024);
        OutputStream out = new BufferedOutputStream(new FileOutputStream(dst));
        byte[] buf = new byte[128 * 1024];
        try {
            int len;
            while ((len = in.read(buf)) > 0) {
                out.write(buf, 0, len);
                job.bytesDone += len;
                if (job.cancel) throw new Canceled();
            }
        } finally {
            try { in.close(); } catch (Throwable ignored) {}
            try { out.close(); } catch (Throwable ignored) {}
        }
    }

    // ---------------------------------------------------------------- 任务

    public static JSObject job(String id) {
        JSObject ret = new JSObject();
        Job j = JOBS.get(id);
        if (j == null) {
            ret.put("status", "unknown");
            return ret;
        }
        ret.put("status", j.status);
        ret.put("done", j.done);
        ret.put("total", j.total);
        ret.put("bytesDone", j.bytesDone);
        ret.put("bytesTotal", j.bytesTotal);
        ret.put("current", j.current == null ? "" : j.current);
        ret.put("message", j.message == null ? "" : j.message);
        return ret;
    }

    public static void cancel(String id) {
        Job j = JOBS.get(id);
        if (j != null) j.cancel = true;
    }

    private static Job newJob(String title) {
        long now = System.currentTimeMillis();
        for (Map.Entry<String, Job> e : new ArrayList<>(JOBS.entrySet())) {
            if (now - e.getValue().startedAt > JOB_KEEP_MS) JOBS.remove(e.getKey());
        }
        String id = "fs-" + now + "-" + (int) (Math.random() * 1000);
        Job job = new Job(id, title);
        JOBS.put(id, job);
        return job;
    }

    private static void copyTo(InputStream in, File out, Job job) throws Exception {
        File parent = out.getParentFile();
        if (parent != null) parent.mkdirs();
        OutputStream os = new BufferedOutputStream(new FileOutputStream(out));
        byte[] buf = new byte[128 * 1024];
        try {
            int len;
            while ((len = in.read(buf)) > 0) {
                os.write(buf, 0, len);
                job.bytesDone += len;
                if (job.cancel) throw new Canceled();
            }
        } finally {
            try { os.close(); } catch (Throwable ignored) {}
        }
    }

    /** 防 zip-slip：解出来的路径必须还在目标目录里 */
    private static File safeFile(File dest, String entryName) throws Exception {
        String name = entryName.replace('\\', '/');
        while (name.startsWith("/")) name = name.substring(1);
        File out = new File(dest, name);
        String destPath = dest.getCanonicalPath();
        String outPath = out.getCanonicalPath();
        if (!outPath.equals(destPath) && !outPath.startsWith(destPath + File.separator)) {
            throw new Exception("压缩包里有非法路径：" + entryName);
        }
        return out;
    }
}
