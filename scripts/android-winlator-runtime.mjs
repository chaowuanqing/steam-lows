// 把 Winlator 运行时（Wine + Box64 + XServer + 原生渲染库 + rootfs 资源）内置进穗织工坊 App。
// 来源：wowmancode/vst-bridge-android 固定提交（已完整导入 brunodev85/winlator 运行时）。
// 做法：Winlator Java/资源/原生 cpp/assets 放进 app 模块；app namespace 改为 com.winlator，
// 这样 Winlator 源码里的 com.winlator.R 可以直接编译（R 字段是 final 常量）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ANDROID = path.join(ROOT, 'android');
const APP = path.join(ANDROID, 'app');
const MAIN = path.join(APP, 'src', 'main');
const APP_ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8')).appId;
const WIN_ID = 'com.winlator';
const COMMIT = 'b09be5fa91805c195da25084e532b66622c232e0';
const URL = `https://codeload.github.com/wowmancode/vst-bridge-android/tar.gz/${COMMIT}`;
const SRCROOT = `/tmp/vst-bridge-android-${COMMIT}/app/src/main`;

function sh(cmd, args) { execFileSync(cmd, args, { stdio: 'inherit' }); }
function copyDir(src, dst) {
  if (!fs.existsSync(src)) throw new Error('missing ' + src);
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

if (!fs.existsSync(ANDROID) || !fs.existsSync(APP)) {
  console.error('[winlator] 缺少 android 工程，请先 npx cap add android');
  process.exit(1);
}

// 下载含完整 Winlator 运行时的参考工程（缓存到 /tmp）
const tarball = '/tmp/vst-bridge-android.tar.gz';
if (!fs.existsSync(SRCROOT)) {
  console.log('[winlator] 下载 Winlator runtime 源包…');
  sh('curl', ['-fsSL', '--retry', '5', '--retry-delay', '3', URL, '-o', tarball]);
  sh('tar', ['-xzf', tarball, '-C', '/tmp']);
}
for (const need of ['java/com/winlator', 'res', 'cpp', 'assets']) {
  if (!fs.existsSync(path.join(SRCROOT, need))) {
    console.error('[winlator] 源包里缺 ' + need);
    process.exit(1);
  }
}

// ---------- 1. Winlator Java 源码放 app 模块（和宿主同 dex） ----------
fs.rmSync(path.join(MAIN, 'java', 'com', 'winlator'), { recursive: true, force: true });
copyDir(path.join(SRCROOT, 'java/com/winlator'), path.join(MAIN, 'java/com/winlator'));
// ---------- 1.1 ProcessHelper 执行失败要留日志（原来 catch 静默，失败时界面只会一直转圈） ----------
{
  const phPath = path.join(MAIN, 'java', 'com', 'winlator', 'core', 'ProcessHelper.java');
  if (fs.existsSync(phPath)) {
    let ph = fs.readFileSync(phPath, 'utf8');
    if (ph.includes('catch (Exception e) {}') && !ph.includes('WinlatorExec')) {
      ph = ph.replace('catch (Exception e) {}',
        'catch (Exception e) { android.util.Log.e("WinlatorExec", "process start failed: " + command, e); }');
      fs.writeFileSync(phPath, ph);
      console.log('[winlator] ProcessHelper: 执行失败会写 logcat(WinlatorExec)');
    } else if (!ph.includes('WinlatorExec')) {
      console.warn('[winlator] ProcessHelper 的 catch 片段没匹配到，跳过');
    }
  }
}


// ---------- 1.2 LocaleHelper：中文/日文/韩文系统要给出对应 ANSI 代码页（否则中文路径会变 ???? → File not found） ----------
{
  const lhPath = path.join(MAIN, 'java', 'com', 'winlator', 'core', 'LocaleHelper.java');
  if (fs.existsSync(lhPath)) {
    let lh = fs.readFileSync(lhPath, 'utf8');
    const la = '    public static void setEnvVars(EnvVars envVars) {\n        Locale locale = Locale.getDefault();\n';
    if (!lh.includes('zh_CN.UTF-8') && lh.includes(la)) {
      lh = lh.replace(la, la + '        String lang = locale.getLanguage();\n        if (lang.equals("zh")) { envVars.put("LC_ALL", "zh_CN.UTF-8"); return; }\n        if (lang.equals("ja")) { envVars.put("LC_ALL", "ja_JP.UTF-8"); return; }\n        if (lang.equals("ko")) { envVars.put("LC_ALL", "ko_KR.UTF-8"); return; }\n');
      fs.writeFileSync(lhPath, lh);
      console.log('[winlator] LocaleHelper: zh/ja/ko 使用对应代码页');
    } else if (!lh.includes('zh_CN.UTF-8')) {
      console.warn('[winlator] LocaleHelper.setEnvVars 片段没匹配到，跳过');
    }
  }
}

// ---------- 1.3 getWineStartCommand：把完整 exe 路径交给 winhandler（原来把文件名带引号传过去，winhandler 拿到的参数带字面引号，ShellExecuteExA 找不到文件） ----------
{
  const xsPath = path.join(MAIN, 'java', 'com', 'winlator', 'XServerDisplayActivity.java');
  if (fs.existsSync(xsPath)) {
    let xs = fs.readFileSync(xsPath, 'utf8');
    const xsOld = "cmdArgs = \"/dir \"+StringUtils.escapeDOSPath(execDir)+\" \\\"\"+filename+\"\\\"\"+execArgs;";
    const xsNew = "cmdArgs = \"/dir \"+StringUtils.escapeDOSPath(execDir)+\" \"+execPath.replace(\" \", \"\\\\ \")+execArgs;";
    if (xs.includes(xsOld)) {
      xs = xs.replace(xsOld, xsNew);
      fs.writeFileSync(xsPath, xs);
      console.log('[winlator] getWineStartCommand: exec_path 改为传完整路径');
    } else if (!xs.includes('execPath.replace(')) {
      console.warn('[winlator] getWineStartCommand 片段没匹配到，跳过');
    }
  }
}

// ---------- 1.4 GLXExtension 调试日志（确认 GLX 内容有没有回读进 drawable） ----------
{
  const glxPath = path.join(MAIN, 'java', 'com', 'winlator', 'xserver', 'extensions', 'GLXExtension.java');
  if (fs.existsSync(glxPath)) {
    let g = fs.readFileSync(glxPath, 'utf8');
    const marker = 'private boolean updateWindowContent(int drawableId, short width, short height, boolean flipY) {';
    if (g.includes(marker) && !g.includes('SZGX')) {
      g = g.replace(marker, marker + '\n        { Drawable _d = xServer.drawableManager.getDrawable(drawableId); System.err.println("[SZGX] updateWindowContent id=" + drawableId + " content=" + width + "x" + height + " drawable=" + (_d != null ? (_d.width + "x" + _d.height) : "null")); }');
      g = g.replace('if (drawable.width != width || drawable.height != height) return false;', 'if (drawable.width != width || drawable.height != height) { System.err.println("[SZGX] size mismatch drawable=" + drawable.width + "x" + drawable.height + " content=" + width + "x" + height); return false; }');
      fs.writeFileSync(glxPath, g);
      console.log('[winlator] GLXExtension debug logging added');
    }
  }
}

// ---------- 2. 原生 cpp / jniLibs / assets ----------
fs.rmSync(path.join(MAIN, 'cpp'), { recursive: true, force: true });
copyDir(path.join(SRCROOT, 'cpp'), path.join(MAIN, 'cpp'));
if (fs.existsSync(path.join(SRCROOT, 'jniLibs'))) {
  copyDir(path.join(SRCROOT, 'jniLibs'), path.join(MAIN, 'jniLibs'));
}
// assets：不覆盖已有 public / capacitor 配置，只并入 Winlator 运行时资源
function mergeDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) mergeDir(s, d);
    else if (!fs.existsSync(d)) fs.copyFileSync(s, d);
    else fs.copyFileSync(s, d); // 同名运行时资源覆盖旧的；public 等不应冲突
  }
}
mergeDir(path.join(SRCROOT, 'assets'), path.join(MAIN, 'assets'));
// ---------- 1.6 gladiorenderer：移植 Winlator 上游 PR #63（DDraw/D3D9 窗口黑屏/全屏翻转修复） ----------
{
  const GD = path.join(MAIN, 'cpp', 'gladiorenderer');
  const patchFile = (rel, pairs) => {
    const p = path.join(GD, rel);
    if (!fs.existsSync(p)) { console.warn('[gladio] 缺文件', rel); return; }
    let s = fs.readFileSync(p, 'utf8');
    for (const [oldS, newS] of pairs) {
      if (s.includes(oldS)) s = s.replace(oldS, newS);
      else console.warn('[gladio] 片段没匹配', rel, oldS.slice(0, 40));
    }
    fs.writeFileSync(p, s);
  };
  patchFile("include/gl_context.h", [["    GLuint savedDSATarget;\n    GLuint savedDSAId;\n} GLContext;", "    GLuint savedDSATarget;\n    GLuint savedDSAId;\n\n    int currentWindowId;\n} GLContext;"], ["extern pthread_mutex_t glx_context_mutex;", "extern void gd_presentIfFrontBufferBound(GLContext* context);\n\nextern pthread_mutex_t glx_context_mutex;"]]);
  patchFile("src/gl_context.c", [["#include \"gl_context.h\"", "#include <stdio.h>\n#include <stdlib.h>\n#include <time.h>\n#include \"gl_context.h\""], ["static void setCurrentRenderWindow(GLContext* context, int windowId) {\n    if (windowId == 0) return;\n    JMethods* jmethods = &context->jmethods;\n    (*jmethods->env)->CallVoidMethod(jmethods->env, jmethods->obj, jmethods->clearWindowContent, windowId);\n\n    bool hasDisplayBuffers = currentRenderer->displayBuffers[0] > 0 && currentRenderer->displayBuffers[1] > 0;\n    if (hasDisplayBuffers) return;\n\n    short width;\n    short height;\n    getWindowSize(&context->jmethods, windowId, &width, &height);\n    if (width == 0 || height == 0) return;\n\n    bool resized = currentRenderer->displaySize[0] != width || currentRenderer->displaySize[1] != height;\n    currentRenderer->displaySize[0] = width;\n    currentRenderer->displaySize[1] = height;\n\n    if (resized) destroyDisplayBufAttachments(context);\n    createDisplayBufAttachments(context);\n    createDisplayBuffers(context);\n\n    ARRAYS_FILL(currentRenderer->clientState.framebuffer, MAX_FRAMEBUFFER_TARGETS, 0);\n    GLRenderer_setDrawBuffer(currentRenderer, GL_BACK);\n\n    GLTexture* texture = currentRenderer->clientState.texture[indexOfGLTarget(GL_TEXTURE_2D)];\n    glBindTexture(GL_TEXTURE_2D, texture ? texture->id : 0);\n\n    glViewport(0, 0, width, height);\n    glScissor(0, 0, width, height);\n    currentRenderer->swapBuffers = true;\n}", "static void setCurrentRenderWindow(GLContext* context, int windowId) {\n    if (windowId == 0) return;\n    JMethods* jmethods = &context->jmethods;\n\n    short width;\n    short height;\n    getWindowSize(jmethods, windowId, &width, &height);\n    if (width == 0 || height == 0) return;\n\n    bool resized = currentRenderer->displaySize[0] != width || currentRenderer->displaySize[1] != height;\n    context->currentWindowId = windowId;\n    bool hasDisplayBuffers = currentRenderer->displayBuffers[0] > 0 && currentRenderer->displayBuffers[1] > 0;\n    if (hasDisplayBuffers && !resized) return;\n\n    currentRenderer->displaySize[0] = width;\n    currentRenderer->displaySize[1] = height;\n\n    if (hasDisplayBuffers) {\n        destroyDisplayBuffers();\n        destroyDisplayBufAttachments(context);\n    }\n    createDisplayBufAttachments(context);\n    createDisplayBuffers(context);\n\n    ARRAYS_FILL(currentRenderer->clientState.framebuffer, MAX_FRAMEBUFFER_TARGETS, 0);\n    GLRenderer_setDrawBuffer(currentRenderer, GL_BACK);\n\n    GLTexture* texture = currentRenderer->clientState.texture[indexOfGLTarget(GL_TEXTURE_2D)];\n    glBindTexture(GL_TEXTURE_2D, texture ? texture->id : 0);\n\n    glViewport(0, 0, width, height);\n    glScissor(0, 0, width, height);\n    currentRenderer->swapBuffers = true;\n}"], ["static void swapDisplayBuffers(GLContext* context, int drawableId) {\n    GLuint framebuffer = currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_FRAMEBUFFER)];\n    GLuint drawFramebuffer = currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_DRAW_FRAMEBUFFER)];\n    if (framebuffer != drawFramebuffer) GLFramebuffer_bind(GL_FRAMEBUFFER, drawFramebuffer);\n\n    JMethods* jmethods = &context->jmethods;\n    bool result = (*jmethods->env)->CallBooleanMethod(jmethods->env, jmethods->obj, jmethods->updateWindowContent, drawableId, currentRenderer->displaySize[0], currentRenderer->displaySize[1], JNI_TRUE);\n    if (result) {\n        if (currentRenderer->swapBuffers) {\n            SWAP(currentRenderer->displayBuffers[0], currentRenderer->displayBuffers[1], GLuint);\n            GLRenderer_setDrawBuffer(currentRenderer, GL_BACK);\n        }\n\n        GLTexture* texture = currentRenderer->clientState.texture[indexOfGLTarget(GL_TEXTURE_2D)];\n        glBindTexture(GL_TEXTURE_2D, texture ? texture->id : 0);\n    }\n    else {\n        destroyDisplayBuffers();\n        destroyDisplayBufAttachments(context);\n        setCurrentRenderWindow(context, drawableId);\n    }\n}", "static void swapDisplayBuffers(GLContext* context, int drawableId) {\n    GLuint framebuffer = currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_FRAMEBUFFER)];\n    GLuint drawFramebuffer = currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_DRAW_FRAMEBUFFER)];\n    if (framebuffer != drawFramebuffer) GLFramebuffer_bind(GL_FRAMEBUFFER, drawFramebuffer);\n\n    GLuint readFramebuffer = currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_READ_FRAMEBUFFER)];\n    GLuint displayBuffer = currentRenderer->displayBuffers[0];\n    bool readSourceOverridden = displayBuffer > 0 && readFramebuffer != displayBuffer;\n    if (readSourceOverridden) GLFramebuffer_bind(GL_READ_FRAMEBUFFER, displayBuffer);\n    {\n        unsigned char* dbg = (unsigned char*)malloc(640 * 480 * 4);\n        if (dbg) {\n            int nz[2] = {0, 0};\n            for (int k = 0; k < 2; k++) {\n                GLuint db = currentRenderer->displayBuffers[k];\n                if (db > 0) {\n                    GLFramebuffer_bind(GL_READ_FRAMEBUFFER, db);\n                    glReadPixels(0, 0, 640, 480, GL_RGBA, GL_UNSIGNED_BYTE, dbg);\n                    for (int i = 0; i < 640 * 480 * 4; i += 4) if (dbg[i] | dbg[i + 1] | dbg[i + 2]) nz[k]++;\n                }\n            }\n            static FILE* swf = NULL;\n            if (!swf) swf = fopen(\"/sdcard/Download/swaplog.txt\", \"w\");\n            if (swf) { fprintf(swf, \"present db0nz=%d db1nz=%d%c\", nz[0], nz[1], 10); fflush(swf); }\n            free(dbg);\n        }\n        if (readSourceOverridden) GLFramebuffer_bind(GL_READ_FRAMEBUFFER, readFramebuffer);\n        if (displayBuffer > 0) GLFramebuffer_bind(GL_READ_FRAMEBUFFER, displayBuffer);\n    }\n\n\n    JMethods* jmethods = &context->jmethods;\n    short width = currentRenderer->displaySize[0];\n    short height = currentRenderer->displaySize[1];\n    short w2 = 0, h2 = 0;\n    getWindowSize(jmethods, drawableId, &w2, &h2);\n    if (w2 > 0 && h2 > 0) { width = w2; height = h2; }\n    bool result = (*jmethods->env)->CallBooleanMethod(jmethods->env, jmethods->obj, jmethods->updateWindowContent, drawableId, width, height, JNI_TRUE);\n    if (result) {\n        if (readSourceOverridden) GLFramebuffer_bind(GL_READ_FRAMEBUFFER, readFramebuffer);\n        if (currentRenderer->swapBuffers) {\n            SWAP(currentRenderer->displayBuffers[0], currentRenderer->displayBuffers[1], GLuint);\n            GLRenderer_setDrawBuffer(currentRenderer, GL_BACK);\n        }\n\n        GLTexture* texture = currentRenderer->clientState.texture[indexOfGLTarget(GL_TEXTURE_2D)];\n        glBindTexture(GL_TEXTURE_2D, texture ? texture->id : 0);\n    }\n    else {\n        destroyDisplayBuffers();\n        destroyDisplayBufAttachments(context);\n        setCurrentRenderWindow(context, drawableId);\n    }\n}"], ["static bool isCanDrawImmediate(short requestCode) {", "void gd_presentIfFrontBufferBound(GLContext* context) {\n    if (!currentRenderer || currentRenderer->displayBuffers[0] == 0 || context->currentWindowId == 0) return;\n    GLuint drawFramebuffer = currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_DRAW_FRAMEBUFFER)];\n    if (drawFramebuffer != currentRenderer->displayBuffers[0]) return;\n\n    static uint64_t lastPresentNs = 0;\n    struct timespec ts;\n    clock_gettime(CLOCK_MONOTONIC, &ts);\n    uint64_t nowNs = (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;\n    if (lastPresentNs != 0 && nowNs - lastPresentNs < 6000000ull) return;\n    lastPresentNs = nowNs;\n\n    swapDisplayBuffers(context, context->currentWindowId);\n}\n\nstatic bool isCanDrawImmediate(short requestCode) {"]]);
  patchFile("src/gl_renderer.c", [["    int framebuffer;\n    if (drawBuffer == GL_FRONT) {\n        framebuffer = renderer->displayBuffers[0];\n        renderer->swapBuffers = false;\n    }\n    else framebuffer = renderer->displayBuffers[1];\n\n    if (framebuffer != renderer->clientState.framebuffer[indexOfGLTarget(GL_FRAMEBUFFER)]) {\n        GLFramebuffer_bind(GL_FRAMEBUFFER, framebuffer);\n    }", "    int framebuffer;\n    if (drawBuffer == GL_FRONT) {\n        framebuffer = renderer->displayBuffers[0];\n        renderer->swapBuffers = false;\n    }\n    else framebuffer = renderer->displayBuffers[1];\n\n    if (framebuffer != renderer->clientState.framebuffer[indexOfGLTarget(GL_DRAW_FRAMEBUFFER)]) {\n        GLFramebuffer_bind(GL_DRAW_FRAMEBUFFER, framebuffer);\n    }"]]);
  patchFile("src/request_handler.c", [["#include \"arb_program.h\"\n\n#define MSG_DEBUG_UNIMPLEMENTED_FUNC \"%s not implemented yet\"", "#include \"arb_program.h\"\n\n#include <stdio.h>\n#include <stdarg.h>\n\nstatic void gldbg(const char* fmt, ...) {\n    va_list ap;\n    va_start(ap, fmt);\n    FILE* f = fopen(\"/sdcard/Download/glx34.txt\", \"a\");\n    if (f) { vfprintf(f, fmt, ap); fputc(10, f); fclose(f); }\n    va_end(ap);\n}\n\n#define MSG_DEBUG_UNIMPLEMENTED_FUNC \"%s not implemented yet\""], ["void gd_handle_glFlush(GLContext* context) {\n    glFlush();\n}", "void gd_handle_glFlush(GLContext* context) {\n    glFlush();\n    gd_presentIfFrontBufferBound(context);\n}"], ["    glBlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter);\n}", "    glBlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter);\n    gd_presentIfFrontBufferBound(context);\n}"], ["void gd_handle_glFinish(GLContext* context) {\n    glFinish();\n\n    gl_send(context->clientRing, REQUEST_CODE_GL_FINISH, NULL, 0);\n}", "void gd_handle_glFinish(GLContext* context) {\n    glFinish();\n    gd_presentIfFrontBufferBound(context);\n\n    gl_send(context->clientRing, REQUEST_CODE_GL_FINISH, NULL, 0);\n}"], ["void gd_handle_glBindFramebuffer(GLContext* context) {\n    GLenum target = ArrayBuffer_getInt(&context->inputBuffer);\n    GLuint framebuffer = ArrayBuffer_getInt(&context->inputBuffer);\n\n    GLFramebuffer_bind(target, framebuffer);\n}", "void gd_handle_glBindFramebuffer(GLContext* context) {\n    GLenum target = ArrayBuffer_getInt(&context->inputBuffer);\n    GLuint framebuffer = ArrayBuffer_getInt(&context->inputBuffer);\n\n    GLFramebuffer_bind(target, framebuffer);\n    {\n        GLint gr = 0, gd = 0;\n        glGetIntegerv(GL_READ_FRAMEBUFFER_BINDING, &gr);\n        glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &gd);\n        gldbg(\"BindFB t=0x%x id=%u state=%u,%u,%u glread=%d gldraw=%d\", (unsigned)target, framebuffer, currentRenderer->clientState.framebuffer[0], currentRenderer->clientState.framebuffer[1], currentRenderer->clientState.framebuffer[2], (int)gr, (int)gd);\n    }\n}"], ["void gd_handle_glDrawBuffer(GLContext* context) {\n    GLenum buf = ArrayBuffer_getInt(&context->inputBuffer);\n\n    GLRenderer_setDrawBuffer(currentRenderer, buf);\n}", "void gd_handle_glDrawBuffer(GLContext* context) {\n    GLenum buf = ArrayBuffer_getInt(&context->inputBuffer);\n\n    GLRenderer_setDrawBuffer(currentRenderer, buf);\n    {\n        GLint gd = 0;\n        glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &gd);\n        gldbg(\"DrawBuffer buf=0x%x state=%u,%u,%u gldraw=%d\", (unsigned)buf, currentRenderer->clientState.framebuffer[0], currentRenderer->clientState.framebuffer[1], currentRenderer->clientState.framebuffer[2], (int)gd);\n    }\n}"], ["void gd_handle_glReadBuffer(GLContext* context) {\n    GLenum src = ArrayBuffer_getInt(&context->inputBuffer);\n\n    GLFramebuffer_setReadBuffer(src);\n}", "void gd_handle_glReadBuffer(GLContext* context) {\n    GLenum src = ArrayBuffer_getInt(&context->inputBuffer);\n\n    GLFramebuffer_setReadBuffer(src);\n    {\n        GLint gr = 0;\n        glGetIntegerv(GL_READ_FRAMEBUFFER_BINDING, &gr);\n        gldbg(\"ReadBuffer src=0x%x state=%u,%u,%u glread=%d\", (unsigned)src, currentRenderer->clientState.framebuffer[0], currentRenderer->clientState.framebuffer[1], currentRenderer->clientState.framebuffer[2], (int)gr);\n    }\n}"], ["    glBlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter);\n    gd_presentIfFrontBufferBound(context);", "    {\n        GLint gr = 0, gd = 0;\n        glGetIntegerv(GL_READ_FRAMEBUFFER_BINDING, &gr);\n        glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &gd);\n        gldbg(\"Blit %d,%d-%d,%d -> %d,%d-%d,%d mask=0x%x state=%u,%u,%u glread=%d gldraw=%d\", (int)srcX0, (int)srcY0, (int)srcX1, (int)srcY1, (int)dstX0, (int)dstY0, (int)dstX1, (int)dstY1, (unsigned)mask, currentRenderer->clientState.framebuffer[0], currentRenderer->clientState.framebuffer[1], currentRenderer->clientState.framebuffer[2], (int)gr, (int)gd);\n    }\n    glBlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter);\n    gd_presentIfFrontBufferBound(context);"], ["    target = parseTexTarget(target);\n    GLBuffer* pixelUnpackBuffer = GLBuffer_getBound(GL_PIXEL_UNPACK_BUFFER);", "    target = parseTexTarget(target);\n    GLBuffer* pixelUnpackBuffer = GLBuffer_getBound(GL_PIXEL_UNPACK_BUFFER);\n    {\n        GLTexture* t = GLTexture_getBound(target);\n        gldbg(\"TexSub w=%d h=%d tex=%u\", (int)width, (int)height, t ? t->id : 0);\n    }"]]);
  patchFile("src/gl_framebuffer.c", [["GLFramebuffer* GLFramebuffer_getBound(GLenum target) {\n    GLX_CONTEXT_LOCK();\n    GLuint id = currentRenderer->clientState.framebuffer[indexOfGLTarget(target)];\n    GLFramebuffer* framebuffer = SparseArray_get(currentRenderer->clientState.framebuffers, id);\n    GLX_CONTEXT_UNLOCK();\n    return framebuffer;\n}", "GLFramebuffer* GLFramebuffer_getBound(GLenum target) {\n    GLX_CONTEXT_LOCK();\n    GLuint id = currentRenderer->clientState.framebuffer[indexOfGLTarget(target)];\n    if (id == 0) id = currentRenderer->displayBuffers[1];\n    GLFramebuffer* framebuffer = SparseArray_get(currentRenderer->clientState.framebuffers, id);\n    if (!framebuffer) framebuffer = createNamedFramebuffer(id);\n    GLX_CONTEXT_UNLOCK();\n    return framebuffer;\n}"], ["void GLFramebuffer_delete(GLuint id) {\n    for (int i = 0; i < MAX_FRAMEBUFFER_TARGETS; i++) {\n        if (id == currentRenderer->clientState.framebuffer[i]) {\n            GLFramebuffer_bind(GL_FRAMEBUFFER, 0);\n        }\n    }\n\n    GLX_CONTEXT_LOCK();\n    GLFramebuffer* framebuffer = SparseArray_get(currentRenderer->clientState.framebuffers, id);\n    if (framebuffer && framebuffer->ownerId == currentRenderer->contextId) {\n        glDeleteFramebuffers(1, &framebuffer->id);\n        SparseArray_remove(currentRenderer->clientState.framebuffers, id);\n        free(framebuffer);\n    }\n    GLX_CONTEXT_UNLOCK();\n}", "void GLFramebuffer_delete(GLuint id) {\n    GLX_CONTEXT_LOCK();\n    for (int i = 0; i < MAX_FRAMEBUFFER_TARGETS; i++) {\n        if (id == currentRenderer->clientState.framebuffer[i]) currentRenderer->clientState.framebuffer[i] = 0;\n    }\n    GLFramebuffer* framebuffer = SparseArray_get(currentRenderer->clientState.framebuffers, id);\n    if (framebuffer && framebuffer->ownerId == currentRenderer->contextId) {\n        glDeleteFramebuffers(1, &framebuffer->id);\n        SparseArray_remove(currentRenderer->clientState.framebuffers, id);\n        free(framebuffer);\n    }\n    GLX_CONTEXT_UNLOCK();\n}"]]);
  const drawablePath = path.join(MAIN, 'java', 'com', 'winlator', 'xserver', 'Drawable.java');
  if (fs.existsSync(drawablePath)) {
    let ds = fs.readFileSync(drawablePath, 'utf8');
    const oldForce = "    public void forceUpdate() {\n        if (!offscreenStorage) {\n            texture.setNeedsUpdate(true);\n            if (onDrawListener != null) onDrawListener.run();\n        }\n    }";
    const newForce = "    public void forceUpdate() {\n        texture.setNeedsUpdate(true);\n        if (onDrawListener != null) onDrawListener.run();\n    }";
    if (ds.includes(oldForce)) { ds = ds.replace(oldForce, newForce); fs.writeFileSync(drawablePath, ds); }
    else console.warn('[gladio] Drawable.forceUpdate 片段没匹配');
  }
  const phPath = path.join(MAIN, 'java', 'com', 'winlator', 'core', 'ProcessHelper.java');
  if (fs.existsSync(phPath)) {
    let ph = fs.readFileSync(phPath, 'utf8');
    const oldOut = "if (debugCallbacks.isEmpty()) processBuilder.redirectOutput(new File(\"/dev/null\")).redirectErrorStream(true);";
    const newOut = "if (debugCallbacks.isEmpty()) { try { processBuilder.redirectOutput(ProcessBuilder.Redirect.appendTo(new File(\"/sdcard/Download/wine_out.log\"))).redirectErrorStream(true); } catch (Exception e) { processBuilder.redirectOutput(new File(\"/dev/null\")).redirectErrorStream(true); } }";
    if (ph.includes(oldOut)) { ph = ph.replace(oldOut, newOut); fs.writeFileSync(phPath, ph); }
    else console.warn('[winlator] ProcessHelper redirect 片段没匹配');
  }
  console.log('[gladio] PR#63 port applied');
}

// ---------- 2.5 Winlator 运行时里的 /data/data/com.winlator 换成我们的包名（必须等长，逐字节原地替换） ----------
if (APP_ID.length !== WIN_ID.length) {
  throw new Error('[winlator] applicationId 必须与 com.winlator 等长（12 字符），当前=' + APP_ID);
}
if (APP_ID !== WIN_ID) {
  const patchPy = [
    'import os,sys',
    'root,old,new=sys.argv[1],sys.argv[2].encode(),sys.argv[3].encode()',
    'assert len(old)==len(new)',
    'n=0',
    'for dp,dn,fn in os.walk(root):',
    '    for f in fn:',
    '        p=os.path.join(dp,f)',
    '        if os.path.islink(p) or not os.path.isfile(p): continue',
    '        try:',
    '            d=open(p,"rb").read()',
    '        except Exception:',
    '            continue',
    '        if old in d:',
    '            n+=d.count(old)',
    '            open(p,"r+b").write(d.replace(old,new))',
    'import shutil',
    'loc=os.path.join(root,"usr/lib/locale")',
    'src=os.path.join(loc,"en_US.utf8")',
    'if os.path.isdir(src):',
    '    for ln in ["zh_CN.utf8","ja_JP.utf8","ko_KR.utf8"]:',
    '        dd=os.path.join(loc,ln)',
    '        if not os.path.exists(dd): shutil.copytree(src,dd)',
    '    print("locale aliases added")',
    'print("replaced",n)',
  ].join('\n');
  const patchArchive = (rel) => {
    const file = path.join(MAIN, 'assets', rel);
    if (!fs.existsSync(file)) { console.log('[winlator] 跳过不存在的', rel); return; }
    const tmp = fs.mkdtempSync('/tmp/szwin-');
    sh('tar', ['--zstd', '-xf', file, '-C', tmp]);
    const out = execFileSync('python3', ['-c', patchPy, tmp, WIN_ID, APP_ID], { encoding: 'utf8' });
    console.log('[winlator] 路径替换', rel, out.trim());
    const tmpFile = file + '.new';
    execFileSync('bash', ['-c', 'ZSTD_CLEVEL=19 tar --zstd -cf "$0" -C "$1" .', tmpFile, tmp], { stdio: 'inherit' });
    fs.renameSync(tmpFile, file);
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  const walkTz = (dir) => {
    let out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) out = out.concat(walkTz(p));
      else if (e.name.endsWith('.tzst')) out.push(p);
    }
    return out;
  };
  for (const f of walkTz(path.join(MAIN, 'assets'))) patchArchive(path.relative(path.join(MAIN, 'assets'), f));
}


// ---------- 3. 资源：只并入 Winlator 的（跳过 vst-bridge 自己的主题/颜色/图标/FileProvider） ----------
const RES = path.join(SRCROOT, 'res');
const DST_RES = path.join(MAIN, 'res');
const skipRes = (rel) => {
  const r = rel.replace(/\\/g, '/');
  if (r === 'values/styles.xml' || r === 'values/colors.xml' || r === 'values-v27/styles.xml') return true;
  if (r === 'xml/file_paths.xml') return true;
  if (/^mipmap[^/]*\/ic_launcher/.test(r)) return true;
  return false;
};
function copyRes(srcDir, rel) {
  for (const e of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const rel2 = rel ? rel + '/' + e.name : e.name;
    if (skipRes(rel2)) continue;
    const s = path.join(srcDir, e.name), d = path.join(DST_RES, rel2);
    if (e.isDirectory()) copyRes(s, rel2);
    else {
      fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.copyFileSync(s, d);
    }
  }
}
copyRes(RES, '');

// 去重：宿主自己的 app_name / ic_launcher_background 保留，删掉 Winlator 同名资源
const wlStrings = path.join(DST_RES, 'values', 'winlator_strings.xml');
if (fs.existsSync(wlStrings)) {
  let x = fs.readFileSync(wlStrings, 'utf8');
  x = x.replace(/[ \t]*<string name="app_name"[^>]*>[\s\S]*?<\/string>\s*/g, '');
  fs.writeFileSync(wlStrings, x);
}
const wlBg = path.join(DST_RES, 'values', 'winlator_ic_launcher_background.xml');
if (fs.existsSync(wlBg)) fs.rmSync(wlBg, { force: true });

// 合并 Winlator 的 FileProvider 路径（保持我们自己的 external/cache 路径）
const fp = path.join(DST_RES, 'xml', 'file_paths.xml');
if (fs.existsSync(fp)) {
  let x = fs.readFileSync(fp, 'utf8');
  if (!x.includes('winlator_files')) {
    x = x.replace('</paths>', '    <files-path name="winlator_files" path="." />\n</paths>');
    fs.writeFileSync(fp, x);
  }
}

// ---------- 4. app namespace 改为 com.winlator；manifest MainActivity 改全限定名 ----------
const appGradle = path.join(APP, 'build.gradle');
let ag = fs.readFileSync(appGradle, 'utf8');
ag = ag.replace(/namespace\s+["'][^"']+["']/, 'namespace "com.winlator"');
// 原生 cpp + NDK + 只保留 arm64（Winlator 官方只支持 arm64-v8a）
if (!ag.includes("src/main/cpp/CMakeLists.txt")) {
  ag = ag.replace(/android\s*\{/, `android {
    ndkVersion '24.0.8215888'
    externalNativeBuild {
        cmake {
            path 'src/main/cpp/CMakeLists.txt'
            version '3.22.1'
        }
    }`);
}
// Winlator 官方运行时只有 arm64-v8a；把 android-abi.mjs 加的双 ABI 收窄
ag = ag.replace(/abiFilters\s+['"]arm64-v8a['"]\s*,\s*['"]armeabi-v7a['"]/, "abiFilters 'arm64-v8a'");
// Winlator 源码/主题需要的依赖（app 模块，不是插件模块）
const extraDeps = [
  "implementation 'com.google.android.material:material:1.4.0'",
  "implementation 'androidx.preference:preference:1.2.1'",
  "implementation 'com.github.luben:zstd-jni:1.5.2-3@aar'",
  "implementation 'org.tukaani:xz:1.10'",
  "implementation 'org.apache.commons:commons-compress:1.27.1'",
];
const depAnchor = 'dependencies {';
const depIdx = ag.lastIndexOf(depAnchor);
if (depIdx >= 0) {
  const add = extraDeps.filter((d) => !ag.includes(d)).join('\n    ');
  if (add) ag = ag.slice(0, depIdx + depAnchor.length) + '\n    ' + add + ag.slice(depIdx + depAnchor.length);
}
fs.writeFileSync(appGradle, ag);

const vars = path.join(ANDROID, 'variables.gradle');
if (fs.existsSync(vars)) {
  let v = fs.readFileSync(vars, 'utf8');
  v = v.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 26');
  v = v.replace(/compileSdkVersion\s*=\s*\d+/, 'compileSdkVersion = 35');
  v = v.replace(/targetSdkVersion\s*=\s*\d+/, 'targetSdkVersion = 28');
  fs.writeFileSync(vars, v);
}

const props = path.join(ANDROID, 'gradle.properties');
if (fs.existsSync(props)) {
  let p = fs.readFileSync(props, 'utf8');
  if (!/android\.nonFinalResIds\s*=/.test(p)) p += '\nandroid.nonFinalResIds=false\nandroid.nonTransitiveRClass=false\n';
  fs.writeFileSync(props, p);
}

const manifestPath = path.join(MAIN, 'AndroidManifest.xml');
let m = fs.readFileSync(manifestPath, 'utf8');
m = m.replace(/android:name="\.MainActivity"/g, 'android:name="' + APP_ID + '.MainActivity"');
if (!m.includes('com.winlator.MainActivity')) {
  const activities = `
        <activity
            android:name="com.winlator.MainActivity"
            android:exported="false"
            android:theme="@style/AppThemeDark"
            android:screenOrientation="sensor"
            android:configChanges="keyboard|keyboardHidden|orientation|screenSize|screenLayout|smallestScreenSize|density|navigation" />
        <activity
            android:name="com.winlator.XServerDisplayActivity"
            android:exported="false"
            android:theme="@style/AppThemeFullscreenDark"
            android:supportsPictureInPicture="true"
            android:launchMode="singleTask"
            android:configChanges="keyboard|keyboardHidden|orientation|screenSize|screenLayout|smallestScreenSize|density|navigation"
            android:screenOrientation="sensorLandscape" />
        <activity
            android:name="com.winlator.ControlsEditorActivity"
            android:exported="false"
            android:theme="@style/AppThemeFullscreenDark"
            android:screenOrientation="sensorLandscape" />
        <activity
            android:name="com.winlator.ExternalControllerBindingsActivity"
            android:exported="false"
            android:theme="@style/AppThemeDark"
            android:screenOrientation="sensor" />
`;
  if (!m.includes('</application>')) throw new Error('app manifest no </application>');
  m = m.replace('</application>', activities + '\n    </application>');
  fs.writeFileSync(manifestPath, m);
}

// 许可证/来源
const licDir = path.join(MAIN, 'assets', 'licenses');
fs.mkdirSync(licDir, { recursive: true });
fs.writeFileSync(path.join(licDir, 'WinlatorRuntime.txt'),
  'Winlator runtime (Wine, Box64, XServer, Mesa/DXVK/VKD3D, rootfs, assets)\n' +
  'Source: https://github.com/brunodev85/winlator\n' +
  'Imported via: https://github.com/wowmancode/vst-bridge-android commit ' + COMMIT + '\n' +
  'License: LGPL-2.1 (Winlator); component licenses retained in assets/runtime and project licenses.\n' +
  'Corresponding source: see the URL above.\n');

console.log('[winlator] 运行时已合入 app 模块');
