async function fetchOne(f) {
  const key = f.mediaKey,
    epoch = languageEpoch;
  if (!tmdbKey || skipPath(f.path) || f.sourceId || folderSource(f.path)) return 'skip';
  const before = meta[key];
  if (before?.needsLocale) await localizeRecord(key, before);
  if (!before) {
    if (!planFor(f).length) return 'skip';
    const match = await singleLookup('title:' + key, () => identifyTitle(f));
    assertLocale(epoch);
    if (indexed(f.path)?.mediaKey !== key || meta[key]) return 'skip';
    if (!match) {
      misses[key] = { at: Date.now(), count: 1 + (misses[key]?.count || 0) };
      return 'miss';
    }
    meta[key] = match;
    delete misses[key];
    if (++unsavedMeta >= 8) {
      saveMeta();
      unsavedMeta = 0;
    }
    sendSoon();
  }
  assertLocale(epoch);
  const m = meta[key];
  if (!m || skipPath(f.path)) return 'skip';
  if (m.posterPath && !iina.file.exists(posterPathFor(m.type, m.id))) {
    try {
      if (await downloadPoster(m)) post('poster-ready', { key });
    } catch (_) {
      log(tr('无法读取封面。'));
    }
    return before ? 'poster' : 'matched';
  }
  return before ? 'skip' : 'matched';
}
async function enrich(retry = true, includeCloud = false) {
  if (busy || loadingMeta || sourceStep || !tmdbKey) return;
  const epoch = languageEpoch,
    queue = new Map();
  for (const f of items) {
    if (isQuark(f.path) && !includeCloud) continue;
    const k = f.mediaKey,
      rec = meta[k];
    if (f.sourceId || folderSource(f.path) || skipPath(f.path) || queue.has(k)) continue;
    if (!rec && (!planFor(f).length || (!retry && Date.now() - misses[k]?.at < MISS_TTL))) continue;
    if (
      rec &&
      !rec.needsLocale &&
      (!rec.posterPath || iina.file.exists(posterPathFor(rec.type, rec.id)))
    )
      continue;
    queue.set(k, f);
    if (queue.size >= 160) break;
  }
  loadingMeta = true;
  let done = 0,
    failure = '';
  try {
    for (const f of queue.values()) {
      assertLocale(epoch);
      if (!indexed(f.path)) continue;
      reportMetadataStep(++done, queue.size);
      await fetchOne(f);
    }
  } catch (e) {
    if (epoch === languageEpoch) {
      failure = redact(e.message || e);
      fail(failure);
    }
  } finally {
    if (epoch === languageEpoch) {
      if (unsavedMeta) saveMeta();
      unsavedMeta = 0;
      saveMisses();
      loadingMeta = false;
      metaProgress = failure;
      send();
    }
  }
}
async function searchCandidates({ path, query, request }) {
  const f = indexed(path),
    epoch = languageEpoch;
  query = String(query || '').trim();
  if (!tmdbKey || !f || f.sourceId || folderSource(path) || !query || query.length > 150 || /[\\/]/.test(query)) {
    post('candidates', { path, query, request, results: [], error: tr('请只输入片名。') });
    return;
  }
  const type = f.kind === 'series' ? 'tv' : 'movie';
  try {
    const rows = await chineseSearch(type, query, '');
    const results = rankCandidates(rows, query, f.year)
      .slice(0, 15)
      .map(({ r }) => recordFromTMDB(type, r));
    if (epoch === languageEpoch && indexed(path)) post('candidates', { path, query, request, results });
  } catch (e) {
    if (epoch === languageEpoch)
      post('candidates', { path, query, request, results: [], error: redact(e.message) });
  }
}
async function applyCandidate({ path, id, mediaKey, replaceManual }) {
  const f = indexed(path),
    epoch = languageEpoch;
  const reject = (error) => post('association', { path, ok: false, error });
  if (!f || f.sourceId || folderSource(path) || (mediaKey !== undefined && f.mediaKey !== mediaKey))
    return reject(tr('无法保存修改，请检查影片和分类是否仍在片库中。'));
  if (!Number.isSafeInteger(id) || id <= 0 || !tmdbKey) return reject(tr('TMDB 请求失败'));
  const type = f.kind === 'series' ? 'tv' : 'movie',
    key = f.mediaKey;
  try {
    const row = await byId(type, id);
    if (row?.id !== id) throw Error(tr('TMDB 请求失败'));
    const rec = recordFromTMDB(type, await chineseRecord(type, row));
    if (!rec.title) throw Error(tr('TMDB 请求失败'));
    assertLocale(epoch);
    if (indexed(path)?.mediaKey !== key)
      return reject(tr('无法保存修改，请检查影片和分类是否仍在片库中。'));
    if (replaceManual && !confirmedEdits(key, replaceManual))
      return reject(tr('手动资料已更改，请重新打开编辑页后再试。'));
    rec.linkedAt = Date.now();
    const previous = meta[key];
    meta[key] = rec;
    const saved = saveMeta();
    const edits = replaceManual && { ...manualMeta };
    if (edits) delete edits[key];
    if (!saved || (edits && !writeJSON(storagePaths.edits, edits))) {
      if (previous) meta[key] = previous;
      else delete meta[key];
      if (saved) saveMeta();
      throw Error(tr('无法读写本机资料，已保留原文件。'));
    }
    if (edits) manualMeta = edits;
    delete misses[key];
    saveMisses();
    post('association', { path, ok: true });
    send();
    notifyPlayers();
  } catch (e) {
    reject(redact(e.message));
  }
}
