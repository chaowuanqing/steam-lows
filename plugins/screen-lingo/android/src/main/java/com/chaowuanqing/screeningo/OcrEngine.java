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

        Line(Rect box, String text) {
            this.box = box;
            this.text = text;
        }
    }

    private final TextRecognizer recognizer;

    OcrEngine() {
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
                    for (Text.TextBlock block : text.getTextBlocks()) {
                        for (Text.Line line : block.getLines()) {
                            Rect box = line.getBoundingBox();
                            String content = line.getText();
                            if (box == null || content == null) continue;
                            // 太小的多半是噪点/装饰字
                            if (box.width() < 24 || box.height() < 14) continue;
                            out.add(new Line(box, content));
                        }
                    }
                    callback.onDone(out, text.getText().length());
                })
                .addOnFailureListener(e -> callback.onDone(Collections.<Line>emptyList(), 0));
    }

    void close() {
        try {
            recognizer.close();
        } catch (Exception ignored) {
            // 关不掉也无所谓，服务销毁时进程会回收
        }
    }
}
