package com.chaowuanqing.screeningo;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/** 桌面快捷方式的中转 Activity：写入最近游戏路径后拉起内置 KR 引擎。 */
public class KrShortcutActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            String id = getIntent() == null ? null : getIntent().getStringExtra("id");
            if (id != null && !id.isEmpty()) {
                File base = getExternalFilesDir(null);
                if (base == null) base = getFilesDir();
                File krDir = new File(base, "kr");
                File dir = storedDir(krDir, id);
                if (dir == null) dir = new File(krDir, id);
                File xp3 = findXp3(dir, 4);
                File onsDir = xp3 == null ? findOnsDir(dir, 3) : null;
                if (xp3 != null) {
                    writeRecent(xp3);
                    Intent i = new Intent();
                    i.setClassName(getPackageName(), "org.tvp.kirikiri2.KR2Activity");
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                    startActivity(i);
                } else if (onsDir != null) {
                    java.util.ArrayList<String> args = new java.util.ArrayList<>();
                    args.add("--root"); args.add(onsDir.getAbsolutePath());
                    File font = new File(onsDir, "default.ttf");
                    if (font.isFile()) { args.add("--font"); args.add(font.getAbsolutePath()); }
                    File sd = new File(new File(krDir, "save"), krSafeName(id));
                    if (!sd.exists()) sd.mkdirs();
                    args.add("--save-dir"); args.add(sd.getAbsolutePath());
                    String enc = storedEnc(krDir, id);
                    args.add("--enc:" + enc);
                    args.add("--fullscreen2");
                    args.add("--no-video");
                    Intent i = new Intent();
                    i.setClassName(getPackageName(), "com.yuri.onscripter.ONScripter");
                    i.putStringArrayListExtra("gameargs", args);
                    i.putExtra("ignorecutout", true);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                }
            }
        } catch (Throwable ignored) {}
        finish();
    }

    private File storedDir(File krDir, String id) {
        try {
            File f = new File(krDir, "games.json");
            if (!f.isFile()) return null;
            String s = new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
            org.json.JSONArray arr = new org.json.JSONArray(s);
            for (int i = 0; i < arr.length(); i++) {
                org.json.JSONObject o = arr.optJSONObject(i);
                if (o != null && id.equals(o.optString("id", ""))) {
                    String p = o.optString("path", "");
                    if (!p.isEmpty()) return new File(p);
                }
            }
        } catch (Throwable ignored) {}
        return null;
    }

    private String storedEnc(File krDir, String id) {
        try {
            File f = new File(krDir, "games.json");
            if (!f.isFile()) return "sjis";
            String s = new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
            org.json.JSONArray arr = new org.json.JSONArray(s);
            for (int i = 0; i < arr.length(); i++) {
                org.json.JSONObject o = arr.optJSONObject(i);
                if (o != null && id.equals(o.optString("id", ""))) {
                    String e = o.optString("enc", "sjis");
                    if ("gbk".equals(e) || "sjis".equals(e) || "utf8".equals(e)) return e;
                }
            }
        } catch (Throwable ignored) {}
        return "sjis";
    }

    private File findXp3(File dir, int depth) {
        if (dir == null || !dir.isDirectory() || depth < 0) return null;
        File data = new File(dir, "data.xp3");
        if (data.isFile()) return data;
        File[] kids = dir.listFiles();
        if (kids == null) return null;
        for (File c : kids) {
            if (c.isFile() && c.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".xp3")) return c;
        }
        for (File c : kids) {
            if (c.isDirectory()) {
                File f = findXp3(c, depth - 1);
                if (f != null) return f;
            }
        }
        return null;
    }

    private String krSafeName(String s) {
        s = (s == null ? "" : s).trim();
        if (s.isEmpty()) s = "game";
        s = s.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_");
        if (s.length() > 60) s = s.substring(0, 60);
        return s.isEmpty() ? "game" : s;
    }

    private boolean hasOnsScript(File dir) {
        if (dir == null || !dir.isDirectory()) return false;
        File[] kids = dir.listFiles();
        if (kids == null) return false;
        for (File c : kids) {
            if (c == null || !c.isFile()) continue;
            String n = c.getName().toLowerCase(java.util.Locale.ROOT);
            if (n.equals("nscript.dat") || n.equals("0.txt") || n.equals("00.txt")
                    || n.equals("nscr_sec.dat") || n.equals("onscript.nt2") || n.equals("onscript.nt3")) return true;
        }
        return false;
    }

    private File findOnsDir(File dir, int depth) {
        if (dir == null || !dir.isDirectory() || depth < 0) return null;
        if (hasOnsScript(dir)) return dir;
        if (depth == 0) return null;
        File[] kids = dir.listFiles();
        if (kids == null) return null;
        for (File c : kids) {
            if (c != null && c.isDirectory()) {
                File f = findOnsDir(c, depth - 1);
                if (f != null) return f;
            }
        }
        return null;
    }

    private void writeRecent(File xp3) throws Exception {
        String xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
                + "<RecentPathList>\n    <Item Path=\""
                + xp3.getAbsolutePath().replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")
                + "\"/>\n</RecentPathList>\n";
        File base = new File(getFilesDir(), ".preference");
        if (!base.exists()) base.mkdirs();
        FileOutputStream out = new FileOutputStream(new File(base, "recentpath.xml"));
        out.write(xml.getBytes(StandardCharsets.UTF_8));
        out.flush();
        out.close();
        File ext = getExternalFilesDir(null);
        if (ext != null) {
            File b2 = new File(ext, ".preference");
            if (!b2.exists()) b2.mkdirs();
            FileOutputStream o2 = new FileOutputStream(new File(b2, "recentpath.xml"));
            o2.write(xml.getBytes(StandardCharsets.UTF_8));
            o2.flush();
            o2.close();
        }
    }
}
