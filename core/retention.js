// Timestamp only absent cache owners. Never infer absence from the age of a
// poster or the last time a video was watched. Scans must finish successfully.
const MISSING_STORE = '@data/cinema-missing-v1.json',
  MISSING_GRACE = 14 * 86400000;
let nextCacheCheck = Infinity;
function cacheTag(key) {
  return hash(key) + '-' + hash(key.split('').reverse().join(''));
}
function artOwner(key) {
  const match = /^(?:(?:cast|gallery):)?(tv|movie):(\d+)(?::|$)/.exec(key);
  return match ? match[1] + ':' + match[2] : '';
}
function keepSeasonArt(row, set) {
  const add = (file, kind) => {
    const path = seasonFile(file, kind);
    if (path) set.add(path.slice(6));
  };
  add(row?.posterPath, 'season-poster');
  add(row?.backdropPath, 'season-wide');
  for (const ep of row?.episodes || []) {
    add(ep.stillPath, 'still');
    add(ep.stillPath, 'still-wide');
  }
  for (const file of row?.paths || []) {
    add(file, 'movie-still');
    add(file, 'movie-wide');
  }
  for (const person of row?.cast || []) add(portraitPath(person), 'portrait');
}
function cachedFileOwner(name, ids, files, images) {
  // Only exact generated basenames in the plugin data directory are eligible.
  let m = /^(?:cinema-poster|cinema-wide)-(?:en-)?(tv|movie)-(\d+)\.jpg$/.exec(name);
  if (m) {
    const id = m[1] + ':' + m[2];
    return ids.has(id) ? '' : 'id:' + id;
  }
  m =
    /^cinema-frame-(?:([a-z0-9]+-[a-z0-9]+)|watch-([a-z0-9]+-[a-z0-9]+)-\d+|gallery-([a-z0-9]+-[a-z0-9]+)-[0-5])\.jpg$/.exec(
      name,
    );
  if (m) {
    const key = m[1] || m[2] || m[3];
    return files.has(key) ? '' : 'file:' + key;
  }
  if (
    /^cinema-(?:portrait|still(?:-wide)?|movie-(?:wide|still)|season-(?:wide|poster))-[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png)$/i.test(
      name,
    )
  )
    return images.has(name) ? '' : 'image:' + cacheTag(name);
  return '';
}
function checkMissingCache() {
  if (errors.length || scanAgain || storeErrors.length || lockedStores.size) return;
  try {
    pruneMissingCache(Date.now());
  } catch (_) {
    log(tr('缓存检查暂时未完成。'));
  }
}
function pruneMissingCache(now) {
  const previous = readJSON(MISSING_STORE, {}, isPlainObject);
  const alt = !english();
  const otherMeta = metaFile(alt),
    otherSeasons = localizedStore('details', alt),
    otherMisses = localizedStore('misses', alt);
  const stores = [
    { records: meta, seasons: seasonMeta, miss: misses, active: true },
    {
      records: readJSON(otherMeta, {}, validTitles),
      seasons: readJSON(otherSeasons, {}, validDetails),
      miss: readJSON(otherMisses, {}, isPlainObject),
    },
  ];
  if (storeErrors.length || lockedStores.size) return;
  const listing = iina.file.list('@data/', {});
  if (!Array.isArray(listing)) return;
  const keys = new Set(),
    providerKeys = new Set(),
    files = new Set(),
    ids = new Set(),
    images = new Set();
  function keep(f) {
    if (f) {
      keys.add(f.mediaKey);
      if (f.sourceId) providerKeys.add(sourceCacheKey(f));
      files.add(cacheTag(f.path));
    }
  }
  for (const f of items) keep(f);
  for (const job of activeCards.values()) if (!skipPath(job.path)) keep(outsideFile(job.path));
  for (const store of stores)
    for (const [k, m] of Object.entries(store.records)) {
      if (keys.has(k) && validRecord(m)) ids.add(m.type + ':' + m.id);
    }
  for (const store of stores)
    for (const [k, row] of Object.entries(store.seasons)) {
      if (ids.has(artOwner(k))) keepSeasonArt(row, images);
    }
  const pending = {},
    expiredIds = new Set();
  let changes = 0,
    due = Infinity;
  function expired(token) {
    const at = previous[token];
    if (Number.isSafeInteger(at) && at > 0 && at <= now) {
      if (now - at >= MISSING_GRACE) return true;
      pending[token] = at;
    } else pending[token] = now;
    due = Math.min(due, pending[token] + MISSING_GRACE);
    return false;
  }
  for (const store of stores) {
    const drop = (table, isDetail, save) => {
      let count = 0;
      for (const k of Object.keys(table)) {
        if (isDetail) {
          const id = artOwner(k);
          if (!id || ids.has(id) || !expired('id:' + id)) continue;
          expiredIds.add(id);
        } else if (keys.has(k) || !expired('title:' + cacheTag(k))) continue;
        delete table[k];
        count++;
      }
      if (count) {
        save();
        changes += count;
      }
    };
    drop(store.records, false, store.active ? saveMeta : () => writeJSON(otherMeta, store.records));
    drop(store.miss, false, store.active ? saveMisses : () => writeJSON(otherMisses, store.miss));
    drop(store.seasons, true, store.active ? saveSeasons : () => writeJSON(otherSeasons, store.seasons));
  }
  let removedTitles = 0;
  for (const key of Object.keys(sourceCache)) {
    if (!providers.has(key.split(':')[0]) || providerKeys.has(key)) continue;
    const token = 'provider:' + cacheTag(key);
    if (!expired(token)) continue;
    const file = sourceCover(key);
    try {
      if (iina.file.exists(file)) iina.file.delete(file);
      if (iina.file.exists(file)) throw Error();
      delete sourceCache[key];
      removedTitles++;
    } catch (_) {
      pending[token] = previous[token];
      due = Math.min(due, now + day);
    }
  }
  if (removedTitles) {
    writeJSON(sourceCacheFile, sourceCache);
    changes += removedTitles;
  }
  for (const entry of listing) {
    if (entry.isDir || typeof entry.filename !== 'string') continue;
    const name = entry.filename,
      owner = cachedFileOwner(name, ids, files, images);
    if (!owner || !expired(owner)) continue;
    try {
      iina.file.delete('@data/' + name);
      if (iina.file.exists('@data/' + name)) throw Error();
      changes++;
    } catch (_) {
      pending[owner] = previous[owner];
      due = Math.min(due, now + 86400000);
    }
  }
  if (JSON.stringify(pending) !== JSON.stringify(previous)) writeJSON(MISSING_STORE, pending);
  nextCacheCheck = due;
  if (changes) post('cache-pruned', { ids: [...expiredIds] });
}
// If the app stays open for weeks, confirm the inventory again at expiry.
// The regular scan skips excluded folders and coalesces concurrent requests.
if (typeof setInterval === 'function')
  setInterval(() => {
    if (Date.now() < nextCacheCheck || scanning || loadingMeta || sourceStep) return;
    nextCacheCheck = Date.now() + 86400000;
    scan().catch(() => {});
  }, 3600000);
