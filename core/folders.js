// Directory entries are passed as argv, never as a shell expression. -prune
// prevents entering the excluded directory even on an external volume.
const EXCLUSIONS = '@data/cinema-excluded-folders.json';
function folderPath(p) {
  if (typeof p !== 'string' || p[0] !== '/' || p.includes('\0')) return '';
  const parts = [];
  for (const s of p.split('/')) {
    if (s === '..') parts.pop();
    else if (s && s !== '.') parts.push(s);
  }
  return '/' + parts.join('/');
}
function canonical(p) {
  return folderPath(p).normalize('NFC').toLowerCase();
}
function withinFolder(path, dir) {
  const p = canonical(path),
    d = canonical(dir);
  return !!p && !!d && (d === '/' || p === d || p.startsWith(d + '/'));
}
let excluded = readJSON(EXCLUSIONS, [], Array.isArray).map(folderPath).filter(Boolean);
function skipPath(p) {
  return excluded.length > 0 && excluded.some((x) => withinFolder(p, x));
}
function findArguments(root, omit = excluded) {
  const paths = [];
  for (const x of omit) {
    if (!withinFolder(x, root)) continue;
    const suffix = x
      .split('/')
      .slice(folderPath(root).split('/').filter(Boolean).length + 1)
      .join('/');
    const value = folderPath(root + '/' + suffix);
    for (const alt of [value, value.normalize('NFC'), value.normalize('NFD')]) {
      const literal = alt.replace(/[\\*?[\]]/g, '\\$&');
      if (!paths.includes(literal)) paths.push(literal);
    }
  }
  const args = [root];
  if (paths.length) {
    args.push('(', '-type', 'd', '(');
    paths.forEach((x, i) => {
      if (i) args.push('-o');
      args.push('-ipath', x);
    });
    args.push(')', '-prune', ')', '-o');
  }
  return args.concat(['-type', 'f', '-print0']);
}
function changeExclusions(next) {
  if (lockedStores.has(EXCLUSIONS)) {
    fail(tr('排除名单只读，请先检查缓存目录。'));
    send();
    return;
  }
  try {
    iina.file.write(EXCLUSIONS, JSON.stringify(next));
  } catch (_) {
    fail(tr('没有保存排除名单，请检查文件权限。'));
    send();
    return;
  }
  excluded = next;
  items = items.filter((f) => !skipPath(f.path));
  iina.global.postMessage(null, 'auto-next', { on: autoNext });
  metaProgress = '';
  report.length = 0;
  errors = [];
  send();
  notifyPlayers();
  scan();
}
function excludePath(raw) {
  const p = folderPath(typeof raw === 'string' ? raw : raw?.path);
  if (!p || skipPath(p)) return;
  changeExclusions([...excluded, p]);
}
function bindExclusions() {
  win.onMessage('exclude-folder', async () => {
    try {
      const raw = await iina.utils.chooseFile(tr('选择不在媒体库中显示的文件夹'), { chooseDir: true });
      if (raw) excludePath(raw);
    } catch (_) {
      fail(tr('无法选择排除文件夹。'));
      send();
    }
  });
  win.onMessage('restore-folder', (d) => {
    if (excluded.includes(d?.path)) changeExclusions(excluded.filter((x) => x !== d.path));
  });
}

// IINA decodes each chunk of a process's stdout in isolation. A split UTF-8
// character can drop the whole chunk. Read the complete NUL-separated list
// exactly once, using a private temporary file, and unlink it after reading.
async function scanDirectory(root, omit) {
  const args = findArguments(root, omit);
  if (typeof iina.utils.resolvePath !== 'function') return iina.utils.exec('/usr/bin/find', args);
  const file = '@tmp/library-scan-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  const dest = iina.utils.resolvePath(file);
  if (!dest || !dest.startsWith('/') || iina.file.exists(file))
    throw Error(tr('无法创建扫描临时文件。'));
  // No filenames or patterns are interpolated into this fixed command.
  const script = 'umask 077; set -C; target=$1; shift; exec /usr/bin/find "$@" > "$target"';
  try {
    const result = await iina.utils.exec('/bin/sh', ['-c', script, 'iina-scan', dest, ...args]);
    const stdout = iina.file.read(file, {});
    if (typeof stdout !== 'string' || (stdout && !stdout.endsWith('\0')))
      throw Error(tr('文件清单不完整，请刷新片库。'));
    return { status: result.status, stderr: result.stderr, stdout };
  } finally {
    if (iina.file.exists(file)) iina.file.delete(file);
  }
}
