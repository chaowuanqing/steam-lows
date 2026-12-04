package com.chaowuanqing.screeningo;

import android.content.Context;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * 极简运行日志：把关键节点写进 files/run-log.txt，最多留 120 行。
 * native 崩溃时 Java 接不住，但至少能看到「崩之前走到哪一步」。
 */
final class RunLog {

    private static final int MAX_LINES = 120;
    private static final String NAME = "run-log.txt";

    private RunLog() {}

    static synchronized void add(Context context, String message) {
        if (context == null) return;
        try {
            File file = new File(context.getFilesDir(), NAME);
            List<String> lines = new ArrayList<>();
            if (file.exists()) {
                BufferedReader reader = new BufferedReader(new FileReader(file));
                String line;
                while ((line = reader.readLine()) != null) lines.add(line);
                reader.close();
            }
            String stamp = new SimpleDateFormat("HH:mm:ss", Locale.CHINA).format(new Date());
            lines.add(stamp + "  " + message);
            while (lines.size() > MAX_LINES) lines.remove(0);

            StringBuilder sb = new StringBuilder();
            for (String line : lines) sb.append(line).append('\n');
            FileWriter writer = new FileWriter(file, false);
            writer.write(sb.toString());
            writer.close();
        } catch (Throwable ignored) {
            // 日志失败不能影响主流程
        }
    }

    static synchronized String read(Context context) {
        if (context == null) return "";
        try {
            File file = new File(context.getFilesDir(), NAME);
            if (!file.exists()) return "";
            BufferedReader reader = new BufferedReader(new FileReader(file));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) sb.append(line).append('\n');
            reader.close();
            return sb.toString();
        } catch (Throwable e) {
            return "读取失败：" + e.getMessage();
        }
    }

    static synchronized void clear(Context context) {
        try {
            File file = new File(context.getFilesDir(), NAME);
            if (file.exists()) file.delete();
        } catch (Throwable ignored) {
            // ignore
        }
    }
}
