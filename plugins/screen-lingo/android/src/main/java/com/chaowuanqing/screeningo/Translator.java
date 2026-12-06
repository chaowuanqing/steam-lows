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
            "你是日语到简体中文的翻译器，翻译的是 galgame / 视觉小说里的台词。只输出中文译文："
            + "不要解释、不要保留日文、不要加引号、不要输出“无法翻译”之类的话。\n"
            + "特殊处理：\n"
            + "1) 拟声词、拟态词用自然的中文拟声词（ドン→咚、バシャッ→哗啦、ギュッ→紧紧、シーン→静悄悄）；\n"
            + "2) 感叹词/语气词保留语气（あっ→啊、え？→诶？、うわ→哇、はぁ→唉）；\n"
            + "3) 短句也要翻，哪怕只有一个词；口癖照常翻成自然的中文。";

    private Translator() {}

    /** 内置译文中转地址（和识图同一个 Netlify 站点，函数的代码在 suizhi-image-api 仓库） */
    private static final String RELAY_URL = "https://suizhi-image-fn.netlify.app/api/translate";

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
     * 不用 key 的翻译：优先 Bing 中国站（实测质量最好），
     * 不行退 MyMemory，再不行退 Google（国内通常不通）。
     *
     * 加了一道「译文里还留着假名」的检查：Bing 遇到「南無三っ！！！」会把整句判成中文，
     * 只回「南无三ッ！！！」（藏着个片假名 ッ），等于没翻。这时换下一个引擎再试。
     */
    private static String requestFree(String text) {
        String best = null;

        // ① 自家的译文中转（大模型，能按上下文纠正 OCR 错字）—— 不用用户填 key
        String out = relayTranslate(text);
        if (usable(out)) { lastEngine = "relay"; return out; }
        if (okText(out)) best = out;

        // ② 逐级退回传统机翻
        out = bingTranslate(text);
        if (usable(out)) { lastEngine = "bing"; return out; }
        if (best == null && okText(out)) best = out;

        out = myMemoryTranslate(text);
        if (usable(out)) { lastEngine = "mymemory"; return out; }
        if (best == null && okText(out)) best = out;

        out = googleTranslate(text);
        if (usable(out)) { lastEngine = "google"; return out; }
        if (best == null && okText(out)) best = out;

        if (best != null) { lastEngine = "fallback"; return best; }
        lastEngine = "google";
        return null;
    }

    /**
     * 内置译文中转（Netlify Function → 智谱 glm-4-flash）。
     * 比机翻强的地方：能结合上下文把 OCR 错字猜回来（地磁気 被认成 地球配気 也能翻对），
     * 专有名词（御一夜市 / まいてつ 的角色）不会乱改，拟声词/语气词也有规则约束。
     */
    private static String relayTranslate(String text) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(RELAY_URL);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(3000);
            conn.setReadTimeout(6000);
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setRequestProperty("User-Agent", "suizhi-screeningo");
            JSONObject body = new JSONObject();
            body.put("text", text);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (conn.getResponseCode() >= 400) return null;
            JSONObject json = new JSONObject(readAll(conn.getInputStream()));
            String out = json.optString("text", "");
            return out.trim().isEmpty() ? null : out.trim();
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static boolean okText(String s) {
        return s != null && !s.trim().isEmpty();
    }

    /** 能直接用：有内容，而且不带假名（带假名说明日文没被翻掉） */
    private static boolean usable(String s) {
        return okText(s) && !hasKana(s);
    }

    private static boolean hasKana(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if ((c >= 0x3041 && c <= 0x309F) || (c >= 0x30A1 && c <= 0x30FF && c != 0x30FB)) return true;
        }
        return false;
    }

    // ---- Bing 会话缓存：IG / IID / token，10 分钟内复用 ----
    private static volatile String bingIg;
    private static volatile String bingIid;
    private static volatile String bingToken;
    private static volatile String bingKey;
    private static volatile long bingAt;
    static volatile String lastEngine = "";
    private static final String UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static synchronized boolean bingSession() {
        if (bingToken != null && System.currentTimeMillis() - bingAt < 10 * 60 * 1000L) return true;
        HttpURLConnection conn = null;
        try {
            java.net.CookieManager cookies = new java.net.CookieManager();
            java.net.CookieHandler.setDefault(cookies);

            conn = (HttpURLConnection) new URL("https://cn.bing.com/translator").openConnection();
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("User-Agent", UA);
            conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9");
            if (conn.getResponseCode() >= 400) return false;
            String html = readAll(conn.getInputStream());

            java.util.regex.Matcher ig =
                    java.util.regex.Pattern.compile("IG:\"([^\"]+)\"").matcher(html);
            java.util.regex.Matcher iid =
                    java.util.regex.Pattern.compile("data-iid=\"([^\"]+)\"").matcher(html);
            java.util.regex.Matcher abuse = java.util.regex.Pattern
                    .compile("params_AbusePreventionHelper\\s*=\\s*\\[([0-9]+),\"([^\"]+)\"")
                    .matcher(html);
            if (!ig.find() || !iid.find() || !abuse.find()) return false;

            bingIg = ig.group(1);
            bingIid = iid.group(1);
            bingKey = abuse.group(1);
            bingToken = abuse.group(2);
            bingAt = System.currentTimeMillis();
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** Bing 中国站：页面里取 IG/IID/token，再调 ttranslatev3。质量比 MyMemory 好一档。 */
    private static String bingTranslate(String text) {
        if (!bingSession()) return null;
        HttpURLConnection conn = null;
        try {
            String url = "https://cn.bing.com/ttranslatev3?isVertical=1&&IG=" + bingIg + "&IID=" + bingIid + ".1";
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(12000);
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            conn.setRequestProperty("User-Agent", UA);
            conn.setRequestProperty("Referer", "https://cn.bing.com/translator");
            conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9");

            String body = "fromLang=ja&to=zh-Hans&text=" + java.net.URLEncoder.encode(text, "UTF-8")
                    + "&token=" + java.net.URLEncoder.encode(bingToken, "UTF-8")
                    + "&key=" + bingKey;
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.getBytes(StandardCharsets.UTF_8));
            }

            if (conn.getResponseCode() >= 400) {
                bingToken = null;
                return null;
            }
            JSONArray arr = new JSONArray(readAll(conn.getInputStream()));
            return arr.getJSONObject(0).getJSONArray("translations").getJSONObject(0).getString("text");
        } catch (Exception e) {
            bingToken = null;
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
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

    /**
     * 清理译文。
     * 注意：**不能在这里只留第一行** —— 多行台词翻出来本身就是多行，
     * 以前一刀切掉换行后面的内容，就是「多行只显示一行」的另一半原因。
     * 现在的做法：去掉空行、每行 trim、最多留 3 行。
     */
    private static String clean(String raw) {
        if (raw == null) return null;
        String text = raw.replace("\r", "").trim();
        StringBuilder sb = new StringBuilder();
        int kept = 0;
        for (String part : text.split("\n")) {
            String line = part.trim();
            if (line.isEmpty()) continue;
            if (kept > 0) sb.append('\n');
            sb.append(line);
            if (++kept >= 3) break;
        }
        text = sb.toString();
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
