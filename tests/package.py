"""Check the installable archive, including a real libmpv frame capture on macOS."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile


def verify(package):
    manifest = json.loads((Path(__file__).resolve().parents[1] / 'Info.json').read_text())
    assert type(manifest.get('ghVersion')) is int and manifest['ghVersion'] > 0
    assert manifest['ghRepo'] == 'ztygalaxy/IINA-MediaHub'
    expected = {'Info.json', 'main.js', 'global.js', 'preferences.html', 'library.html',
                'pause.html', 'cinema-still', 'mpv-LICENSE', 'third-party-LICENSE'}
    assert package.name == f'{manifest["name"]}-{manifest["version"]}.iinaplgz'
    with zipfile.ZipFile(package) as archive:
        assert sorted(archive.namelist()) == sorted(expected), 'Unexpected package layout'
        assert archive.testzip() is None
        assert json.loads(archive.read('Info.json')) == manifest
        assert (archive.getinfo('cinema-still').external_attr >> 16) & 0o111

    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder).resolve()
        subprocess.run(['unzip', '-q', package, '-d', root], check=True)
        helper = root / 'cinema-still'
        arches = subprocess.check_output(['lipo', '-archs', helper], text=True).split()
        assert set(arches) == {'arm64', 'x86_64'}, arches
        subprocess.run(['codesign', '--verify', '--all-architectures', helper], check=True)
        rpaths = subprocess.check_output(['otool', '-arch', 'all', '-l', helper], text=True)
        assert rpaths.count('path /Applications/IINA.app/Contents/Frameworks (offset') == 2
        # A two-second YUV clip exercises decoding without any external media.
        clip = root / 'sample.y4m'
        y = bytes(range(32, 224, 3)) * 48
        uv = bytes([128]) * (64 * 48 // 2)
        clip.write_bytes(b'YUV4MPEG2 W64 H48 F24:1 Ip A1:1 C420jpeg\n' +
                         (b'FRAME\n' + y + uv) * 48)
        jpg = root / 'cinema-frame-sample.jpg'
        env = os.environ.copy()
        if 'IINA_FRAMEWORKS_DIR' in env:
            env['DYLD_LIBRARY_PATH'] = env['IINA_FRAMEWORKS_DIR']
        subprocess.run([helper, clip, jpg], check=True, env=env, timeout=30)
        image = jpg.read_bytes()
        assert image.startswith(b'\xff\xd8') and image.endswith(b'\xff\xd9')
    print('Verified package, universal helper, signature and video frame capture.')


if __name__ == '__main__':
    verify(Path(sys.argv[1]).resolve())
