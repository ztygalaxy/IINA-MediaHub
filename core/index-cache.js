// This file is disposable. Progress, edits and metadata always come from
// their own stores, even when the library opens from a previous inventory.
const indexFile = '@data/library-index.json';
let savedIndex = null;

function indexScope() {
  return JSON.stringify([1, roots, excluded, overrides, sourceFolders]);
}

function restoreIndex() {
  if (!roots.length || lockedStores.has(EXCLUSIONS) || lockedStores.has(storagePaths.library)) return;
  try {
    if (!iina.file.exists(indexFile)) return;
    const snapshot = JSON.parse(iina.file.read(indexFile, {}));
    if (snapshot?.scope !== indexScope() || !Array.isArray(snapshot.items)) return;
    const seen = new Set();
    for (const f of snapshot.items) {
      if (!isPlainObject(f) || !roots.includes(f.root) || typeof f.path !== 'string' ||
          !f.path.startsWith(f.root === '/' ? '/' : f.root + '/') || folderPath(f.path) !== f.path ||
          skipPath(f.path) || seen.has(f.path) || !VIDEO.test(apparentPath(f.path)) ||
          f.icloud !== /\.icloud$/i.test(f.path) || !['films', 'series'].includes(f.kind) ||
          f.category !== (overrides[f.path] || f.kind) ||
          !['title', 'name', 'year', 'episode', 'mediaKey'].every(k => typeof f[k] === 'string') ||
          !Array.isArray(f.searchHints) || !f.searchHints.every(s => typeof s === 'string') ||
          f.sourceId !== folderSource(f.path) || f.mediaKey !== mediaKey(f) ||
          (f.sidecar !== undefined && (!f.sourceId || !validSourceData(f.sidecar)))) return;
      seen.add(f.path);
    }
    items = snapshot.items;
    savedIndex = snapshot;
  } catch (_) {
    // A missing or interrupted cache write is repaired by the next scan.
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
      f.mediaKey === previous[i].mediaKey && f.episode === previous[i].episode &&
      (!f.sourceId || JSON.stringify(f.sidecar) === JSON.stringify(previous[i].sidecar)));
  savedIndex = null;
  if (!unchanged && unavailableRoots.size) return false;
  try {
    const snapshot = { scope, items };
    if (!unchanged) iina.file.write(indexFile, JSON.stringify(snapshot));
    savedIndex = snapshot;
    return unchanged;
  } catch (_) {
    log(tr('无法保存片库索引，下次启动时将重新扫描。'));
    return false;
  }
}
