function updateCategory(action, { id, name, category, paths, on }) {
  const label = String(name || '')
    .trim()
    .slice(0, 80);
  const target = categories.find((c) => c.id === id);
  if (action === 'home') {
    if (!target || typeof on !== 'boolean') return send();
    const previous = categories;
    categories = categories.map(c => c === target ? { ...c, showOnHome: on } : c);
    if (!save()) categories = previous;
    return send();
  }
  if (action === 'add' && label) categories.push({ id: 'collection-' + Date.now(), name: label });
  else if (action === 'rename' && target && label) target.name = label;
  else if (action === 'delete' && target && !['series', 'films'].includes(id)) {
    categories = categories.filter((c) => c !== target);
    for (const path of Object.keys(overrides)) if (overrides[path] === id) delete overrides[path];
  } else if (action === 'assign' && Array.isArray(paths) && categories.some((c) => c.id === category)) {
    const selected = new Set(paths);
    const changes = items.filter(f => selected.has(f.path) && f.category !== category && !skipPath(f.path));
    if (!changes.length) return;
    const next = { ...overrides };
    for (const file of changes) next[file.path] = category;
    if (!save(next)) return send();
    overrides = next;
    return scan().then(() => notifyPlayers());
  } else return;
  save();
  return action === 'delete' ? scan() : send();
}
// Switching between movies and series can change the keys used by the scanner.
// Calculate them before saving, without changing the live index.
function planCategory(f, category) {
  const group = f.kind === 'series'
    ? items.filter((x) => x.kind === 'series' && x.mediaKey === f.mediaKey && !skipPath(x.path))
    : [f];
  const assignments = { ...overrides }, files = [], seen = new Set();
  for (const item of group) {
    assignments[item.path] = category;
    addFile(item.path, item.root, seen, files, assignments);
  }
  groupNumberedSeries(files, assignments);
  return { assignments, keys: new Set(files.map((item) => item.mediaKey)) };
}
// Only remove the exact fields the user reviewed, even if a lookup was slow.
function confirmedEdits(key, snapshot) {
  const current = manualMeta[key];
  return current && isPlainObject(snapshot) &&
    Object.keys(current).length === Object.keys(snapshot).length &&
    Object.keys(current).every((field) => current[field] === snapshot[field]);
}
function editTitle({ path, mediaKey, category, title, year, overview, replaceManual }, reset = false) {
  const f = indexed(path);
  const reject = (error) => post('local-saved', { path, error: tr(error) });
  const moving = !reset && category !== undefined && category !== f?.category;
  if (!f || (mediaKey !== undefined && mediaKey !== f.mediaKey) ||
      (moving && !categories.some((c) => c.id === category)))
    return reject('无法保存修改，请检查影片和分类是否仍在片库中。');
  const plan = moving ? planCategory(f, category) : null;
  const next = { ...manualMeta };
  const edited = reset || [title, year, overview].some((value) => value !== undefined);
  if (reset) {
    if (!confirmedEdits(f.mediaKey, replaceManual)) return reject('手动资料已更改，请重新打开编辑页后再试。');
    delete next[f.mediaKey];
  } else if (edited) {
    if (typeof year === 'string' && year.trim() && !/^\d{4}$/.test(year.trim()))
      return reject('年份应为四位数字。');
    const patch = {};
    for (const [name, value, max] of [
      ['title', title, 250],
      ['year', year, 4],
      ['overview', overview, 12000],
    ]) {
      if (typeof value !== 'string') continue;
      patch[name] = value.trim().slice(0, max);
    }
    for (const key of plan?.keys || [f.mediaKey]) {
      const change = { ...manualMeta[f.mediaKey], ...manualMeta[key], ...patch };
      for (const field of Object.keys(patch)) if (!patch[field]) delete change[field];
      if (Object.keys(change).length) next[key] = change;
      else delete next[key];
    }
  }
  const failure = '未能保存修改，请检查本机存储后重试。';
  if (edited && !writeJSON(storagePaths.edits, next)) return reject(failure);
  if (moving && !save(plan.assignments)) {
    if (edited) saveManual();
    return reject(failure);
  }
  manualMeta = next;
  if (moving) overrides = plan.assignments;
  post('local-saved', { path });
  if (moving) return scan().then(() => notifyPlayers());
  notifyPlayers();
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
