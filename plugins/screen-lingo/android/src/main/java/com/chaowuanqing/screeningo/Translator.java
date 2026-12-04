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
        if (key.isEmpty()) {
            callback.onDone("【译】" + text, false);
            return;
        }
        POOL.execute(() -> {
            String out = null;
            try {
                out = request(context, key, text);
            } catch (Exception e) {
                out = null;
            }
            boolean ok = out != null && !out.trim().isEmpty();
            final String result = ok ? out.trim() : ("【译】" + text);
            if (ok) CACHE.put(text, result);
            final boolean translated = ok;
            MAIN.post(() -> callback.onDone(result, translated));
        });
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
