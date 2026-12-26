function indexed(path) {
  return !path || skipPath(path) ? null : items.find((f) => f.path === path);
}
const VIDEO = /\.(?:m[k4]v|mp4|mov|avi|webm|wmv|flv|mpeg|mpg|ts|m2ts|mts|vob|3gp|ogv)$/i;
const UNKNOWN_FILM = '待识别电影',
  UNKNOWN_SHOW = '待识别剧集';
const commonFolders = new Set(
  '电影 电视剧 影视 视频 影视剧 影片 剧集 美剧 韩剧 日剧 英剧 港剧 台剧 动漫 动画 番剧 电视 国产剧 电影区 未分类 下载 下载目录 文稿 桌面 字幕 新建文件夹 正片 全集 私人 相册 预告片 花絮 高清 超清 film films movie movies cinema series série séries show shows video videos media infuse unsorted downloads download new incoming complete completed torrent torrents misc others other temp tmp library plex kodi jellyfin emby 4k uhd hd 2160p 1080p 720p mkv mp4'.split(
    ' ',
  ),
);
function genericDirectory(value) {
  const label = value.trim().toLowerCase();
  return (
    commonFolders.has(label) ||
    /^(?:tv[- ]?shows?|to watch|watch later|(?:season|saison|s)?\s*\d{1,4})$/.test(label)
  );
}
function genericFilename(value) {
  return /^(?:视频|影片|正片|高清|超清|movie|film|video|feature|main( feature)?|title([ _-]?t?\d{1,2})?|t\d\d)$/i.test(
    value,
  );
}
function suspicious(value) {
  const s = String(value || '').trim();
  if (!s || s.length > 78) return true;
  if (/^[-\d_]+$/.test(s)) return !/^\d{1,4}$/.test(s);
  return /^[a-z\d_-]{28,}$/i.test(s) || /^[a-z\d]{22,}(\s+[a-z\d]{16,})+$/i.test(s);
}
const words = (text) =>
  String(text ?? '')
    .normalize('NFD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .match(/[\p{L}\p{M}\p{N}]+/gu) || [];
function comparable(value) {
  const text = String(value ?? '')
    .normalize('NFKC')
    .replace(/([一-鿿])[‧·・，,、.\s]+(?=[一-鿿])/g, '$1')
    .replace(/&/g, ' and ');
  return words(text).join(' ');
}
function humanize(leaf) {
  return leaf
    .replace(VIDEO, '')
    .split(/[\s._]+/)
    .filter(Boolean)
    .join(' ');
}
const releaseMarker =
  /\b(?:480p|720p|1080p|2160p|blu[ -]?ray|dvdrip|dvdscr(?:eener)?|dvd|[bh]drip|brrip|remux|web[ -]?dl|webrip|hdtv|hevc|[xh]26[45]|av1|hdr(?:10)?|dv|dts|aac|ac3|atmos|10[ -]?bit|wawacity|ygg|rarbg|yify)\b/i;
function withoutNoise(value) {
  const clean = humanize(value.replace(/\.icloud$/i, ''));
  return clean.split(releaseMarker, 1)[0].replace(/[-\s]+$/, '');
}
function filmName(value) {
  const clean = withoutNoise(value);
  const date = /^(.*)[\s(\[.-]((?:19|20)\d{2})(?=$|[\s)\]._-])/.exec(clean);
  if (!date || !date[1].trim()) return { title: clean, year: '', clean };
  return { title: date[1].replace(/[\s[\]()-]+$/, '').trim(), year: date[2], clean };
}
function parseVideo(path, kind, root) {
  const segments = path.slice(root.length).split('/').filter(Boolean);
  const raw = humanize(segments.pop() || '');
  const parent =
    segments
      .reverse()
      .map(humanize)
      .find((name) => !genericDirectory(name) && !suspicious(name)) || '';
  if (kind === 'series') return parseSeries(raw, path, root, parent);
  const film = filmName(raw),
    folder = filmName(parent);
  const a = comparable(film.title),
    b = comparable(folder.title);
  const invalid = (title) => genericFilename(title) || suspicious(title);
  const useFolder =
    !!folder.title &&
    (invalid(film.title) ||
      (a.length >= 7 && b !== a && b.startsWith(a)) ||
      (film.title.length < 3 && !hasHan(film.title)));
  const selected = useFolder ? folder : film;
  const title = invalid(selected.title) ? UNKNOWN_FILM : selected.title;
  const year = film.year || folder.year;
  const intactTitle = !useFolder && film.year && film.clean.endsWith(film.year) ? film.clean : '';
  const searchHints = [...new Set([title, folder.title, film.title])].filter(
    (v) => v !== UNKNOWN_FILM && !invalid(v),
  );
  return {
    title,
    year: year === title ? '' : year,
    episode: '',
    unidentified: title === UNKNOWN_FILM,
    matchSource: useFolder ? 'folder' : 'file',
    intactTitle,
    searchHints,
    parentTitle: folder.title,
  };
}
// 本地缓存按 UTF-16 码元计算 FNV-1a。
function hash(input) {
  const value = String(input);
  let state = 0x811c9dc5;
  for (let cursor = 0; cursor < value.length; ++cursor)
    state = Math.imul(state ^ value.charCodeAt(cursor), 0x1000193);
  return (state >>> 0).toString(36);
}
function apparentPath(path) {
  return path.replace(/\.icloud$/i, '').replace(/\/\.([^/]+)$/, '/$1');
}
function mediaKey(file) {
  if (file.sourceId) return sourceMediaKey(file.path);
  const show = (file.kind ?? file.category) === 'series';
  const title = words(file.title).join('-');
  if (title && !file.unidentified)
    return [show ? 'tv' : 'movie', title, file.year].filter(Boolean).join(':');
  const source = apparentPath(file.path);
  if (!show) return 'movie:file:' + hash(source);
  return 'tv:folder:' + hash(source.substring(0, source.lastIndexOf('/')));
}
function addFile(source, root, seen, output, assignments = overrides) {
  const path = norm(source);
  if ((!path.startsWith('/') && !(isQuark(root) && path.startsWith(root + '/'))) ||
      seen.has(path) || skipPath(path)) return false;
  const icloud = /\.icloud$/i.test(path),
    label = apparentPath(path);
  const leaf = path.split('/').pop();
  if (!VIDEO.test(label) || (!icloud && leaf.startsWith('.'))) return false;
  const sourceId = folderSource(path);
  const detected = sourceId || collectionFilms.has(path) ? 'films' : guessCategory(label, root),
    category = assignments[path] || detected;
  const kind = sourceId ? 'films' : ['films', 'series'].includes(category) ? category : detected;
  const file = {
    path,
    root,
    icloud,
    category,
    kind,
    name: humanize(label.split('/').pop()),
    ...parseVideo(label, kind, root),
  };
  if (sourceId) file.sourceId = sourceId;
  file.mediaKey = mediaKey(file);
  seen.add(path);
  output.push(file);
  return true;
}
let scanning = null,
  scanAgain = false,
  checkingIndex = false,
  refreshing = false,
  unavailableRoots = new Set();
async function refreshLibrary() {
  if (refreshing || loadingMeta || sourceStep) return;
  const generation = matchingGeneration;
  refreshing = true;
  try {
    // A user can replace a poster without changing its filename.
    if (sourceRules.length) localCoverRevision++;
    quarkInventory = null;
    restoreQuark(quarkMount, true);
    const scanned = await scan();
    if (sourceRules.length)
      for (const job of [...activeCards.values()]) if (folderSource(job.path)) startCard(job);
    await enrich(true);
    if (scanned) await autoMatchSources(generation, true);
  } finally {
    refreshing = false;
    sendProgress();
  }
}
const directoryLimit = 25000;
const emptyLibraryMessage = '未找到视频，请检查文件格式和 macOS 文件访问权限。';
function indexDirectory(paths, root, seen, result) {
  const offset = result.length;
  for (const file of paths.slice(0, directoryLimit)) addFile(file, root, seen, result);
  if (sourceRules.length) readSidecars(result.slice(offset), paths);
}
function sortInventory(files) {
  const compare = new Intl.Collator(uiLocale).compare;
  return files.sort((a, b) => compare(a.title, b.title) || compare(a.name, b.name));
}
async function rebuildIndex() {
  const result = [],
    incomplete = new Set(),
    seen = new Set();
  errors = storeErrors.slice();
  report.length = 0;
  metaProgress = '';
  sendProgress();
  for (const root of libraryRoots()) {
    if (skipPath(root)) continue;
    if (isQuark(root)) {
      try {
        const files = await scanQuark(root);
        if (scanAgain) return;
        for (const path of files) addFile(path, root, seen, result);
      } catch (error) {
        incomplete.add(root);
        // A signed-out drive keeps its cached videos. A click can sign in
        // again without repeating the same warning for every folder.
        if (!(quarkMount?.account && error.message === 'auth')) fail(quarkMessage(error.message));
      }
      continue;
    }
    try {
      const list = await scanDirectory(root);
      if (scanAgain) return;
      if (list.status !== 0) {
        incomplete.add(root);
        fail(tr('无法访问　') + root);
      }
      const paths = String(list.stdout || '')
        .split('\0')
        .filter(Boolean);
      if (paths.length > directoryLimit) fail(tr('已达到上限　') + directoryLimit);
      indexDirectory(paths, root, seen, result);
      log(root + ' · ' + paths.length + tr(' 个文件'));
    } catch (error) {
      incomplete.add(root);
      fail(tr('扫描失败　') + redact(error));
    }
  }
  if (scanAgain) return;
  // A partial find result cannot tell us which files have been removed.
  // Reapply current exclusions and assignments to the last known paths.
  if (incomplete.size) {
    for (const file of items) {
      if (!incomplete.has(file.root) || !addFile(file.path, file.root, seen, result)) continue;
      const restored = result[result.length - 1];
      if (file.sidecar && restored.sourceId === file.sourceId) restored.sidecar = file.sidecar;
    }
  }
  groupNumberedSeries(result);
  await recordAdditions(result, incomplete, () => !scanAgain);
  if (scanAgain) return;
  items = sortInventory(result.filter((f) => !skipPath(f.path)));
  unavailableRoots = incomplete;
  if (!items.length && libraryRoots().length && !excluded.length && !errors.length)
    fail(tr(emptyLibraryMessage));
  checkMissingCache();
  iina.global.postMessage(null, 'auto-next', { on: autoNext });
}
function scan(startup = false) {
  if (scanning) {
    scanAgain = true;
    checkingIndex = false;
    return scanning;
  }
  busy = true;
  checkingIndex = startup && !!savedIndex && items.length > 0;
  let unchanged = false;
  scanning = Promise.resolve()
    .then(async () => {
      do {
        scanAgain = false;
        await rebuildIndex();
      } while (scanAgain);
      unchanged = persistIndex() && checkingIndex;
      return true;
    })
    .catch((err) => fail(tr('扫描失败　') + redact(err)))
    .finally(() => {
      scanning = null;
      busy = false;
      checkingIndex = false;
      if (unchanged) post('progress', { ...progressInfo(), report, quark: quarkState() });
      else send();
      if (!refreshing) refreshLocale().catch(() => {});
    });
  return scanning;
}
function addPath(value) {
  const root = folderPath(norm(value));
  if (!root) {
    if (value) {
      fail(tr('请输入完整路径　'));
      send();
    }
    return;
  }
  if (roots.some((p) => withinFolder(root, p))) return;
  roots = roots.filter((p) => !withinFolder(p, root)).concat(root);
  save();
  return scan();
}
