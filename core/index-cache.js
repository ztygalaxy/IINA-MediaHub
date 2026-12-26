// This file is disposable. Progress, edits and metadata always come from
// their own stores, even when the library opens from a previous inventory.
const indexFile = '@data/library-index.json';
let savedIndex = null;

function indexScope() {
  const scope = [1, libraryRoots(), excluded, overrides, sourceFolders];
  if (quarkMount?.files.length) scope.push(quarkMount.files);
  if (collectionFilms.size) scope.push({ collectionFilms: [...collectionFilms] });
  return JSON.stringify(scope);
}

function restoreIndex() {
  const activeRoots = libraryRoots();
  if (!activeRoots.length || lockedStores.has(EXCLUSIONS) || lockedStores.has(storagePaths.library)) return;
  try {
    if (!iina.file.exists(indexFile)) return;
    const snapshot = JSON.parse(iina.file.read(indexFile, {}));
    if (snapshot?.scope !== indexScope() || !Array.isArray(snapshot.items)) return;
    const seen = new Set(), now = Date.now();
    for (const f of snapshot.items) {
      if (!isPlainObject(f) || !activeRoots.includes(f.root) || typeof f.path !== 'string' ||
          !f.path.startsWith(f.root === '/' ? '/' : f.root + '/') ||
          (isQuark(f.path)
            ? !quarkAllowed(quarkMount, f.root, f.path) || !quarkVideo(f.path.slice(f.root.length + 1))
            : folderPath(f.path) !== f.path) ||
          skipPath(f.path) || seen.has(f.path) || !VIDEO.test(apparentPath(f.path)) ||
          f.icloud !== /\.icloud$/i.test(f.path) || !['films', 'series'].includes(f.kind) ||
          f.category !== (overrides[f.path] || f.kind) ||
          !['title', 'name', 'year', 'episode', 'mediaKey'].every(k => typeof f[k] === 'string') ||
          !Array.isArray(f.searchHints) || !f.searchHints.every(s => typeof s === 'string') ||
          f.sourceId !== folderSource(f.path) || f.mediaKey !== mediaKey(f) ||
          (f.sidecar !== undefined && (!f.sourceId || !validSourceData(f.sidecar)))) return;
      // Older snapshots have no dates. Repair bad dates without discarding the inventory.
      if (!Number.isSafeInteger(f.addedAt) || f.addedAt < 0 || f.addedAt > now) delete f.addedAt;
      if (!Number.isSafeInteger(f.createdAt) || !(f.createdAt > 0 && f.createdAt <= f.addedAt)) delete f.createdAt;
      seen.add(f.path);
    }
    items = snapshot.items;
    savedIndex = snapshot;
  } catch (_) {
    // A missing or interrupted cache write is repaired by the next scan.
  }
}

// A file keeps its first scan time through reclassification and iCloud hydration.
// Older indexes use creation dates as an estimate, or zero when unavailable.
async function recordAdditions(files, offline, current) {
  const previous = new Map(), pending = [], now = Date.now();
  for (const f of items) previous.set(apparentPath(f.path), f);
  for (const f of files) {
    const old = previous.get(apparentPath(f.path));
    const downloaded = old?.icloud && !f.icloud;
    if (old?.addedAt !== undefined && (old.addedAt || !downloaded)) {
      f.addedAt = old.addedAt;
      if (old.createdAt) f.createdAt = old.createdAt;
      continue;
    }
    if (old && offline.has(f.root)) continue; // Defer migration until the drive returns.
    f.addedAt = old ? 0 : now;
    if (!f.icloud && !isQuark(f.path) && !offline.has(f.root)) pending.push(f);
  }
  // New files only need creation dates to break ties within one import.
  const stat = '/usr/bin/stat';
  if (!pending.length || (pending.length === 1 && pending[0].addedAt) || !iina.file.exists(stat)) return;
  for (let start = 0; start < pending.length && current();) {
    // Bound both the number and encoded length of argv. Output contains just seconds.
    let end = start, length = 0;
    while (end < pending.length && end - start < 512 && length < 48000)
      length += pending[end++].path.length + 1;
    const batch = pending.slice(start, end);
    start = end;
    try {
      const { status, stdout } = await iina.utils.exec(stat, ['-q', '-f', '%B', ...batch.map(f => f.path)]);
      const times = stdout.trim().split('\n');
      // A vanished file can shift all later results.
      if (status !== 0 || times.length !== batch.length) continue;
      batch.forEach((f, i) => {
        const birth = Number(times[i]) * 1000;
        if (!Number.isSafeInteger(birth) || birth <= 0 || birth > now) return;
        if (!f.addedAt) f.addedAt = Math.min(birth, now - 1);
        else f.createdAt = birth;
      });
    } catch (_) {
      // Creation dates are optional. Never drop files because stat failed.
      return;
    }
  }
}

function persistIndex() {
  if (lockedStores.has(EXCLUSIONS) || lockedStores.has(storagePaths.library)) return false;
  const scope = indexScope();
  const previous = savedIndex?.items;
  // Within one schema, grouping is determined by the file list and scope.
  // Share the live array instead of retaining a second serialized inventory.
  const unchanged = savedIndex?.scope === scope && previous.length === items.length &&
    items.every((f, i) => f.path === previous[i].path && f.root === previous[i].root &&
      f.addedAt === previous[i].addedAt && f.createdAt === previous[i].createdAt &&
      f.mediaKey === previous[i].mediaKey && f.episode === previous[i].episode &&
      (!f.sourceId || JSON.stringify(f.sidecar) === JSON.stringify(previous[i].sidecar)));
  // rebuildIndex merges the previous files for offline roots. Keep dates from
  // online roots too, but never overwrite an index we couldn't restore offline.
  savedIndex = null;
  try {
    if (unavailableRoots.size && !previous && iina.file.exists(indexFile)) return false;
    const snapshot = { scope, items };
    if (!unchanged) iina.file.write(indexFile, JSON.stringify(snapshot));
    savedIndex = snapshot;
    return unchanged;
  } catch (_) {
    log(tr('无法保存片库索引，下次启动时将重新扫描。'));
    return false;
  }
}
