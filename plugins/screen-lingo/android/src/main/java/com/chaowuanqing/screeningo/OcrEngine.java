package com.chaowuanqing.screeningo;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Rect;

import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** 日文 OCR（ML Kit 离线模型）。后续可以再加中文/英文识别器。 */
final class OcrEngine {

    interface Callback {
        void onDone(List<Line> lines, int rawChars);
    }

    static final class Line {
        final Rect box;
        final String text;
        /** ML Kit 的文本块编号：同一块里的行本来就是一个段落（跨块的行不能硬拼） */
        final int block;

        Line(Rect box, String text, int block) {
            this.box = box;
            this.text = text;
            this.block = block;
        }
    }

    private static OcrEngine instance;

    /**
     * 全局单例。ML Kit 的识别器在 native 层初始化/销毁时偶发崩溃（进程直接死，Java 接不住），
     * 所以只建一个、整个进程生命周期都不 close。
     */
    static synchronized OcrEngine get() {
        if (instance == null) {
            instance = new OcrEngine();
        }
        return instance;
    }

    private final TextRecognizer recognizer;

    private OcrEngine() {
        recognizer = TextRecognition.getClient(new JapaneseTextRecognizerOptions.Builder().build());
    }

    void recognize(Bitmap bitmap, final Callback callback) {
        if (bitmap == null) {
            callback.onDone(Collections.<Line>emptyList(), 0);
            return;
        }
        InputImage image = InputImage.fromBitmap(bitmap, 0);
        recognizer
                .process(image)
                .addOnSuccessListener(text -> {
                    List<Line> out = new ArrayList<>();
                    int blockIndex = 0;
                    for (Text.TextBlock block : text.getTextBlocks()) {
                        int here = blockIndex++;
                        for (Text.Line line : block.getLines()) {
                            Rect box = line.getBoundingBox();
                            String content = line.getText();
                            if (box == null || content == null) continue;
                            // 太小的多半是噪点/装饰字
                            if (box.width() < 24 || box.height() < 14) continue;
                            out.add(new Line(box, content, here));
                        }
                    }
                    callback.onDone(out, text.getText().length());
                })
                .addOnFailureListener(e -> callback.onDone(Collections.<Line>emptyList(), 0));
    }

    /** 故意不关：单例常驻，避免反复 close 触发 native 崩溃。 */
    void close() {
        // no-op
    }
}
