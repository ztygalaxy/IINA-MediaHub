const win = iina.standaloneWindow;
const day = 86400000;
const TMDB_CACHE_MAX_AGE_MS = 180 * day;
const MISS_TTL = 14 * day;
const storagePaths = Object.freeze({
  library: '@data/catalog.json',
  edits: '@data/edits.json',
  watch: '@data/progress.json',
  credentials: '@data/access.json',
  startup: '@data/startup.json',
});
const lockedStores = new Set();
const storeErrors = [];
const report = [];
let errors = [],
  items = [],
  roots = [],
  categories = [];
let meta = {},
  manualMeta = {},
  seasonMeta = {},
  watchState = {},
  misses = {};
let overrides = {},
  collectionFilms = new Set(),
  sourceFolders = {},
  adultMatching = false,
  tmdbKey = '',
  metaProgress = '';
let busy = false,
  loadingMeta = false,
  unsavedMeta = 0;
const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
function norm(input) {
  const value = typeof input === 'string' ? input : input?.path;
  return typeof value === 'string' ? value.trim() : '';
}
function redact(value) {
  let message = String(value).replace(/([?&]api_key=)[^\s&]*/gi, '$1***');
  if (tmdbKey) {
    for (const token of [tmdbKey, encodeURIComponent(tmdbKey)])
      message = message.split(token).join('***');
  }
  return message;
}
function log(text) {
  report.push(redact(text));
  if (report.length > 120) report.shift();
}
function fail(text) {
  const message = redact(text);
  if (!errors.includes(message)) errors.push(message);
  log(tr('错误　') + message);
}
function storageFailure(file) {
  const text = tr('无法读写本机资料，已保留原文件。') + ' ' + file.split('/').pop();
  if (!storeErrors.includes(text)) {
    storeErrors.push(text);
    fail(text);
  }
}
// 无法解析的存档只读，避免后续自动保存用默认值覆盖用户数据。
function readJSON(path, fallback, accepts = isPlainObject) {
  try {
    if (!iina.file.exists(path)) return fallback;
    const decoded = JSON.parse(iina.file.read(path, {}));
    if (accepts(decoded)) return decoded;
  } catch (_) {}
  lockedStores.add(path);
  storageFailure(path);
  return fallback;
}
function writeJSON(path, value) {
  if (lockedStores.has(path)) return false;
  try {
    iina.file.write(path, JSON.stringify(value));
    return true;
  } catch (_) {
    storageFailure(path);
    return false;
  }
}
function recordMap(value) {
  return isPlainObject(value) && Object.values(value).every(isPlainObject);
}
function validTitles(value) {
  return (
    recordMap(value) &&
    Object.values(value).every(
      (record) =>
        validRecord(record) &&
        (!record.aliases || Array.isArray(record.aliases)) &&
        (!record.genres || Array.isArray(record.genres)),
    )
  );
}
function validDetails(value) {
  return (
    recordMap(value) &&
    Object.values(value).every((detail) =>
      ['cast', 'episodes', 'paths'].every(
        (field) => detail[field] === undefined || Array.isArray(detail[field]),
      ),
    )
  );
}
function initializeLibrary() {
  const state = readJSON(
    storagePaths.library,
    null,
    (d) =>
      isPlainObject(d) &&
      (d.roots === undefined || Array.isArray(d.roots)) &&
      (d.categories === undefined ||
        (Array.isArray(d.categories) &&
          d.categories.every((c) => typeof c?.name === 'string' && typeof c.id === 'string'))) &&
      (d.overrides === undefined || isPlainObject(d.overrides)) &&
      (d.collectionFilms === undefined || (Array.isArray(d.collectionFilms) &&
        d.collectionFilms.every(p => typeof p === 'string'))) &&
      (d.sources === undefined || (isPlainObject(d.sources) &&
        Object.entries(d.sources).every(([p, id]) => folderPath(p) === p && p && typeof id === 'string' && id))),
  );
  const locations = state?.roots || [];
  roots = Array.from(new Set(locations.map(norm).map(folderPath).filter(Boolean)));
  categories = state?.categories || [];
  for (const [id, name, kind] of [
    ['films', '电影', 'film'],
    ['series', '剧集', 'series'],
  ]) {
    if (!categories.some((c) => c.id === id)) categories.push({ id, name, kind });
  }
  overrides = state?.overrides || {};
  collectionFilms = new Set(state?.collectionFilms || []);
  sourceFolders = state?.sources || {};
  adultMatching = state?.adultMatching === true;
  manualMeta = readJSON(storagePaths.edits, {}, recordMap);
  watchState = readJSON(storagePaths.watch, {}, recordMap);
  for (const progress of Object.values(watchState)) {
    if (isPlainObject(progress)) progress.preview = progress.position;
  }
  const credential = readJSON(storagePaths.credentials, {});
  if (typeof credential.apiKey === 'string') tmdbKey = credential.apiKey;
  loadLocalizedStores();
}
function save(assignments = overrides, films = collectionFilms) {
  const state = { categories, roots, overrides: assignments, sources: sourceFolders, adultMatching };
  const pinned = [...films].filter(p => assignments[p] && !['films', 'series'].includes(assignments[p]));
  if (pinned.length) state.collectionFilms = pinned;
  if (!writeJSON(storagePaths.library, state)) return false;
  collectionFilms = new Set(pinned);
  return true;
}
function saveSeasons() {
  return writeJSON(SEASON_STORE, seasonMeta);
}
function saveMisses() {
  return writeJSON(MISS_STORE, misses);
}
function saveManual() {
  return writeJSON(storagePaths.edits, manualMeta);
}
function saveWatch() {
  return writeJSON(storagePaths.watch, watchState);
}
function saveMeta() {
  const localized = {};
  for (const id in meta) if (!meta[id]?.needsLocale) localized[id] = meta[id];
  return writeJSON(META_STORE, localized);
}
function expireTMDBCache() {
  const cutoff = Date.now() - TMDB_CACHE_MAX_AGE_MS;
  const expired = [];
  function prune(collection, field, persist) {
    let changed = false;
    for (const [id, value] of Object.entries(collection)) {
      if (Number(value?.[field]) >= cutoff) continue;
      if (field === 'cachedAt' && validRecord(value)) expired.push(value);
      if (field === 'createdAt' && value) expireStills(value);
      delete collection[id];
      changed = true;
    }
    if (changed) persist();
  }
  prune(meta, 'cachedAt', saveMeta);
  prune(seasonMeta, 'createdAt', saveSeasons);
  const preserved = new Set(
    Object.values(meta)
      .filter(validRecord)
      .map((m) => wideFor(m)),
  );
  for (const m of expired) {
    if (preserved.has(wideFor(m))) continue;
    for (const file of [wideFor(m), posterPathFor(m.type, m.id)]) {
      try {
        if (iina.file.exists(file)) iina.file.delete(file);
      } catch (_) {
        log(tr('无法清除过期的 TMDB 图片　') + m.id);
      }
    }
  }
}
