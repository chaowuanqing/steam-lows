package com.chaowuanqing.screeningo;

/** 翻译引擎占位：里程碑 1 先用「【译】原文」验证整条链路，后面换成离线模型 / 中转。 */
final class TranslateEngine {

    private TranslateEngine() {}

    static String translate(String source) {
        if (source == null || source.isEmpty()) return source;
        return "【译】" + source;
    }
}
