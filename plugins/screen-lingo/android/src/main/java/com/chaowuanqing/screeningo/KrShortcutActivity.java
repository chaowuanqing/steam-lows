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
                File dir = new File(new File(base, "kr"), id);
                File xp3 = findXp3(dir, 4);
                if (xp3 != null) {
                    writeRecent(xp3);
                    Intent i = new Intent();
                    i.setClassName(getPackageName(), "org.tvp.kirikiri2.KR2Activity");
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                    startActivity(i);
                }
            }
        } catch (Throwable ignored) {}
        finish();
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
