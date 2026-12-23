function safeLookupName(name) {
  if (
    !name ||
    suspicious(name) ||
    genericFilename(name) ||
    (genericDirectory(name) && !/^\d{4}$/.test(name)) ||
    name === UNKNOWN_SHOW ||
    name === UNKNOWN_FILM
  )
    return false;
  if (/(?:https?:|[?&#=\\\/@]|(token|authorization|password)[\s:_-])/i.test(name)) return false;
  return (
    !/^(?:img|vid|mov|dsc|pxl|gopr|screen recording|录屏|屏幕录制|wechat|wx|playlist|clip|capture|video)[-_ ]*\d*([ -]\d+)*$/i.test(
      name,
    ) && !/^[a-f0-9]{12,}$/i.test(name)
  );
}
function outsideFile(path) {
  if (folderSource(path) || lockedStores.has(storagePaths.library)) return null;
  const remote = path.startsWith('stream:');
  if (remote) path = '/外部视频/' + path.slice(7);
  if (!path.startsWith('/') || !VIDEO.test(path) || path.length > 4096) return null;
  const names = path.split('/').filter(Boolean);
  if (!names.length) return null;
  const leaf = names.pop(),
    parent = names[names.length - 1] || '';
  let depth = /^(?:s|season|se)\s*\d{1,2}$|^第.+季$/i.test(parent) ? 2 : 1;
  if (
    remote ||
    /^(?:Desktop|Movies|Documents|Downloads|Users|桌面|下载|文稿|外部视频)$/i.test(parent) ||
    names.length < 2
  )
    depth = 0;
  const root = depth ? '/' + names.slice(0, -depth).join('/') : path.slice(0, path.lastIndexOf('/'));
  if (!root) return null;
  const list = [];
  addFile(path, root, new Set(), list);
  let f = list[0];
  if (!f) return null;
  // A numbered file in a named series folder is usable even outside indexed roots.
  const base = cnParts(humanize(leaf));
  const number = base.match(/^(?:EP?\s*)?(\d{1,3})(?:\s*[- ]\s*(?:1080p|2160p|4k))?$/i);
  if (number && depth && !genericDirectory(parent) && !suspicious(parent) && !overrides[path]) {
    const tv = parseVideo(path, 'series', root);
    if (!tv.unidentified)
      f = { ...f, ...tv, kind: 'series', category: 'series', episodeNumber: Number(number[1]) };
  }
  if (f.kind === 'series' && f.episodeNumber != null && f.seasonNumber == null) f.seasonNumber = 1;
  f.mediaKey = mediaKey(f);
  return f;
}
async function lookupCardTitle(f, duration, inside) {
  if (isQuark(f.path) || f.sourceId || folderSource(f.path)) return null;
  const epoch = languageEpoch;
  if (!safeLookupName(f.title) || f.unidentified) return null;
  if (!tmdbKey) return cachedAlias(f) || null;
  const k = f.mediaKey;
  if (misses[k] && Date.now() - misses[k].at < MISS_TTL) return null;
  return singleLookup('title:' + k, async () => {
    if (meta[k]) return meta[k];
    const record = await identifyTitle(f, duration);
    assertLocale(epoch);
    if (!record || skipPath(f.path) || (!inside && !cardPrefs.external)) return null;
    if (meta[k]) return meta[k];
    meta[k] = record;
    saveMeta();
    if (misses[k]) {
      delete misses[k];
      saveMisses();
    }
    if (inside) sendSoon();
    return record;
  });
}
