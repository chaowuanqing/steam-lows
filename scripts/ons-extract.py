# 从 OnscripterYuri APK 里取出 classes.dex 和 arm64/armv7 原生库
# 用法: python3 scripts/ons-extract.py <onsyuri.apk> <outDir>
import os
import sys
import zipfile

apk, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
with zipfile.ZipFile(apk, 'r') as z:
    for name in z.namelist():
        if name != 'classes.dex' and not name.startswith('lib/arm64-v8a/') and not name.startswith('lib/armeabi-v7a/'):
            continue
        if name.endswith('/'):
            continue
        target = os.path.join(out, name)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, 'wb') as f:
            f.write(z.read(name))
print('extracted')
