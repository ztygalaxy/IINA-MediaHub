function updateCategory(action, { id, name, category, paths }) {
  const label = String(name || '')
    .trim()
    .slice(0, 80);
  const target = categories.find((c) => c.id === id);
  if (action === 'add' && label) categories.push({ id: 'collection-' + Date.now(), name: label });
  else if (action === 'rename' && target && label) target.name = label;
  else if (action === 'delete' && target && !['series', 'films'].includes(id)) {
    categories = categories.filter((c) => c !== target);
    for (const path of Object.keys(overrides)) if (overrides[path] === id) delete overrides[path];
  } else if (action === 'assign' && Array.isArray(paths) && categories.some((c) => c.id === category)) {
    for (const path of paths) if (indexed(path)) overrides[path] = category;
  } else return;
  save();
  return ['delete', 'assign'].includes(action) ? scan() : send();
}
function editTitle({ path, title, year, overview }, reset = false) {
  const f = indexed(path);
  if (!f) return;
  const k = f.mediaKey;
  const change = {};
  if (!reset) {
    for (const [name, value, max] of [
      ['title', title, 250],
      ['year', year, 4],
      ['overview', overview, 12000],
    ]) {
      if (typeof value === 'string' && value.trim()) change[name] = value.trim().slice(0, max);
    }
    if (change.year && !/^\d{4}$/.test(change.year)) return;
  }
  const next = { ...manualMeta };
  if (Object.keys(change).length) next[k] = change;
  else delete next[k];
  if (writeJSON(storagePaths.edits, next)) {
    manualMeta = next;
    post('local-saved', { path });
    notifyPlayers();
  }
  send();
}
function setKey({ key }) {
  if (typeof key !== 'string') return;
  const value = key.trim();
  if (value.length > 512 || /^\*+$/.test(value)) return;
  if (writeJSON(storagePaths.credentials, { apiKey: value })) {
    if (unsavedMeta) {
      saveMeta();
      unsavedMeta = 0;
    }
    tmdbKey = value;
    languageEpoch++;
    loadingMeta = false;
    metaProgress = '';
    errors = storeErrors.slice();
    notifyPlayers();
    if (tmdbKey) refreshLocale();
  }
  send();
}
