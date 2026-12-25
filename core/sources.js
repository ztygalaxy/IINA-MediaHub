const adultSourceId = 'jp';
const sourceCacheFile = '@data/provider-titles.json';
// Recheck pre-update misses once now that releases without DVD IDs can match.
const sourceMissVersion = 1;
function validSourceData(record) {
  return isPlainObject(record) &&
    ['title', 'year', 'overview', 'originalTitle', 'poster'].every(k =>
      record[k] === undefined || typeof record[k] === 'string') &&
    (record.genres === undefined || (Array.isArray(record.genres) && record.genres.every(g => typeof g === 'string'))) &&
    (record.cast === undefined || (Array.isArray(record.cast) && record.cast.every(p =>
      typeof p?.name === 'string' && (p.role === undefined || typeof p.role === 'string'))));
}
const sourceCache = readJSON(sourceCacheFile, {}, value =>
  recordMap(value) && Object.values(value).every(validSourceData));
let sourceRules = [], sourceStep = null, localCoverRevision = 0;
function orderSources() {
  sourceRules = Object.entries(sourceFolders).sort(([a], [b]) => b.length - a.length);
}
function sourceRule(path) {
  return sourceRules.find(([folder]) => withinFolder(path, folder));
}
function folderSource(path) {
  return sourceRule(path)?.[1];
}
// Closing and reopening the switch must not revive an earlier request.
let matchingGeneration = 0;
function matchingEnabled(id, generation = matchingGeneration) {
  return adultMatching && generation === matchingGeneration && id === adultSourceId && providers.has(id);
}
function sourceSettings() {
  return { folders: sourceFolders, busy: !!sourceStep, adultMatching, provider: adultSourceId };
}
function setAdultMatching({ on }) {
  if (typeof on !== 'boolean' || on === adultMatching) return;
  matchingGeneration++;
  adultMatching = on;
  cancelSourceWait?.();
  if (!save()) {
    adultMatching = false;
    send();
    return post('source-note', tr('设置未保存，本次已关闭联网匹配。'));
  }
  post('source-settings', sourceSettings());
}
async function setSourceFolder({ id = adultSourceId, remove }) {
  const generation = matchingGeneration;
  if (sourceStep || busy || loadingMeta) return;
  if (remove ? typeof remove !== 'string' || !sourceFolders[remove] : id !== 'nfo' && !matchingEnabled(id)) return;
  const path = remove || folderPath(norm(await iina.utils.chooseFile(tr('选择影片文件夹'), { chooseDir: true })));
  if (!path || sourceStep || busy || loadingMeta) return;
  if (!remove && id !== 'nfo' && !matchingEnabled(id, generation)) return;
  if (!remove && skipPath(path)) {
    fail(tr('此文件夹已排除，请先取消排除。'));
    return send();
  }
  const oldRoots = roots, oldSources = sourceFolders;
  sourceFolders = { ...sourceFolders };
  if (remove) delete sourceFolders[path];
  else {
    for (const folder of Object.keys(sourceFolders))
      if (canonical(path) === canonical(folder)) delete sourceFolders[folder];
    sourceFolders[path] = id;
    if (!roots.some(root => withinFolder(path, root)))
      roots = roots.filter(root => !withinFolder(root, path)).concat(path);
  }
  if (!save()) {
    roots = oldRoots;
    sourceFolders = oldSources;
    return send();
  }
  // Keep existing movie edits when a filename-based record acquires a
  // path-specific key. Never replace edits already made with that source.
  if (!remove) {
    const edits = {};
    for (const file of items) {
      if (file.sourceId || file.kind !== 'films' || !manualMeta[file.mediaKey] || !withinFolder(file.path, path)) continue;
      const key = sourceMediaKey(file.path);
      if (!manualMeta[key]) edits[key] = manualMeta[file.mediaKey];
    }
    if (Object.keys(edits).length && writeJSON(storagePaths.edits, { ...manualMeta, ...edits }))
      Object.assign(manualMeta, edits);
  }
  orderSources();
  await scan();
  notifyPlayers();
}
function sourceMediaKey(path) {
  return 'source:' + cacheTag(path);
}
function sourceCode(f) {
  const leaf = f.path.slice(f.path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
  return providers.get(f.sourceId)?.identify(leaf) || '';
}
function sourceCacheKey(f, code = sourceCode(f)) {
  return code ? f.sourceId + ':' + code : '';
}
const sourceCover = key => '@data/provider-' + cacheTag(key) + '.jpg';
function sourceRecord(f) {
  const code = sourceCode(f);
  const local = f.sidecar || {}, remote = sourceCache[sourceCacheKey(f, code)] || {};
  const cast = local.cast?.length ? local.cast : remote.cast || [];
  const record = {
    type: 'source', code, title: local.title || remote.title || code || f.title,
    originalTitle: local.originalTitle || remote.originalTitle || '',
    year: local.year || remote.year || f.year,
    overview: local.overview || remote.overview || '',
    rating: local.rating || remote.rating || 0,
    genres: local.genres?.length ? local.genres : remote.genres || [],
    cast, aliases: [code, ...cast.map(p => p.name)].filter(Boolean),
  };
  record.id = hash(JSON.stringify([record, local.poster, remote.covered, local.poster && localCoverRevision]));
  return record;
}
function sourceArtwork(f) {
  if (f.icloud || skipPath(f.path)) return null;
  const leaf = f.sidecar?.poster;
  if (safeCoverName(leaf)) {
    const file = f.path.slice(0, f.path.lastIndexOf('/') + 1) + leaf;
    const art = !skipPath(file) && jpgFrom(file, 'poster');
    if (art) return art;
  }
  const key = sourceCacheKey(f);
  return key && sourceCache[key]?.covered ? jpgFrom(sourceCover(key), 'poster') : null;
}
// One serial queue serves both automatic and manual matching. Pace each
// HTTP request, including the second lookup and retries across batches.
const sourceInterval = 1100;
let nextSourceAt = 0, cancelSourceWait;
function waitForSource(ms) {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    cancelSourceWait = () => { clearTimeout(timer); resolve(); };
  });
}
function sourceRetryDelay(headers, attempt) {
  const value = Object.entries(headers || {}).find(([k]) => k.toLowerCase() === 'retry-after')?.[1];
  const raw = String(value ?? '').trim();
  const delay = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
  return Math.max(5000 * 2 ** attempt, Number.isFinite(delay) ? delay : 0);
}
async function sourceJSON(url, current) {
  for (let attempt = 0; current(); attempt++) {
    const wait = nextSourceAt - Date.now();
    if (wait > 0) {
      // Keep long server cooldowns without blocking library controls for minutes.
      if (wait > 120000) throw { statusCode: 429 };
      if (wait > sourceInterval) {
        sourceStep.retrySeconds = Math.ceil(wait / 1000);
        sendProgress();
      }
      await waitForSource(wait);
      cancelSourceWait = null;
      if (!current()) return;
      if (sourceStep.retrySeconds) {
        delete sourceStep.retrySeconds;
        sendProgress();
      }
    }
    nextSourceAt = Date.now() + sourceInterval;
    let r;
    try {
      r = await iina.http.get(url, { headers: { Accept: 'application/json' } });
    } catch (error) {
      // IINA can reject a non-2xx response instead of resolving it.
      if (![404, 429].includes(Number(error?.statusCode))) throw error;
      r = error;
    }
    if (!current()) return;
    const status = Number(r.statusCode);
    if (status === 429) {
      nextSourceAt = Date.now() + sourceRetryDelay(r.headers, attempt);
      if (attempt >= 2) throw { statusCode: 429 };
      continue;
    }
    if (status === 404) return null;
    if (status !== 200) throw Error();
    const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    if (!isPlainObject(data)) throw Error();
    return data;
  }
}
async function fetchSource(f, key, current) {
  const provider = providers.get(f.sourceId), code = sourceCode(f);
  const get = async (host, path) => {
    if (!current() || !provider.domains.includes(host) || !/^\/[A-Za-z0-9/_=.-]+$/.test(path)) return;
    return sourceJSON('https://' + host + path, current);
  };
  // The provider receives only the normalized ID, never the filename or path.
  const result = await provider.lookup(code, get);
  if (!current()) return;
  if (!result?.title || !validSourceData(result)) {
    // Keep previous details if the service no longer has a matching record.
    if (!sourceCache[key]?.title) sourceCache[key] = { missedAt: Date.now(), missVersion: sourceMissVersion };
    return 'missed';
  }
  const { cover, title, year, cast, genres, originalTitle, overview } = result;
  const previous = sourceCache[key];
  const record = { title, year, cast, genres, originalTitle, overview, covered: previous?.covered,
    checkedAt: Date.now() };
  if (!cast?.length && previous?.cast) record.cast = previous.cast;
  const host = /^https:\/\/([a-z0-9.-]+)\/[A-Za-z0-9/_.-]+\.(?:jpe?g|png)$/i.exec(cover || '')?.[1];
  if (!f.sidecar?.poster && !record.covered && host && provider.images?.includes(host)) {
    const file = sourceCover(key), existed = iina.file.exists(file);
    try {
      await iina.http.download(cover, file);
      record.covered = current() && !!jpgFrom(file, 'poster');
    } catch (_) {
      record.covered = false;
    }
    if (!record.covered) {
      delete record.checkedAt;
      if (!existed && iina.file.exists(file)) iina.file.delete(file);
    }
  }
  if (!current()) return;
  sourceCache[key] = record;
  return 'matched';
}
const sourceBatchLimit = 160;
function sourceQueue({ folder, selected, retry = false, cached, includeCached = false } = {}) {
  const queue = new Map();
  if (!matchingEnabled(adultSourceId) || sourceStep || busy || lockedStores.has(EXCLUSIONS) ||
      lockedStores.has(sourceCacheFile)) return queue;
  const now = Date.now();
  for (const f of items) {
    if (f.icloud || f.sourceId !== adultSourceId || unavailableRoots.has(f.root) || skipPath(f.path)) continue;
    const rule = sourceRule(f.path);
    if (rule?.[1] !== adultSourceId || (folder && rule[0] !== folder)) continue;
    const code = sourceCode(f);
    if (!code || (selected && !selected.has(code))) continue;
    const local = f.sidecar, title = manualMeta[f.mediaKey]?.title || local?.title;
    if (title && local?.cast?.length && local.poster) continue;
    const key = sourceCacheKey(f, code), hit = sourceCache[key];
    if (hit?.covered && !iina.file.exists(sourceCover(key))) {
      hit.covered = false;
      delete hit.checkedAt;
    }
    if (hit) {
      const complete = (title || hit.title) && (local?.cast?.length || hit.cast?.length) && (local?.poster || hit.covered);
      if (complete && !includeCached) {
        if (!queue.has(code)) cached?.add(code);
        continue;
      }
      const recentMiss = hit.missVersion === sourceMissVersion && now - hit.missedAt < MISS_TTL;
      if (!folder && (now - hit.checkedAt < MISS_TTL || (!retry && recentMiss))) continue;
    }
    cached?.delete(code);
    if (!queue.has(code) || !local?.poster) queue.set(code, f);
  }
  return queue;
}
async function reviewSourceFolder({ folder }) {
  if (typeof folder !== 'string' || !matchingEnabled(sourceFolders[folder]) ||
      sourceStep || busy || loadingMeta || refreshing) return;
  const generation = matchingGeneration, previous = items;
  const root = roots.find(path => withinFolder(folder, path));
  const belongs = path => sourceRule(path)?.[0] === folder;
  const failed = () => post('source-result', { folder, scanFailed: true });
  if (!root || skipPath(folder) || unavailableRoots.has(root) ||
      lockedStores.has(EXCLUSIONS) || lockedStores.has(sourceCacheFile)) return failed();

  // Refresh only this rule. A full library refresh would start online lookups
  // before the user has reviewed the IDs.
  sourceStep = { folder, scanning: true };
  sendProgress();
  let updated = false;
  const added = new Set();
  try {
    const nested = Object.keys(sourceFolders).filter(path => path !== folder && withinFolder(path, folder));
    const list = await scanDirectory(folder, excluded.concat(nested));
    if (!matchingEnabled(sourceFolders[folder], generation)) return;
    const paths = String(list.stdout || '').split('\0').filter(path => path && belongs(path));
    // A partial listing or a concurrent library change cannot prove a removal.
    if (list.status !== 0 || paths.length > directoryLimit || busy || items !== previous) return failed();
    const files = [], kept = [], prior = new Set();
    for (const f of previous) {
      if (belongs(f.path)) prior.add(f.path);
      else kept.push(f);
    }
    indexDirectory(paths, root, new Set(), files);
    const active = () => matchingEnabled(sourceFolders[folder], generation) && !busy && items === previous;
    await recordAdditions(files, unavailableRoots, active);
    if (!matchingEnabled(sourceFolders[folder], generation)) return;
    if (busy || items !== previous) return failed();
    for (const f of files) if (!prior.has(f.path)) added.add(sourceCode(f));
    items = sortInventory(kept.concat(files));
    if (items.length) errors = errors.filter(message => message !== tr(emptyLibraryMessage));
    localCoverRevision++;
    persistIndex();
    updated = true;
  } catch (_) {
    if (matchingEnabled(sourceFolders[folder], generation)) failed();
    return;
  } finally {
    sourceStep = null;
    if (updated) send();
    else sendProgress();
  }
  for (const job of [...activeCards.values()]) if (belongs(job.path)) startCard(job, true);
  const cached = new Set();
  const codes = [...sourceQueue({ folder, cached }).keys()];
  codes.sort((a, b) => Number(added.has(b)) - Number(added.has(a)));
  post('source-review', { folder, codes, cached: [...cached] });
}
function matchSourceFolder({ folder, codes, includeCached }) {
  if (sourceStep || busy || loadingMeta || refreshing || typeof folder !== 'string' ||
      !matchingEnabled(sourceFolders[folder]) || !Array.isArray(codes) || !codes.length ||
      codes.length > sourceBatchLimit) return;
  // Rebuild from the current inventory. The page cannot supply arbitrary search text.
  const selected = new Set(codes);
  const queue = sourceQueue({ folder, selected, includeCached: includeCached === true });
  if (!queue.size) return post('source-result', { folder, total: 0 });
  return matchSources([...selected].map(code => queue.get(code)).filter(Boolean), matchingGeneration, folder);
}
function autoMatchSources(generation, retry = false) {
  if (!matchingEnabled(adultSourceId, generation)) return;
  const queue = sourceQueue({ retry });
  if (!queue.size) return;
  // Prioritize new files so a full batch of old misses cannot block new arrivals.
  const fresh = [], missed = [];
  for (const [code, f] of queue) {
    const hit = sourceCache[sourceCacheKey(f, code)];
    (hit?.missedAt ? missed : fresh).push(f);
  }
  return matchSources(fresh.concat(missed).slice(0, sourceBatchLimit), generation);
}
async function matchSources(queue, generation, folder) {
  const active = () => matchingEnabled(adultSourceId, generation);
  const remaining = new Set(queue.map(sourceCode));
  const groups = { matched: [], missed: [], limited: [], failed: [] };
  let failures = 0, pending = 0;
  try {
    for (const [index, f] of queue.entries()) {
      if (!active()) break;
      const current = () => active() && folderSource(f.path) === f.sourceId &&
        !unavailableRoots.has(f.root) && indexed(f.path) === f && !f.icloud;
      if (!current()) continue;
      sourceStep = { folder, current: index + 1, total: queue.length };
      if (!folder) sourceStep.automatic = true;
      sendProgress();
      const code = sourceCode(f);
      try {
        const status = await fetchSource(f, sourceCacheKey(f), current);
        if (!status) continue;
        remaining.delete(code);
        groups[status].push(code);
        failures = 0;
        if (++pending >= 8) {
          writeJSON(sourceCacheFile, sourceCache);
          pending = 0;
          if (groups.matched.length) sendSoon();
        }
      } catch (error) {
        remaining.delete(code);
        if (Number(error?.statusCode) === 429) {
          groups.limited.push(code);
          break;
        }
        groups.failed.push(code);
        if (++failures >= 3) break;
      }
    }
  } finally {
    sourceStep = null;
    if (pending) writeJSON(sourceCacheFile, sourceCache);
    if (groups.matched.length) {
      send();
      notifyPlayers();
    } else sendProgress();
    if (active()) post('source-result', { folder, total: queue.length, groups: { ...groups, unattempted: [...remaining] } });
  }
}
