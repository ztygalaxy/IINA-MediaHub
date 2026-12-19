"""Set IINA's update counter in the disposable Actions build checkout."""
import json
from pathlib import Path
import re
import sys
import zipfile


def version(value):
    if not re.fullmatch(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)', value):
        raise ValueError('Expected a stable major.minor.patch version')
    return tuple(map(int, value.split('.')))


def counter(info):
    n = info.get('ghVersion')
    if type(n) is not int or n < 1:
        raise ValueError('ghVersion must be a positive integer')
    return n


def release_number(info, previous):
    target = version(info['version'])
    current = counter(info)
    if previous is None:
        if current != 1 or target != (1, 0, 0):
            raise ValueError('Cannot determine the previous stable release')
        return current
    if previous['identifier'] != info['identifier']:
        raise ValueError('Plugin identifier changed')
    published = version(previous['version'])
    if target < published:
        raise ValueError('Cannot publish an older version')
    # Rebuilding a tag after a partial publish must reuse the same number.
    number = counter(previous) + int(target > published)
    if current > number:
        raise ValueError('Refusing to decrease ghVersion')
    return number


def prepare(path, tag, package=None):
    info = json.loads(path.read_bytes())
    if tag != 'v' + info['version']:
        raise ValueError('Tag does not match Info.json')
    previous = None
    if package:
        with zipfile.ZipFile(package) as archive:
            previous = json.loads(archive.read('Info.json'))
        if package.name != f'{info["name"]}-{previous["version"]}.iinaplgz':
            raise ValueError('Previous installer does not match its release')
    info['ghVersion'] = release_number(info, previous)
    path.write_text(json.dumps(info, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(f'{tag} • ghVersion {info["ghVersion"]}')


if __name__ == '__main__':
    prepare(Path('Info.json'), sys.argv[1], Path(sys.argv[2]) if len(sys.argv) > 2 else None)
