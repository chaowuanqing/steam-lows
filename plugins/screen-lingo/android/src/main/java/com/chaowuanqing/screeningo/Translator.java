package com.chaowuanqing.screeningo;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 日→中翻译。走 OpenAI 兼容接口，所以既能直接填 DeepSeek key，
 * 也能填自己搭的中转地址（那样就不用把 key 给用户）。
 * 没填 key 时退化成「【译】原文」，不会白屏。
 */
final class Translator {

    interface Callback {
        void onDone(String text, boolean translated);
    }

    private static final LruCache<String, String> CACHE = new LruCache<>(300);
    private static final ExecutorService POOL = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final String SYSTEM_PROMPT =
            "你是日语到简体中文的翻译器。只输出中文译文：不要解释、不要保留日文、不要加引号；"
            + "保持口语语气，不要翻译拟声词以外的修饰。";

    private Translator() {}

    static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences("screeningo", Context.MODE_PRIVATE);
    }

    static String endpoint(Context context) {
        String v = prefs(context).getString("endpoint", "");
        return (v == null || v.trim().isEmpty()) ? "https://api.deepseek.com/v1/chat/completions" : v.trim();
    }

    static String apiKey(Context context) {
        String v = prefs(context).getString("apiKey", "");
        return v == null ? "" : v.trim();
    }

    static String model(Context context) {
        String v = prefs(context).getString("model", "");
        return (v == null || v.trim().isEmpty()) ? "deepseek-chat" : v.trim();
    }

    static void translate(final Context context, final String text, final Callback callback) {
        if (text == null || text.trim().isEmpty()) {
            callback.onDone(text, false);
            return;
        }
        String cached = CACHE.get(text);
        if (cached != null) {
            callback.onDone(cached, true);
            return;
        }
        final String key = apiKey(context);
        POOL.execute(() -> {
            String out = null;
            try {
                out = key.isEmpty() ? requestFree(text) : request(context, key, text);
            } catch (Exception e) {
                out = null;
            }
            boolean ok = out != null && !out.trim().isEmpty();
            String cleaned = ok ? clean(out) : null;
            boolean usable = cleaned != null && !cleaned.isEmpty();
            final String result = usable ? cleaned : ("【译】" + text);
            if (usable) CACHE.put(text, result);
            final boolean translated = usable;
            MAIN.post(() -> callback.onDone(result, translated));
        });
    }

    /**
     * 不用 key 的翻译：先用 MyMemory（实测国内可达、日→中质量够用），
     * 不行再退 Google gtx（国内多半不通，国外可用）。
     */
    private static String requestFree(String text) {
        String out = myMemoryTranslate(text);
        if (out != null && !out.trim().isEmpty()) return out;
        return googleTranslate(text);
    }

    /**
     * MyMemory 免费接口：不需要 key，匿名每天约 1000 词配额（填邮箱可到 1 万）。
     * 返回 {"responseData":{"translatedText":"…"},"responseStatus":200}
     */
    private static String myMemoryTranslate(String text) {
        HttpURLConnection conn = null;
        try {
            String q = java.net.URLEncoder.encode(text, "UTF-8");
            URL url = new URL("https://api.mymemory.translated.net/get?q=" + q + "&langpair=ja|zh-CN");
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(12000);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", "Mozilla/5.0");
            if (conn.getResponseCode() >= 400) return null;

            JSONObject json = new JSONObject(readAll(conn.getInputStream()));
            if (json.optInt("responseStatus", 200) != 200) return null;
            Object data = json.opt("responseData");
            if (!(data instanceof JSONObject)) return null;
            String out = ((JSONObject) data).optString("translatedText", "");
            return unescape(out);
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** MyMemory 会把多段结果用换行拼起来，还爱带一串无关的译名；只留第一行。 */
    private static String clean(String raw) {
        if (raw == null) return null;
        String text = raw.replace("\r", "").trim();
        int nl = text.indexOf('\n');
        if (nl > 0) text = text.substring(0, nl).trim();
        // 去掉首尾多余的引号/括号
        text = text.replaceAll("^[「『\"'\\s]+", "").replaceAll("[」』\"'\\s]+$", "");
        // 全角/半角混排的垃圾行：含大量空白分隔的单字，直接判不可用
        if (text.matches("^(\\S{1,3}\\s+){4,}\\S{1,3}$")) return null;
        return text.trim();
    }
    private static String unescape(String text) {
        if (text == null) return null;
        return text.replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&apos;", "'")
                .replace("&amp;", "&")
                .replace("&lt;", "<")
                .replace("&gt;", ">");
    }

    /** Google gtx：老牌免费接口，返回嵌套数组。 */
    private static String googleTranslate(String text) {
        try {
            String q = java.net.URLEncoder.encode(text, "UTF-8");
            URL url = new URL("https://translate.googleapis.com/translate_a/single"
                    + "?client=gtx&sl=ja&tl=zh-CN&dt=t&q=" + q);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0");
            if (conn.getResponseCode() >= 400) return null;

            org.json.JSONArray arr = new org.json.JSONArray(readAll(conn.getInputStream()));
            org.json.JSONArray parts = arr.getJSONArray(0);
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < parts.length(); i++) {
                Object line = parts.get(i);
                if (line instanceof org.json.JSONArray) {
                    String chunk = ((org.json.JSONArray) line).optString(0, "");
                    if (!chunk.isEmpty()) sb.append(chunk);
                }
            }
            return sb.toString();
        } catch (Exception e) {
            return null;
        }
    }

    private static String readAll(java.io.InputStream stream) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = br.readLine()) != null) sb.append(line);
        br.close();
        return sb.toString();
    }

    private static String request(Context context, String key, String text) throws Exception {
        URL url = new URL(endpoint(context));
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(20000);
        conn.setRequestMethod("POST");
        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        conn.setRequestProperty("Authorization", "Bearer " + key);
        conn.setDoOutput(true);

        JSONObject body = new JSONObject();
        body.put("model", model(context));
        body.put("temperature", 0.3);
        body.put("max_tokens", 300);
        JSONArray messages = new JSONArray();
        messages.put(new JSONObject().put("role", "system").put("content", SYSTEM_PROMPT));
        messages.put(new JSONObject().put("role", "user").put("content", text));
        body.put("messages", messages);

        byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(payload);
        }

        int code = conn.getResponseCode();
        java.io.InputStream stream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
        BufferedReader br = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = br.readLine()) != null) sb.append(line);
        br.close();

        if (code >= 400) throw new Exception("HTTP " + code);

        JSONObject json = new JSONObject(sb.toString());
        return json.getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content");
    }
}
