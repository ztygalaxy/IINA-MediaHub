"""Assemble the three IINA runtimes and verify the universal local artwork helper."""
import json
import os
from pathlib import Path
import re
from subprocess import run
import tempfile
import zipfile
import shutil

ROOT = Path(__file__).resolve().parent
DIST = ROOT / 'dist'
CONFIG = json.loads((ROOT / 'Info.json').read_text())
BUNDLE = CONFIG['identifier'] + '.iinaplugin'
GLOBAL = ('storage language bridge folders series indexer tmdb matching translations '
          'metadata retention art stills gallery seasons external credits previews cards playback startup edits start')
VIEW = 'language catalog art home scenes cast details editor window events'
STYLES = 'base design cinema season drag credits detail-cast language'


def source(path):
    return (ROOT / path).read_text(encoding='utf-8')


def join(directory, names, extension='js'):
    return '\n'.join(source(f'{directory}/{name}.{extension}') for name in names.split())


def verify(script):
    run(['node', '--check'], input=script, text=True, check=True)


def page(body, styles, script):
    verify(script)
    return (f'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<title>{CONFIG["name"]}</title><style>{styles}</style></head>'
            f'<body>{body}<script>{script}</script></body></html>\n')


def compile_helper(target):
    # A build machine may link against a mounted IINA image. Keep its path
    # out of the executable so the installed helper resolves the user's IINA.
    runtime = '/Applications/IINA.app/Contents/Frameworks'
    libs = Path(os.environ.get('IINA_FRAMEWORKS_DIR', runtime))
    if not (libs / 'libmpv.2.dylib').is_file():
        raise SystemExit('Missing libmpv.2.dylib in ' + str(libs))
    include = os.environ.get('MPV_INCLUDE_DIR')
    if not include:
        include = next((p for p in ['/opt/homebrew/include', '/usr/local/include']
                        if (Path(p) / 'mpv/client.h').exists()), None)
    if not include or not (Path(include) / 'mpv/client.h').is_file():
        raise SystemExit('Set MPV_INCLUDE_DIR to the SDK directory containing mpv/client.h.')
    run(['/usr/bin/clang', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=13.0',
         '-fobjc-arc', '-Os', '-Wall', '-Wextra', '-I', include, ROOT / 'native/still.m',
         '-framework', 'Foundation', '-framework', 'CoreGraphics', '-framework', 'ImageIO',
         '-L', libs, '-Wl,-rpath,' + runtime, '-lmpv.2', '-o', target], check=True)
    run(['codesign', '--force', '--sign', '-', '--identifier',
         CONFIG['identifier'] + '.still', target], check=True)
    run(['codesign', '--verify', '--all-architectures', target], check=True)


def assemble(out):
    out.mkdir()
    shutil.copyfile(ROOT / 'Info.json', out / 'Info.json')
    for name in ('third-party-LICENSE', 'mpv-LICENSE'):
        shutil.copyfile(ROOT / 'notices' / name, out / name)
    prefs = source('view/preferences.html')
    verify(prefs.split('<script>')[1].split('</script>')[0])
    (out / 'preferences.html').write_text(prefs)
    body = source('view/frame.html')
    for name in ('filters', 'settings', 'options', 'credits'):
        slot = f'<!-- {name} -->'
        if body.count(slot) != 1:
            raise ValueError(f'Expected exactly one {slot}')
        body = body.replace(slot, source('view/' + name + '.html'))
    links = re.findall(r'href="(https://[^"]+)"', body)
    if CONFIG['ghRepo'] != CONFIG['author']['name'] + '/' + CONFIG['name']:
        raise ValueError('Project repository does not match the manifest')
    helper = '~/Library/Application Support/com.colliderli.iina/plugins/' + BUNDLE + '/cinema-still'
    constants = f'const publicLinks={json.dumps(links)}, helperLocation={json.dumps(helper)};\n'
    locale = 'const EN=' + source('shared/en.json') + ';\n' + join('shared', 'locale episodes')
    images = join('shared', 'image-encoding image')
    scripts = {'global.js': constants + locale + images + join('core', GLOBAL),
               'main.js': images + join('player', 'cards session')}
    for name, script in scripts.items():
        verify(script)
        (out / name).write_text(script)
    library = page(body, join('view', STYLES, 'css'), locale + join('view', VIEW))
    (out / 'library.html').write_text(library)
    pause = page(*(source('player/pause.' + ext) for ext in ('html', 'css', 'js')))
    (out / 'pause.html').write_text(pause)
    compile_helper(out / 'cinema-still')


def build():
    DIST.mkdir(exist_ok=True)
    archive = f'{CONFIG["name"]}-{CONFIG["version"]}.iinaplgz'
    with tempfile.TemporaryDirectory(dir=DIST) as temp:
        package = Path(temp) / BUNDLE
        assemble(package)
        with zipfile.ZipFile(Path(temp) / archive, 'w', zipfile.ZIP_DEFLATED) as z:
            for file in sorted(package.iterdir()):
                z.write(file, file.name)
        target = DIST / BUNDLE
        if target.exists():
            target.rename(Path(temp) / 'previous')
        package.rename(target)
        (Path(temp) / archive).replace(DIST / archive)
    print(DIST / archive)


if __name__ == '__main__':
    build()
