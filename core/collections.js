// Collections only affect presentation. The index, watch state and favorites keep
// the original file identities, including when a volume is temporarily offline.
const movieCollectionStore = '@data/movie-collections.json';
let collectionState = { manual: [], ignored: [] };

function loadMovieCollections() {
  collectionState = readJSON(movieCollectionStore, collectionState, (s) =>
    isPlainObject(s) && Array.isArray(s.ignored) && s.ignored.every(id => typeof id === 'string') &&
    Array.isArray(s.manual) && s.manual.every(c => isPlainObject(c) &&
      typeof c.id === 'string' && c.id.startsWith('manual-') && typeof c.category === 'string' &&
      typeof c.name === 'string' && c.name.trim() && Array.isArray(c.paths) &&
      c.paths.length > 1 && c.paths.every(p => typeof p === 'string' && p) &&
      new Set(c.paths).size === c.paths.length) &&
    new Set(s.manual.map(c => c.id)).size === s.manual.length);
}

function numberedMovie(path) {
  const slash = path.lastIndexOf('/');
  const stem = apparentPath(path).slice(slash + 1).replace(VIDEO, '').normalize('NFKC')
    .replace(/([一-鿿])(\d{1,3})$/, '$1 $2').trim();
  // A bounded suffix excludes years and most camera serial numbers.
  const match = /^(.+?)(?:\s*\((\d{1,3})\)|\s*\[(\d{1,3})\]|[ ._-]+(\d{1,3}))$/.exec(stem);
  if (!match) return;
  const name = match[1].trim(), number = Number(match[2] || match[3] || match[4]);
  if (!number || !name || /^[\d ._-]+$/.test(name) ||
      /^(?:img|dsc|vid|mov|pxl|clip|mvi|gopr|video|screenshot|untitled)$/i.test(name) ||
      /(?:^|[ ._-])(?:cd|disc|disk|part|vol|season|s\d+|ep|e)$/i.test(name)) return;
  return { name, number };
}

function movieCollections(files = items, state = collectionState) {
  const available = new Map(files.filter(f => f.kind === 'films' && !skipPath(f.path)).map(f => [f.path, f]));
  const result = [], ignored = new Set(state.ignored);
  for (const c of state.manual) {
    const paths = c.paths.filter(p => available.get(p)?.category === c.category);
    if (paths.length < 2) continue;
    result.push({ ...c, paths });
    for (const path of paths) available.delete(path);
  }
  const numbered = new Map();
  for (const { path, category } of available.values()) {
    const match = numberedMovie(path);
    if (!match) continue;
    const { name, number } = match;
    const id = 'auto-' + JSON.stringify([category, path.slice(0, path.lastIndexOf('/')), name]);
    if (ignored.has(id)) continue;
    if (!numbered.has(id)) numbered.set(id, { name, category, entries: [] });
    numbered.get(id).entries.push({ number, path });
  }
  for (const [id, { name, category, entries }] of numbered) {
    if (entries.length < 3) continue;
    entries.sort((a, b) => a.number - b.number);
    if (entries.every((entry, i) => entry.number === i + 1))
      result.push({ id, name, category, automatic: true, paths: entries.map(e => e.path) });
  }
  return result;
}

function sameMembers(group, paths) {
  return !!group && Array.isArray(paths) && group.paths.length === paths.length &&
    paths.every((p, i) => p === group.paths[i]);
}

function moveMovieCollection({ id, previous, from, category }) {
  const reject = (reason = '片库已更新，请重新打开合集。') => post('collection-error', tr(reason));
  const groups = movieCollections(), group = groups.find(c => c.id === id);
  if (!sameMembers(group, previous) || group.category !== from ||
      category === 'series' || !categories.some(c => c.id === category)) return reject();
  if (category === from) return;
  if (groups.some(c => c.category === category && c.name === group.name))
    return reject('此分类已有同名合集。');

  const selected = new Set(group.paths);
  const present = new Set(items.map(f => f.path));
  const next = { ...overrides };
  for (const path of selected) next[path] = category;
  const moved = items.map(f => selected.has(f.path) ? { ...f, category } : f);
  let state = collectionState;
  if (!group.automatic) {
    const manual = state.manual.map(c => {
      if (c.id !== id) return c;
      // Keep offline members with the set, without taking a file back from a
      // different category if it was reassigned individually.
      for (const path of c.paths) {
        if (!present.has(path) && !skipPath(path) && (overrides[path] || 'films') === from) {
          selected.add(path);
          next[path] = category;
        }
      }
      return { ...c, category };
    });
    state = { ...state, manual };
  }
  // Never silently merge two similarly numbered folders or break an existing set.
  if (!movieCollections(moved, state).some(c => c.category === category && sameMembers(c, group.paths)))
    return reject('目标分类中的编号规则有冲突，请先编辑合集。');
  const failed = '无法保存合集，请检查本机存储。';
  if (state !== collectionState && !writeJSON(movieCollectionStore, state)) return reject(failed);
  // Keep explicitly moved movies out of the bare-number TV heuristic on rescan.
  if (!save(next, new Set([...collectionFilms, ...selected]))) {
    if (state !== collectionState) writeJSON(movieCollectionStore, collectionState);
    return reject(failed);
  }
  overrides = next;
  collectionState = state;
  items = moved;
  if (scanning) scanAgain = true;
  else persistIndex();
  send();
  notifyPlayers();
}

function saveMovieCollection({ id = '', name, paths, dissolve = false, previous }) {
  const reject = (message = '片库已更新，请重新打开合集。') =>
    post('collection-saved', { error: tr(message) });
  const groups = movieCollections();
  const current = groups.find(c => c.id === id);
  // A rescan or an unplugged drive can change the list while the editor is open.
  if (typeof id !== 'string' || (id && !sameMembers(current, previous)))
    return reject();
  if (dissolve && !current) return reject();
  const ignored = new Set(collectionState.ignored);
  if (current?.automatic) ignored.add(current.id);
  let manual = collectionState.manual.filter(c => c.id !== id);
  let savedId = '';
  if (!dissolve) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 ||
        !Array.isArray(paths) || paths.length < 2 || new Set(paths).size !== paths.length) return reject();
    const available = new Map(items.filter(f => f.kind === 'films' && !skipPath(f.path)).map(f => [f.path, f]));
    const category = current?.category || available.get(paths[0])?.category;
    const taken = new Set(groups.filter(c => c.id !== id).flatMap(c => c.paths));
    if (!category || paths.some(p => available.get(p)?.category !== category || taken.has(p))) return reject();
    if (groups.some(c => c.id !== id && c.category === category && c.name === name.trim()))
      return reject('此分类已有同名合集。');
    const existing = collectionState.manual.find(c => c.id === id);
    // Retain offline members. Only paths visible in this edit can be removed.
    const visible = new Set(current?.paths);
    const offline = existing ? existing.paths.filter(p => !visible.has(p)) : [];
    const selected = new Set(paths);
    manual = manual.map(c => ({ ...c, paths: c.paths.filter(p => !selected.has(p)) }))
      .filter(c => c.paths.length > 1);
    savedId = existing?.id || 'manual-' + Date.now() + '-' + hash(paths[0]);
    manual.push({ id: savedId, category, name: name.trim(), paths: paths.concat(offline) });
  }
  const next = { manual, ignored: [...ignored] };
  if (!writeJSON(movieCollectionStore, next)) return reject('无法保存合集，请检查本机存储。');
  collectionState = next;
  post('collection-saved', { id: savedId });
  send();
}
