const filmSets = new Map(), movieMembership = new Map();
let currentSet = null, collectionReturn = null, collectionEditor = null;

function indexMovieCollections(records) {
  filmSets.clear();
  movieMembership.clear();
  for (const record of records) {
    const files = record.paths.map(p => filesByPath.get(p));
    if (files.length < 2 || files.some(f => !f || isSeries(f) || f.category !== record.category)) continue;
    const set = { ...record, files };
    filmSets.set(set.id, set);
    for (const f of files) movieMembership.set(f.path, set);
  }
  if (currentSet) {
    const next = filmSets.get(currentSet.id);
    if (next && next.files.every(inTab)) currentSet = next;
    else restoreCollectionView();
  }
}

function collectionDestination(set) {
  const movies = set.files.filter(f => !f.icloud);
  const partial = latestWatchedFile(movies.filter(f => resumable(watch[f.path])), watch);
  return partial || movies.find(f => !watch[f.path]?.completed) || movies[0];
}

function collectionAction(set, play) {
  const target = collectionDestination(set);
  play.hidden = !target;
  if (!target) return;
  const label = resumable(watch[target.path]) ? tr('继续播放') : tr('播放');
  play.title = label + ' · ' + pretty(target);
  play.setAttribute('aria-label', play.title);
  const caption = play.querySelector('span');
  if (caption) caption.textContent = label;
  play.onclick = (e) => {
    e.stopPropagation();
    send('play', { path: target.path });
  };
}

function collectionTile(f) {
  const card = el('article', 'tile collection-tile');
  const set = f.movieSet, count = countLabel(set.files.length, 'film', ' 部');
  const art = posterElement(filesByPath.get(f.path), 'frame', true);
  const badge = el('span', 'collection-badge');
  badge.append(icon('collection'), count);
  const play = button(tr('播放'), null, 'play-hot', 'play');
  art.append(badge, play);
  const title = el('b', '', set.name), sub = el('small');
  title.title = set.name;
  card.append(art, title, sub);
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card._id = set.id;
  card._favorite = () => {};
  card._watch = () => {
    const group = filmSets.get(set.id);
    if (!group) return;
    const done = group.files.filter(x => watch[x.path]?.completed).length;
    const seen = english() ? done + ' watched' : '已看 ' + done + ' 部';
    sub.textContent = done ? tr('合集') + ' · ' + seen : tr(group.automatic ? '自动合集' : '电影合集');
    card.setAttribute('aria-label', [tr('打开合集'), group.name, count, done && seen].filter(Boolean).join(' · '));
    collectionAction(group, play);
  };
  card._watch();
  card.onclick = () => enterCollection(card._file.movieSet);
  card.onkeydown = e => {
    if (e.target === card && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      card.onclick();
    }
  };
  return card;
}

function refreshCollectionWatch(changes) {
  const ids = new Set(Object.keys(changes).map(p => movieMembership.get(p)?.id).filter(Boolean));
  for (const id of ids) wallPosters.get(id)?.();
  if (currentSet && ids.has(currentSet.id)) collectionAction(currentSet, $('collection-play'));
}

function enterCollection(set) {
  collectionReturn = { y: window.scrollY, search: $('search').value, decade: decadeFilter,
    filters: filtersOpen, sort: sortOrder, id: set.id };
  currentSet = set;
  sortOrder = 'featured';
  filtersOpen = false;
  clearFilters();
  window.scrollTo(0, 0);
  $('collection-back').focus({ preventScroll: true });
}

function restoreCollectionView() {
  const saved = collectionReturn;
  currentSet = collectionReturn = null;
  $('search').value = saved.search;
  decadeFilter = saved.decade;
  filtersOpen = saved.filters;
  sortOrder = saved.sort;
  return saved;
}

function leaveCollection() {
  const saved = restoreCollectionView();
  render();
  window.scrollTo(0, saved.y);
  layoutWall();
  [...$('grid').children].find(card => card._id === saved.id)?.focus({ preventScroll: true });
}

function movieCategoryOptions() {
  return categories.filter(c => c.id !== 'series');
}

function assignCollection(set, category) {
  if (category !== set.category)
    send('collection-category', { id: set.id, previous: set.paths, from: set.category, category });
}

function collectionCategoryPicker(set) {
  const label = el('label', 'filter-btn collection-category');
  label.title = tr('调整分类');
  const select = el('select');
  select.setAttribute('aria-label', label.title);
  select.append(...movieCategoryOptions().map(c => new Option(categoryName(c), c.id)));
  select.value = set.category;
  select.onchange = () => {
    assignCollection(set, select.value);
    select.value = set.category;
  };
  label.append(icon('grid'), el('span', '', label.title), select);
  return label;
}

function renderCollectionActions() {
  const actions = $('filter-action'), back = $('collection-navigation');
  back.replaceChildren();
  $('sort').value = sortOrder;
  $('sort').options[0].text = tr(currentSet ? '合集顺序' : '有资料的影片优先');
  $('collection').classList.toggle('inside-collection', !!currentSet);
  if (currentSet) {
    $('section-name').textContent = currentSet.name;
    $('section-name').title = currentSet.name;
    const goBack = action(tr('返回片库'), leaveCollection, 'filter-btn', 'back');
    goBack.id = 'collection-back';
    back.append(goBack);
    const play = action(tr('播放'), null, 'filter-btn', 'play', tr('播放'));
    play.id = 'collection-play';
    collectionAction(currentSet, play);
    actions.prepend(play, collectionCategoryPicker(currentSet),
      action(tr('编辑合集'), () => editCollection(currentSet), 'filter-btn', 'edit', tr('编辑合集')));
  } else {
    $('section-name').removeAttribute('title');
    if (active !== 'all' && active !== 'saved' && items.some(f => inTab(f) && !isSeries(f)))
      actions.prepend(action(tr('新建合集'), () => editCollection(), 'filter-btn', 'collection', tr('新建合集')));
  }
}

function editCollection(set = null, seed = null) {
  const dialog = $('collection-editor'), name = $('collection-name'), search = $('collection-search');
  const choose = $('collection-choice'), list = $('collection-list'), all = $('collection-all');
  const category = set?.category || seed?.category || active;
  const options = [...filmSets.values()].filter(c => c.category === category);
  choose.replaceChildren(new Option(tr('新建合集'), ''),
    ...options.map(c => new Option(c.name, c.id)));
  choose.hidden = !!set || !options.length;
  choose.value = set?.id || '';
  collectionEditor = { pending: false, set };
  const compare = new Intl.Collator(uiLocale, { numeric: true }).compare;
  let films, filtered, selected;
  function summarize() {
    const n = selected.size;
    $('collection-selected').textContent = english() ? n + ' selected' : '已选 ' + n + ' 部';
    $('collection-save').disabled = n < 2 || !name.value.trim() || collectionEditor.pending;
    all.disabled = !filtered.length;
    all.textContent = tr(filtered.length && filtered.every(f => selected.has(f.path)) ? '取消全选' : '全选结果');
    $('collection-info').textContent = tr(n < 2 ? '请至少选择两部电影。' :
      set?.automatic ? '保存后改为手动管理此合集。' : '仅在当前分类中归组。');
  }
  function draw() {
    const needle = search.value.trim().normalize('NFKC').toLowerCase();
    filtered = films.filter(f => [pretty(f), f.name, releaseYear(f)].join(' ').normalize('NFKC').toLowerCase().includes(needle));
    const rows = filtered.map(f => {
      const row = el('label', 'collection-option'), box = el('input');
      box.type = 'checkbox';
      box.checked = selected.has(f.path);
      box.onchange = () => {
        if (box.checked) selected.add(f.path);
        else selected.delete(f.path);
        summarize();
      };
      row.append(box, el('span', '', pretty(f)), el('small', '', releaseYear(f)));
      row.title = f.path;
      return row;
    });
    if (!rows.length) rows.push(el('p', '', tr('没有可加入的电影。')));
    list.replaceChildren(...rows);
    summarize();
  }
  function loadSet(group) {
    collectionEditor.set = set = group;
    $('collection-heading').textContent = tr(set ? '编辑合集' : '新建合集');
    $('collection-dissolve').hidden = !set;
    name.value = set?.name || '';
    search.value = '';
    selected = new Set(set?.paths || []);
    if (seed) selected.add(seed.path);
    films = items.filter(f => !isSeries(f) && f.category === category &&
      (!movieMembership.has(f.path) || movieMembership.get(f.path).id === set?.id));
    films.sort((a, b) => Number(selected.has(b.path)) - Number(selected.has(a.path)) ||
      compare(pretty(a), pretty(b)) || compare(a.path, b.path));
    draw();
    list.scrollTop = 0;
  }
  choose.onchange = () => loadSet(filmSets.get(choose.value) || null);
  search.oninput = () => { draw(); list.scrollTop = 0; };
  search.onkeydown = e => { if (e.key === 'Enter') e.preventDefault(); };
  name.oninput = summarize;
  all.onclick = () => {
    const remove = filtered.every(f => selected.has(f.path));
    for (const f of filtered) {
      if (remove) selected.delete(f.path);
      else selected.add(f.path);
    }
    draw();
  };
  $('collection-cancel').onclick = () => dialog.close();
  $('collection-dissolve').onclick = () => dissolveCollection(set);
  $('collection-form').onsubmit = e => {
    e.preventDefault();
    if ($('collection-save').disabled) return;
    collectionEditor.pending = true;
    $('collection-save').disabled = true;
    send('save-collection', { id: set?.id, previous: set?.paths, name: name.value.trim(), paths: [...selected] });
  };
  dialog.onclose = () => {
    collectionEditor = null;
    list.replaceChildren();
    choose.replaceChildren();
    name.value = search.value = '';
  };
  loadSet(set);
  dialog.showModal();
  name.focus();
}

function dissolveCollection(set) {
  const confirm = $('collection-confirm');
  $('collection-confirm-heading').textContent = english() ? 'Dissolve “' + set.name + '”?' : '解散「' + set.name + '」？';
  $('collection-alert').textContent = '';
  $('collection-keep').onclick = () => confirm.close();
  $('collection-accept').disabled = false;
  $('collection-accept').onclick = () => {
    $('collection-accept').disabled = true;
    send('save-collection', { id: set.id, previous: set.paths, dissolve: true });
  };
  confirm.showModal();
}

function collectionSaved({ id, error }) {
  const confirm = $('collection-confirm'), editor = $('collection-editor');
  if (error) {
    if (collectionEditor) collectionEditor.pending = false;
    $('collection-save').disabled = false;
    $('collection-accept').disabled = false;
    $(confirm.open ? 'collection-alert' : 'collection-info').textContent = error;
    return;
  }
  if (confirm.open) confirm.close();
  if (editor.open) editor.close();
  // Saving an automatic set assigns a persistent ID before the next library event.
  if (currentSet && id) currentSet = { ...currentSet, id };
}
