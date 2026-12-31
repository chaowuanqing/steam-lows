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
// ---------- 1.6 gladiorenderer：GL_FRONT 渲染（ddraw Blt→主表面）时把 front buffer 推到窗口 ----------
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
  patchFile("include/gl_renderer.h", [["    bool swapBuffers;\n", "    bool swapBuffers;\n    bool frontBufferRendering;\n    GLuint lastSourceFramebuffer;\n"]]);
  patchFile("include/gladio.h", [["    jmethodID getGLXContextPtr;\n} JMethods;", "    jmethodID getGLXContextPtr;\n    jmethodID pushFrame;\n} JMethods;"]]);
  patchFile("include/gl_context.h", [["    GLuint savedDSATarget;\n    GLuint savedDSAId;\n} GLContext;", "    int currentWindowId;\n    GLuint savedDSATarget;\n    GLuint savedDSAId;\n} GLContext;"], ["extern GLContext* createGLContext(JNIEnv* env, jobject obj, int clientFd);", "extern GLContext* createGLContext(JNIEnv* env, jobject obj, int clientFd);\nextern void gl_context_try_present_front(GLContext* context);"]]);
  patchFile("src/gl_renderer.c", [["    int framebuffer;\n    if (drawBuffer == GL_FRONT) {\n        framebuffer = renderer->displayBuffers[0];\n        renderer->swapBuffers = false;\n    }\n    else framebuffer = renderer->displayBuffers[1];\n\n    if (framebuffer != renderer->clientState.framebuffer[indexOfGLTarget(GL_FRAMEBUFFER)]) {\n        GLFramebuffer_bind(GL_FRAMEBUFFER, framebuffer);\n    }", "    int framebuffer;\n    if (drawBuffer == GL_FRONT) {\n        framebuffer = renderer->displayBuffers[0];\n        renderer->swapBuffers = false;\n        renderer->frontBufferRendering = true;\n    }\n    else {\n        framebuffer = renderer->displayBuffers[1];\n        renderer->frontBufferRendering = false;\n    }\n\n    if (framebuffer != renderer->clientState.framebuffer[indexOfGLTarget(GL_DRAW_FRAMEBUFFER)]) {\n        GLFramebuffer_bind(GL_DRAW_FRAMEBUFFER, framebuffer);\n    }"]]);
  patchFile("src/gl_context.c", [["    jmethods->getGLXContextPtr = (*env)->GetMethodID(env, cls, \"getGLXContextPtr\", \"(II)J\");", "    jmethods->getGLXContextPtr = (*env)->GetMethodID(env, cls, \"getGLXContextPtr\", \"(II)J\");\n    jmethods->pushFrame = (*env)->GetMethodID(env, cls, \"pushFrame\", \"(III[B)V\");"], ["#include \"gl_context.h\"", "#include \"gl_context.h\"\n#include <stdio.h>\n#include \"request_codes.h\""], ["                setCurrentRenderWindow(context, windowId);\n                gl_send(context->clientRing, REQUEST_CODE_SET_CURRENT_RENDER_WINDOW, NULL, 0);", "                setCurrentRenderWindow(context, windowId);\n                context->currentWindowId = windowId;\n                gl_send(context->clientRing, REQUEST_CODE_SET_CURRENT_RENDER_WINDOW, NULL, 0);"], ["static bool isCanDrawImmediate(short requestCode) {", "void gl_context_try_present_front(GLContext* context) {\n    return; /* pushFrame 接管显示，禁用 GL 读回 present 以免 drawable data 被 setData(null) 清掉 */\n    if (!currentRenderer || !currentRenderer->frontBufferRendering) return;\n    int windowId = context->currentWindowId;\n    if (!windowId) return;\n    JMethods* jmethods = &context->jmethods;\n    short width = 0, height = 0;\n    getWindowSize(jmethods, windowId, &width, &height);\n    if (width <= 0 || height <= 0) return;\n    GLFramebuffer_bind(GL_FRAMEBUFFER, currentRenderer->displayBuffers[0]);\n    jboolean ok = (*jmethods->env)->CallBooleanMethod(jmethods->env, jmethods->obj, jmethods->updateWindowContent, windowId, width, height, JNI_TRUE);\n    if (!ok) {\n        destroyDisplayBuffers();\n        destroyDisplayBufAttachments(context);\n        setCurrentRenderWindow(context, windowId);\n    } else {\n        println(\"gladio: front-buffer present window=%d %dx%d\", windowId, width, height);\n    }\n}\n\nstatic bool isCanDrawImmediate(short requestCode) {"], ["#endif\n    }\n\n    destroyDisplayBuffers();", "#endif\n        if (currentRenderer && currentRenderer->frontBufferRendering) {\n            gl_context_try_present_front(context);\n            static int dbgcount = 0;\n            if (dbgcount < 600) {\n                char dbgbuf[256];\n                snprintf(dbgbuf, sizeof(dbgbuf), \"[%d] req=%d fbo=%u draw=%u read=%u db0=%u db1=%u\", dbgcount,\n                    (int)requestCode,\n                    currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_FRAMEBUFFER)],\n                    currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_DRAW_FRAMEBUFFER)],\n                    currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_READ_FRAMEBUFFER)],\n                    currentRenderer->displayBuffers[0], currentRenderer->displayBuffers[1]);\n                FILE* f = fopen(\"/storage/emulated/0/Download/gladio_dbg.txt\", \"a\");\n                if (f) { fputs(dbgbuf, f); fputs(\"\\n\", f); fclose(f); }\n                dbgcount++;\n            }\n        }\n    }\n\n    destroyDisplayBuffers();"]]);
  patchFile("src/request_handler.c", [["void gd_handle_glTexSubImage2D(GLContext* context) {\n    GLenum target = ArrayBuffer_getInt(&context->inputBuffer);", "void gd_handle_glTexSubImage2D(GLContext* context) {\n    const void* capSrc = NULL;\n    GLenum target = ArrayBuffer_getInt(&context->inputBuffer);"], ["        glTexSubImage2D(target, level, xoffset, yoffset, width, height, format, type, pixelUnpackBuffer->mappedData + pointer);", "        capSrc = pixelUnpackBuffer->mappedData + pointer;\n        glTexSubImage2D(target, level, xoffset, yoffset, width, height, format, type, pixelUnpackBuffer->mappedData + pointer);"], ["        RING_READ_BEGIN(context->serverRing, imageData, imageSize);\n        convertTexImageFormat(target, NULL, &format, &type, &imageData, imageSize);\n        glTexSubImage2D(target, level, xoffset, yoffset, width, height, format, type, imageData);", "        RING_READ_BEGIN(context->serverRing, imageData, imageSize);\n        capSrc = imageData;\n        convertTexImageFormat(target, NULL, &format, &type, &imageData, imageSize);\n        glTexSubImage2D(target, level, xoffset, yoffset, width, height, format, type, imageData);"], ["        glTexSubImage2D(target, level, xoffset, yoffset, width, height, format, type, imageData);\n        RING_READ_END(context->serverRing);\n    }\n}", "        glTexSubImage2D(target, level, xoffset, yoffset, width, height, format, type, imageData);\n        RING_READ_END(context->serverRing);\n    }\n\n    if (currentRenderer && currentRenderer->frontBufferRendering && width >= 320 && height >= 240 && context->currentWindowId) {\n        GLTexture* capTex = GLTexture_getBound(target);\n        glxdbg(\"TexSub cap w=%d h=%d front=%d win=%d tex=%u\", width, height, currentRenderer->frontBufferRendering ? 1 : 0, context->currentWindowId, capTex ? capTex->id : 0);\n        if (capTex && capTex->width == width && capTex->height == height) {\n            static GLuint capFbo = 0;\n            if (!capFbo) glGenFramebuffers(1, &capFbo);\n            GLuint prevRead = currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_READ_FRAMEBUFFER)];\n            glBindFramebuffer(GL_READ_FRAMEBUFFER, capFbo);\n            glFramebufferTexture2D(GL_READ_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, capTex->id, 0);\n            glReadBuffer(GL_COLOR_ATTACHMENT0);\n            glxdbg(\"cap st=%x tex=%u %dx%d\", glCheckFramebufferStatus(GL_READ_FRAMEBUFFER), capTex->id, width, height);\n            if (capSrc) {\n                const unsigned char* sb = (const unsigned char*)capSrc;\n                int capCount = 0;\n                for (int k = 0; k < 640*480*2; k++) { if (sb[k]) { capCount++; if (capCount > 1000) break; } }\n                glxdbg(\"cap src nz=%d b=%02x,%02x,%02x,%02x\", capCount, sb[0], sb[1], sb[2], sb[3]);\n            } else {\n                glxdbg(\"cap src NULL\");\n            }\n            int capSize = width * height * 4;\n            unsigned char* capPixels = malloc(capSize);\n            if (capPixels) {\n                glReadPixels(0, 0, width, height, GL_RGBA, GL_UNSIGNED_BYTE, capPixels);\n                glxdbg(\"cap px=%02x,%02x,%02x,%02x err=%x\", capPixels[0], capPixels[1], capPixels[2], capPixels[3], glGetError());\n                JMethods* jm = &context->jmethods;\n                jbyteArray arr = (*jm->env)->NewByteArray(jm->env, capSize);\n                if (arr) {\n                    (*jm->env)->SetByteArrayRegion(jm->env, arr, 0, capSize, (const jbyte*)capPixels);\n                    (*jm->env)->CallVoidMethod(jm->env, jm->obj, jm->pushFrame, context->currentWindowId, (jint)width, (jint)height, arr);\n                    (*jm->env)->DeleteLocalRef(jm->env, arr);\n                }\n                free(capPixels);\n            }\n            GLFramebuffer_bind(GL_READ_FRAMEBUFFER, prevRead);\n        }\n    }\n}"], ["#include \"arb_program.h\"", "#include \"arb_program.h\"\n#include <stdio.h>\n#include <stdarg.h>\n\nstatic void glxdbg(const char* fmt, ...) {\n    FILE* f = fopen(\"/storage/emulated/0/Download/gladio_args.txt\", \"a\");\n    if (!f) return;\n    va_list ap;\n    va_start(ap, fmt);\n    vfprintf(f, fmt, ap);\n    va_end(ap);\n    fputs(\"\\n\", f);\n    fclose(f);\n}"], ["void gd_handle_glBindFramebuffer(GLContext* context) {\n    GLenum target = ArrayBuffer_getInt(&context->inputBuffer);\n    GLuint framebuffer = ArrayBuffer_getInt(&context->inputBuffer);\n\n    GLFramebuffer_bind(target, framebuffer);\n}", "void gd_handle_glBindFramebuffer(GLContext* context) {\n    GLenum target = ArrayBuffer_getInt(&context->inputBuffer);\n    GLuint framebuffer = ArrayBuffer_getInt(&context->inputBuffer);\n\n    if (currentRenderer) glxdbg(\"BindFB t=%x fb=%u front=%d\", target, framebuffer, currentRenderer->frontBufferRendering ? 1 : 0);\n    if (currentRenderer && target == GL_FRAMEBUFFER && framebuffer != 0) currentRenderer->lastSourceFramebuffer = framebuffer;\n    GLFramebuffer_bind(target, framebuffer);\n}"], ["void gd_handle_glReadBuffer(GLContext* context) {\n    GLenum src = ArrayBuffer_getInt(&context->inputBuffer);\n\n    GLFramebuffer_setReadBuffer(src);\n}", "void gd_handle_glReadBuffer(GLContext* context) {\n    GLenum src = ArrayBuffer_getInt(&context->inputBuffer);\n\n    if (currentRenderer) glxdbg(\"ReadBuffer %x front=%d\", src, currentRenderer->frontBufferRendering ? 1 : 0);\n    GLFramebuffer_setReadBuffer(src);\n}"], ["    GLbitfield mask = ArrayBuffer_getInt(&context->inputBuffer);\n    GLenum filter = ArrayBuffer_getInt(&context->inputBuffer);\n\n    glBlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter);", "    GLbitfield mask = ArrayBuffer_getInt(&context->inputBuffer);\n    GLenum filter = ArrayBuffer_getInt(&context->inputBuffer);\n\n    if (currentRenderer && currentRenderer->frontBufferRendering) glxdbg(\"Blit src=(%d,%d)-(%d,%d) dst=(%d,%d)-(%d,%d) mask=%x filt=%x dFB=%u rFB=%u\", srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter, currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_DRAW_FRAMEBUFFER)], currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_READ_FRAMEBUFFER)]);\n    if (currentRenderer && currentRenderer->frontBufferRendering) {\n        GLuint _dFB = currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_DRAW_FRAMEBUFFER)];\n        GLuint _rFB = currentRenderer->clientState.framebuffer[indexOfGLTarget(GL_READ_FRAMEBUFFER)];\n        if (_rFB == _dFB && currentRenderer->lastSourceFramebuffer) {\n            GLFramebuffer_bind(GL_READ_FRAMEBUFFER, currentRenderer->lastSourceFramebuffer);\n            glReadBuffer(GL_COLOR_ATTACHMENT0);\n            glxdbg(\"Blit fix: READ->%u (was %u, dFB=%u) rb=CA0\", currentRenderer->lastSourceFramebuffer, _rFB, _dFB);\n        }\n    }\n    glBlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter);"], ["void gd_handle_glBindTexture(GLContext* context) {\n    GLenum target = ArrayBuffer_getInt(&context->inputBuffer);\n    GLuint texture = ArrayBuffer_getInt(&context->inputBuffer);\n\n    GLTexture_bind(parseTexTarget(target), texture);\n}", "void gd_handle_glBindTexture(GLContext* context) {\n    GLenum target = ArrayBuffer_getInt(&context->inputBuffer);\n    GLuint texture = ArrayBuffer_getInt(&context->inputBuffer);\n\n    if (currentRenderer && currentRenderer->frontBufferRendering) glxdbg(\"BindTex t=%x tex=%u\", target, texture);\n    GLTexture_bind(parseTexTarget(target), texture);\n}"], ["    GLsizei height = ArrayBuffer_getInt(&context->inputBuffer);\n    GLenum format = ArrayBuffer_getInt(&context->inputBuffer);\n    GLenum type = ArrayBuffer_getInt(&context->inputBuffer);\n    GLint imageSize = ArrayBuffer_getInt(&context->inputBuffer);", "    GLsizei height = ArrayBuffer_getInt(&context->inputBuffer);\n    GLenum format = ArrayBuffer_getInt(&context->inputBuffer);\n    GLenum type = ArrayBuffer_getInt(&context->inputBuffer);\n    GLint imageSize = ArrayBuffer_getInt(&context->inputBuffer);\n    if (currentRenderer && currentRenderer->frontBufferRendering) glxdbg(\"TexSubImage2D %dx%d fmt=%x type=%x\", width, height, format, type);"], ["void gd_handle_glFinish(GLContext* context) {\n    glFinish();\n\n    gl_send(context->clientRing, REQUEST_CODE_GL_FINISH, NULL, 0);\n}", "void gd_handle_glFinish(GLContext* context) {\n    glFinish();\n    gl_context_try_present_front(context);\n\n    gl_send(context->clientRing, REQUEST_CODE_GL_FINISH, NULL, 0);\n}"], ["void gd_handle_glFlush(GLContext* context) {\n    glFlush();\n}", "void gd_handle_glFlush(GLContext* context) {\n    glFlush();\n    gl_context_try_present_front(context);\n}"], ["void gd_handle_glDrawBuffer(GLContext* context) {\n    GLenum buf = ArrayBuffer_getInt(&context->inputBuffer);\n\n    GLRenderer_setDrawBuffer(currentRenderer, buf);\n}", "void gd_handle_glDrawBuffer(GLContext* context) {\n    GLenum buf = ArrayBuffer_getInt(&context->inputBuffer);\n\n    if (currentRenderer) glxdbg(\"DrawBuffer %x front=%d\", buf, currentRenderer->frontBufferRendering ? 1 : 0);\n    if (currentRenderer->frontBufferRendering && buf != GL_FRONT && buf != GL_FRONT_LEFT && buf != GL_FRONT_RIGHT)\n        gl_context_try_present_front(context);\n    GLRenderer_setDrawBuffer(currentRenderer, buf);\n}"]]);
  const patchFileJ = (rel, pairs) => {
    const p = path.join(MAIN, rel);
    if (!fs.existsSync(p)) { console.warn('[gladio] java missing', rel); return; }
    let s = fs.readFileSync(p, 'utf8');
    for (const [oldS, newS] of pairs) {
      if (s.includes(oldS)) s = s.replace(oldS, newS);
      else console.warn('[gladio] java片段没匹配', rel, oldS.slice(0, 40));
    }
    fs.writeFileSync(p, s);
  };
  patchFileJ('java/com/winlator/xserver/extensions/GLXExtension.java', [["import java.io.IOException;","import java.io.IOException;\nimport java.nio.ByteBuffer;\nimport java.nio.ByteOrder;"],["    @Keep\n    private long getGLXContextPtr(int clientFd, int id) {","    @Keep\n    private void pushFrame(int windowId, int width, int height, byte[] rgba) {\n        Window window = xServer.windowManager.getWindow(windowId);\n        if (window == null) return;\n        Drawable drawable = window.getContent();\n        if (drawable == null || drawable.width != width || drawable.height != height) return;\n        System.err.println(\"[SZGX] pushFrame id=\" + windowId + \" \" + width + \"x\" + height);\n        ByteBuffer dst = drawable.getData();\n        if (dst == null || dst.capacity() < width * height * 4) {\n            dst = ByteBuffer.allocateDirect(width * height * 4).order(ByteOrder.LITTLE_ENDIAN);\n            drawable.setData(dst);\n        }\n        dst.clear();\n        int rowBytes = width * 4;\n        for (int y = 0; y < height; y++) dst.put(rgba, (height - 1 - y) * rowBytes, rowBytes);\n        dst.rewind();\n        drawable.forceUpdate();\n    }\n\n    @Keep\n    private long getGLXContextPtr(int clientFd, int id) {"]]);
  console.log('[gladio] front-buffer present patch applied');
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
