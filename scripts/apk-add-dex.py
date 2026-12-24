# 把预编译的引擎 dex 作为新的 classesN.dex 加到 APK 里，保留原压缩方式。
# 用法: python3 scripts/apk-add-dex.py <base.apk> <engine.dex> <out.apk>
import re
import sys
import zipfile

base, dex_path, out = sys.argv[1], sys.argv[2], sys.argv[3]
with zipfile.ZipFile(base, 'r') as zin:
    infos = zin.infolist()
    max_dex = 0
    for info in infos:
        m = re.match(r'^classes(\d*)\.dex$', info.filename)
        if m:
            n = int(m.group(1) or '1')
            if n > max_dex:
                max_dex = n
    new_name = 'classes%d.dex' % (max_dex + 1)
    skip = {'META-INF/MANIFEST.MF'}
    with zipfile.ZipFile(out, 'w') as zout:
        for info in infos:
            name = info.filename
            if name in skip or re.match(r'^META-INF/.*\.(SF|RSA|DSA|EC)$', name):
                continue
            data = zin.read(name)
            zout.writestr(info, data)
        with open(dex_path, 'rb') as f:
            dex_data = f.read()
        zi = zipfile.ZipInfo(new_name)
        zi.compress_type = zipfile.ZIP_DEFLATED
        zi.external_attr = 0o644 << 16
        zout.writestr(zi, dex_data)
print(new_name)
