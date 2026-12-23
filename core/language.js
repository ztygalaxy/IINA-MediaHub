const LANGUAGE_PREF = 'cinemaLanguage';
function readMode() {
  let v;
  try {
    v = iina.preferences.get(LANGUAGE_PREF);
  } catch (_) {}
  return v === 'en' || v === 'zh' ? v : 'auto';
}
function systemLocale() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch (_) {
    return 'en-US';
  }
}
let languageMode = readMode(),
  deviceLocale = systemLocale();
let uiLocale = localeFor(languageMode, deviceLocale),
  languageEpoch = 0;
let META_STORE, SEASON_STORE, MISS_STORE;
function localizedStore(base, en) {
  return '@data/' + base + (en ? '-en-US' : '') + '.json';
}
function metaFile(en) {
  return localizedStore('titles', en);
}
function selectStores() {
  META_STORE = metaFile(english());
  SEASON_STORE = localizedStore('details', english());
  MISS_STORE = localizedStore('misses', english());
}
selectStores();
function loadLocalizedStores() {
  meta = readJSON(META_STORE, {}, validTitles);
  seasonMeta = readJSON(SEASON_STORE, {}, validDetails);
  misses = {};
  for (const [k, v] of Object.entries(readJSON(MISS_STORE, {}, isPlainObject))) {
    if (isPlainObject(v) && Number.isFinite(v.at) && Number.isFinite(v.count))
      misses[k] = { at: v.at, count: v.count };
  }
  expireTMDBCache();
  // Keep associations (including manual matches) independent of localization.
  // Temporary fallbacks are never persisted as translated results.
  const other = readJSON(metaFile(!english()), {}, validTitles);
  const linked = (m) => Number(m.linkedAt || m.cachedAt) || 0;
  for (const [k, old] of Object.entries(other)) {
    if (!validRecord(old) || !old.cachedAt || Date.now() - old.cachedAt > TMDB_CACHE_MAX_AGE_MS)
      continue;
    const cur = meta[k];
    if (validRecord(cur)) {
      if (cur.type === old.type && Number(cur.id) === Number(old.id)) {
        cur.aliases = Array.from(
          new Set([...(cur.aliases || []), old.title, ...(old.aliases || [])].filter(Boolean)),
        );
        continue;
      }
      if (linked(cur) >= linked(old)) continue;
    }
    meta[k] = { ...old, needsLocale: true };
  }
}
function aliasesFor(old, rec) {
  return Array.from(
    new Set(
      [old.title, ...(old.aliases || []), ...(rec.aliases || [])].filter((x) => x && x !== rec.title),
    ),
  );
}
function localizeRecord(k, old) {
  if (!tmdbKey || !old?.needsLocale || !validRecord(old)) return Promise.resolve(old);
  const epoch = languageEpoch;
  return singleLookup('localize:' + k, async () => {
    if (epoch !== languageEpoch || meta[k] !== old) return null;
    const row = await byId(old.type, old.id);
    if (epoch !== languageEpoch || !row || Number(row.id) !== Number(old.id)) return null;
    const data = await chineseRecord(old.type, row);
    if (epoch !== languageEpoch || meta[k] !== old) return null;
    const rec = recordFromTMDB(old.type, data);
    rec.linkedAt = old.linkedAt || old.cachedAt;
    rec.aliases = aliasesFor(old, rec);
    rec.posterPath = rec.posterPath || old.posterPath;
    rec.backdropPath = rec.backdropPath || old.backdropPath;
    meta[k] = rec;
    saveMeta();
    sendSoon();
    return rec;
  });
}
async function refreshLocale() {
  if (!tmdbKey || loadingMeta) return;
  const epoch = languageEpoch;
  // Only known IDs in the current library. Never run enrichment or a file
  // search as a side effect of changing the language.
  const queue = [...new Set(items.map((x) => x.mediaKey))].filter((k) => meta[k]?.needsLocale);
  if (!queue.length) return;
  loadingMeta = true;
  let failed = false;
  try {
    for (let n = 0; n < queue.length; n++) {
      if (epoch !== languageEpoch) return;
      const k = queue[n];
      if (!items.some((x) => x.mediaKey === k && !skipPath(x.path))) continue;
      reportMetadataStep(n + 1, queue.length);
      try {
        await localizeRecord(k, meta[k]);
      } catch (e) {
        if (epoch !== languageEpoch) return;
        failed = true;
        if (e?.status !== 404) break;
      }
    }
  } finally {
    if (epoch === languageEpoch) {
      loadingMeta = false;
      metaProgress = failed ? tr('暂时无法更新部分资料，已保留本地缓存。') : '';
      send();
    }
  }
}
function hubTitle() {
  return 'IINA';
}
function setLanguage(mode, device = deviceLocale) {
  if (!['auto', 'zh', 'en'].includes(mode)) return;
  languageMode = mode;
  deviceLocale = device || deviceLocale;
  const target = localeFor(mode, deviceLocale);
  if (uiLocale === target) {
    requestHiddenTitleBar();
    send();
    return;
  }
  if (unsavedMeta) {
    saveMeta();
    unsavedMeta = 0;
  }
  languageEpoch++;
  uiLocale = target;
  loadingMeta = false;
  metaProgress = '';
  report.length = 0;
  errors = storeErrors.slice();
  selectStores();
  loadLocalizedStores();
  requestHiddenTitleBar();
  updateMenu();
  send();
  notifyPlayers(true);
  return refreshLocale();
}
function changeLanguage(d) {
  const mode = d?.mode;
  if (!['auto', 'zh', 'en'].includes(mode)) return;
  try {
    iina.preferences.set(LANGUAGE_PREF, mode);
    iina.preferences.sync();
  } catch (_) {
    fail(tr('无法保存语言设置。'));
    send();
    return;
  }
  return setLanguage(mode);
}
async function libraryReady(data) {
  const generation = matchingGeneration;
  restoreQuark(quarkMount);
  requestHiddenTitleBar();
  if (data?.locale) {
    // Region and preferred language may differ on macOS. Prefer the first
    // AppleLanguages entry, with the WebView language as a fallback.
    let device = data.locale;
    try {
      const r = await defaultsRun(['read', '-g', 'AppleLanguages']);
      const first = r.out.match(/^\s*\(\s*["']?([a-z]{2,3}(?:[-_][a-z\d]+)*)["']?\s*[,)]/i);
      if (!r.status && first) device = first[1];
    } catch (_) {}
    setLanguage(languageMode, device);
  } else send();
  if (roots.length || quarkMount) {
    const scanned = await scan(true);
    if (scanned && !refreshing) await autoMatchSources(generation);
  } else if (iina.file.exists(MISSING_STORE)) checkMissingCache();
}
let libraryMenu;
function updateMenu() {
  try {
    const label = tr('打开媒体库');
    if (libraryMenu) {
      if (typeof iina.menu.removeAllItems === 'function') iina.menu.removeAllItems();
      else {
        try {
          libraryMenu.title = label;
        } catch (_) {}
        return;
      }
    }
    libraryMenu = iina.menu.item(
      label,
      () => {
        win.open();
        requestHiddenTitleBar();
        if (roots.length || quarkMount) scan();
        else send();
      },
      { keyBinding: 'Alt+Meta+l' },
    );
    iina.menu.addItem(libraryMenu);
  } catch (_) {
    /* Some older hosts only allow a menu at startup. */
  }
}
function assertLocale(epoch) {
  if (epoch !== languageEpoch) throw Error('Language changed');
}
