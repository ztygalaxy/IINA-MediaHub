"""Verify the source-only archive and exercise the packaged decoder on macOS."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
IINA = Path('/Applications/IINA.app')
RUBY = Path('/usr/bin/ruby')


def capture_tests(root):
    # Match IINA's process environment. Use synthetic media only.
    def capture(clip, name, *args, status=0):
        target = root / ('cinema-frame-' + name + '.jpg')
        result = subprocess.run([RUBY, '--disable-gems', '--', root / 'capture.rb',
                                 clip, target, *args], timeout=45, env={'LC_ALL': 'en_US.UTF-8'})
        assert result.returncode == status, (name, result.returncode)
        return target

    def jpeg(path):
        image = path.read_bytes()
        assert image.startswith(b'\xff\xd8') and image.endswith(b'\xff\xd9')
        return image

    clip = root / '片库 $1 (sample).y4m'
    with clip.open('wb') as video:
        video.write(b'YUV4MPEG2 W96 H64 F24:1 Ip A1:1 C420jpeg\n')
        for second in range(7):
            y = bytes(30 + second * 19 + x % 64 for x in range(96)) * 64
            uv = bytes([128]) * (96 * 64 // 2)
            video.write((b'FRAME\n' + y + uv) * 24)
    cover = capture(clip, 'sample-test')
    first = jpeg(cover)
    capture(clip, 'sample-test', status=8)
    assert cover.read_bytes() == first
    resume = jpeg(capture(clip, 'watch-sample-test-3000', '3.000'))
    capture(clip, 'gallery-sample-test-0', 'gallery')
    gallery = [jpeg(root / f'cinema-frame-gallery-sample-test-{i}.jpg') for i in range(6)]
    assert len(set(gallery)) == 6 and resume == gallery[2]
    assert not capture(clip, 'sample-invalid', 'gallery', status=4).exists()
    link = root / 'alias.y4m'
    link.symlink_to(clip)
    assert not capture(link, 'sample-link', status=3).exists()

    # Exercise Core Graphics downscaling and suppression of duplicate stills.
    clip.write_bytes(b'YUV4MPEG2 W1440 H96 F4:1 Ip A1:1 C420jpeg\n' +
                     (b'FRAME\n' + bytes(range(32, 212)) * 768 + bytes([128]) * 69120) * 28)
    still = capture(clip, 'gallery-hd-test-0', 'gallery')
    jpeg(still)
    assert len(list(root.glob('cinema-frame-gallery-hd-test-*.jpg'))) == 1
    size = subprocess.check_output(['/usr/bin/sips', '-g', 'pixelWidth', '-g', 'pixelHeight', still], text=True)
    assert 'pixelWidth: 1200' in size and 'pixelHeight: 80' in size
    clip.write_bytes(b'YUV4MPEG2 W96 H64 F4:1 Ip A1:1 C420jpeg\n' +
                     (b'FRAME\n' + bytes([16]) * 6144 + bytes([128]) * 3072) * 28)
    assert not capture(clip, 'sample-black', status=8).exists()


def verify(package):
    manifest = json.loads((ROOT / 'Info.json').read_text())
    assert type(manifest.get('ghVersion')) is int and manifest['ghVersion'] > 0
    assert manifest['ghRepo'] == 'ztygalaxy/IINA-MediaHub'
    expected = {'Info.json', 'main.js', 'global.js', 'preferences.html', 'library.html',
                'pause.html', 'capture.rb', 'quark.rb', 'quark_qr.rb', 'quark_web.rb',
                'quark_media.rb', 'quark_session.rb', 'quark_keychain.rb', 'mpv-LICENSE', 'third-party-LICENSE'}
    assert package.name == f'{manifest["name"]}-{manifest["version"]}.iinaplgz'
    with zipfile.ZipFile(package) as archive:
        assert sorted(archive.namelist()) == sorted(expected), 'Unexpected package layout'
        assert archive.testzip() is None
        assert json.loads(archive.read('Info.json')) == manifest
        assert archive.read('capture.rb') == (ROOT / 'frames/capture.rb').read_bytes()
        for name in expected:
            if name.startswith('quark'):
                assert archive.read(name) == (ROOT / 'frames' / name).read_bytes()
        for entry in archive.infolist():
            assert not (entry.external_attr >> 16) & 0o111, entry.filename
            assert '\x00' not in archive.read(entry).decode('utf-8'), entry.filename
        page = archive.read('library.html').decode('utf-8')
        for element in ('quark-manual', 'quark-address', 'quark-url', 'quark-help'):
            assert element not in page, element
        for element in ('quark-add', 'quark-change', 'quark-login', 'quark-disconnect'):
            assert f'id="{element}"' in page, element
        print('Verified source-only package and QR-only sign-in.')
        if not (IINA / 'Contents/Frameworks/libmpv.2.dylib').is_file() or not RUBY.is_file():
            if '--require-capture' in sys.argv:
                raise RuntimeError('Frame tests require IINA in Applications and macOS system Ruby.')
            print('Skipped frame tests. Install IINA in Applications on macOS to run them.')
            return
        subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict',
                        '-R=anchor apple generic and identifier "com.colliderli.iina"', IINA], check=True)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            archive.extract('capture.rb', root)
            capture_tests(root)
    print('Verified cover, exact resume, gallery, scaling and file safeguards.')


if __name__ == '__main__':
    verify(Path(sys.argv[1]).resolve())
