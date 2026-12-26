"""Assemble the three IINA runtimes and the local artwork script."""
from base64 import b64encode
import json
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
PROVIDERS = ('jp',)
GLOBAL = ('storage language bridge folders quark-login quark series indexer index-cache nfo sources tmdb matching translations '
          'metadata retention art stills gallery seasons external credits previews cards playback startup edits collections start')
VIEW = 'language catalog art home wall scenes cast versions details editor window sources quark collections tile-menu select-menu events'
STYLES = 'base design cinema season drag credits detail-cast language tile-menu quark collections'


def source(path):
    return (ROOT / path).read_text(encoding='utf-8')


def join(directory, names, extension='js'):
    return '\n'.join(source(f'{directory}/{name}.{extension}') for name in names.split())


def verify(script):
    run(['node', '--check'], input=script, text=True, check=True)


def page(body, styles, script):
    verify(script)
    styles = source('shared/theme.css') + styles
    return (f'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<title>{CONFIG["name"]}</title><style>{styles}</style></head>'
            f'<body>{body}<script>{script}</script></body></html>\n')


def provider_module(name):
    folder = f'providers/{name}'
    spec = json.loads(source(folder + '/manifest.json'))
    for host in spec['domains'] + spec.get('images', []):
        if not re.fullmatch(r'[a-z0-9.-]+', host) or host not in CONFIG['allowedDomains']:
            raise ValueError(f'Undeclared domain for {name}: {host}')
    script = source(folder + '/provider.js')
    return f'[{json.dumps(name)}, {{...{json.dumps(spec)}, ...({script})}}]'


def assemble(out):
    out.mkdir()
    modules = [provider_module(name) for name in PROVIDERS]
    shutil.copyfile(ROOT / 'Info.json', out / 'Info.json')
    for name in ('third-party-LICENSE', 'mpv-LICENSE'):
        shutil.copyfile(ROOT / 'notices' / name, out / name)
    prefs = source('view/preferences.html')
    verify(prefs.split('<script>')[1].split('</script>')[0])
    (out / 'preferences.html').write_text(prefs)
    body = source('view/frame.html')
    icon = b64encode((ROOT / 'view/iina.png').read_bytes()).decode('ascii')
    body = body.replace('src="iina.png"', f'src="data:image/png;base64,{icon}"')
    for name in ('filters', 'settings', 'options', 'credits'):
        slot = f'<!-- {name} -->'
        if body.count(slot) != 1:
            raise ValueError(f'Expected exactly one {slot}')
        body = body.replace(slot, source('view/' + name + '.html'))
    links = re.findall(r'href="(https://[^"]+)"', body)
    if CONFIG['ghRepo'] != CONFIG['author']['name'] + '/' + CONFIG['name']:
        raise ValueError('Project repository does not match the manifest')
    plugin = '~/Library/Application Support/com.colliderli.iina/plugins/' + BUNDLE
    constants = f'const publicLinks={json.dumps(links)};\n'
    constants += 'const frameScript=' + json.dumps(plugin + '/capture.rb') + ';\n'
    constants += 'const quarkScript=' + json.dumps(plugin + '/quark.rb') + ';\n'
    constants += 'const providers = new Map([' + ','.join(modules) + ']);\n'
    locale = 'const EN=' + source('shared/en.json') + ';\n' + join('shared', 'locale episodes')
    images = join('shared', 'image-encoding image')
    scripts = {'global.js': constants + locale + images + join('core', GLOBAL),
               'main.js': images + join('player', 'cards next session')}
    for name, script in scripts.items():
        verify(script)
        (out / name).write_text(script)
    # The iPad imports VIEW and supplies its own touch carousel.
    library = page(body, join('view', STYLES, 'css'), locale + join('view', VIEW + ' carousel'))
    (out / 'library.html').write_text(library)
    pause = page(*(source('player/pause.' + ext) for ext in ('html', 'css', 'js')))
    (out / 'pause.html').write_text(pause)
    shutil.copyfile(ROOT / 'frames' / 'capture.rb', out / 'capture.rb')
    for name in ('quark', 'quark_session', 'quark_qr', 'quark_web', 'quark_media', 'quark_keychain'):
        src = ROOT / 'frames' / (name + '.rb')
        shutil.copyfile(src, out / src.name)


def build():
    DIST.mkdir(parents=True, exist_ok=True)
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
