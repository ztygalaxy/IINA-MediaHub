function renderLaunch(value) {
  if (!value) return;
  $('launch-only').checked = !!value.on;
  $('launch-only').disabled = !!value.busy;
  $('launch-state').textContent =
    value.error ||
    value.notice ||
    (value.on ? tr('已开启，启动时只显示媒体库。') : tr('已关闭，使用 IINA 原有的启动设置。'));
}
function applyProgress(data) {
  if (data.quark) renderQuark(data.quark);
  if (data.refreshing && !refreshBase) refreshBase = new Set(groups.keys());
  if (!data.refreshing && refreshBase) {
    const added = [...groups.keys()].filter((key) => !refreshBase.has(key)).length;
    refreshResult = { total: groups.size, added };
    refreshBase = null;
  }
  if (data.busy || data.loadingMeta || data.folderStep) refreshResult = null;
  unavailable = data.unavailable || 0;
  metaStep = data.metaStep;
  errors = data.errors || [];
  busy = !!data.busy;
  checkingIndex = !!data.checkingIndex;
  if (data.report) report = data.report;
  loadingMeta = !!data.loadingMeta;
  setSourceBusy(!!data.folderStep);
  syncQuarkControls();
  if (data.folderStep) renderSourceMatch(data.folderStep);
  metaProgress = data.metaStep?.retrySeconds ? sourceRetryText(data.metaStep.retrySeconds) : data.metaProgress || '';
  if (metaStep?.automatic && $('adult-matching').checked)
    $('source-note').textContent = metaStep.retrySeconds ? metaProgress : tr('正在按番号匹配…') + ' ' + metaStep.current + ' / ' + metaStep.total;
  renderStatus();
}
function updatePrefs(data) {
  const previous = likes, locale = uiLocale, before = frames, unavailable = framesUnavailable;
  setUILanguage(data);
  applyPrefs(data);
  const changed = before !== frames;
  const favoritesChanged = previous.size !== likes.size || [...likes].some((id) => !previous.has(id));
  if (changed || locale !== uiLocale || unavailable !== framesUnavailable || (active === 'saved' && favoritesChanged))
    render(true);
  else if (favoritesChanged) {
    for (const card of document.querySelectorAll('.tile'))
      if (previous.has(card._id) !== likes.has(card._id)) card._favorite();
    const hero = $('feature').firstElementChild;
    if (hero?._file) {
      featureId = uid(hero._file);
      renderContinue(false, wall.cards);
    }
  }
  if (favoritesChanged || locale !== uiLocale)
    for (const b of document.querySelectorAll('.like-btn')) b._favorite();
  if (changed) refreshArt();
  const f = items.find((x) => x.path === openedPath);
  if (f && changed && !isSeries(f)) requestMovieGallery(f);
}
function applyLibrary(data) {
  const before = items.find((f) => f.path === openedPath);
  const oldGroup = before && groupFor(before);
  const previous = before && meta[before.mediaKey]?.id;
  const previousWatch = watch;
  ({
    items = [],
    roots = [],
    categories = [],
    meta = {},
    manualMeta = {},
    watch = {},
    report = [],
    hasKey = false,
  } = data);
  if (!['saved', 'all'].includes(active) && !categories.some((c) => c.id === active)) active = 'all';
  setUILanguage(data.cinema);
  applyPrefs(data.cinema);
  renderSources(data.sources);
  buildGroups();
  indexMovieCollections(data.movieCollections || []);
  applyProgress(data);
  renderExcluded(data.excluded || []);
  renderLaunch(data.launch);
  render(true);
  if (openedPath) {
    const f = items.find((x) => x.path === openedPath);
    // A background refresh must not replace the form while the user is typing.
    $('overlay').querySelector('.like-btn')?._favorite();
    if (editorSession) {
      if (f) refreshDetailWatch(previousWatch);
    } else if (!f || !inTab(f)) dismissDetail();
    else if (
      refreshDetailOnNextLibrary ||
      (oldGroup && (oldGroup.length !== groupFor(f).length ||
        oldGroup.some((ep, i) => ep.path !== groupFor(f)[i].path || !!ep.icloud !== !!groupFor(f)[i].icloud))) ||
      previous !== meta[f.mediaKey]?.id ||
      before?.mediaKey !== f.mediaKey
    )
      openDetail(f, { season: selectedSeason });
    else refreshDetailWatch(previousWatch);
  }
  refreshDetailOnNextLibrary = false;
}
function bindSettings() {
  bindSources();
  bindQuark();
  $('add').onclick = () => send('add');
  $('refresh').onclick = () => {
    if (!roots.length && quarkPanel.source.needsLogin && !quarkPanel.source.restoreError) return requestQuarkLogin();
    $('refresh').disabled = true;
    send('scan');
  };
  $('enrich').onclick = () => send('enrich');
  $('language-mode').onchange = (e) => send('language-mode', { mode: e.target.value });
  $('launch-only').onchange = ({ target }) => {
    target.disabled = true;
    send('set-launch-mode', { on: target.checked });
  };
  $('token').oninput = syncKeyField;
  function replaceKey(key) {
    $('token').value = '';
    syncKeyField();
    send('set-key', { key });
  }
  $('save-token').onclick = () => {
    const key = $('token').value.trim();
    if (key && key !== savedKeyMask) replaceKey(key);
  };
  $('erase-token').onclick = () => {
    if (confirm(tr('移除已保存的密钥？'))) replaceKey('');
  };
  const cat = $('manage-category'), home = $('category-home');
  cat.onchange = () => {
    const category = categories.find(c => c.id === cat.value);
    $('delete-category').disabled = !category || ['films', 'series'].includes(cat.value);
    home.disabled = !category;
    home.checked = !!category && category.showOnHome !== false;
  };
  home.onchange = () => {
    home.disabled = true;
    send('category-home', { id: cat.value, on: home.checked });
  };
  $('new-category').onclick = () => {
    const name = prompt(tr('输入新分类名称'));
    if (name) send('category-add', { name });
  };
  $('rename').onclick = () => {
    const name = prompt(tr('输入新的分类名称'), cat.selectedOptions[0]?.text);
    if (name) send('category-rename', { name, id: cat.value });
  };
  $('delete-category').onclick = () => {
    if (confirm(tr('删除这个分类？'))) send('category-delete', { id: cat.value });
  };
  $('manual').onclick = () => {
    const path = prompt(tr('输入文件夹的完整路径'));
    if (path) send('add-path', { path });
  };
  function toggleReport(show) {
    $('report').hidden = !show;
    $('toggle-report').textContent = tr(show ? '隐藏日志' : '查看日志');
  }
  $('toggle-report').onclick = () => toggleReport($('report').hidden);
  $('diagnose').onclick = () => {
    toggleReport(true);
    send('diagnose');
  };
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (link) {
      event.preventDefault();
      send('open-url', { url: link.href });
    }
  });
}
function bindNavigation() {
  loadToolbar();
  bindWall();
  bindTileMenu();
  bindSelectMenus();
  $('overlay').onclick = (e) => {
    if (e.target === $('overlay')) closeDetail();
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openedPath && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      closeDetail();
    } else if (e.key === 'Escape' && currentSet && !openedPath && !filtersOpen &&
               !e.defaultPrevented && !document.querySelector('dialog[open]')) {
      leaveCollection();
    }
  });
  $('search').oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(render, 130);
  };
  $('sort').onchange = (e) => {
    sortOrder = e.target.value;
    render();
  };
  $('year-filter').onchange = (e) => {
    decadeFilter = e.target.value;
    render();
  };
  $('clear-filters').onclick = () => {
    $('sort').value = sortOrder = 'featured';
    clearFilters();
  };
}
function applyWatchDelta({ changes }) {
  // Unchanged paths resolve to the live record. Only the edited paths need
  // their old values for the detail view and the resume point comparison.
  const previous = Object.create(watch);
  const changed = new Set();
  for (const [path, value] of Object.entries(changes)) {
    const file = filesByPath.get(path);
    if (!file) continue;
    previous[path] = watch[path];
    if (value === null) delete watch[path];
    else watch[path] = value;
    changed.add(uid(file));
  }
  if (!changed.size) return;
  updateContinue(changes, previous);
  for (const id of changed) wallPosters.get(id)?.();
  refreshCollectionWatch(changes);
  const current = filesByPath.get(openedPath);
  if (current && changed.has(uid(current))) refreshDetailWatch(previous);
}
function connectHost() {
  function showError(message) {
    $('play-error-text').textContent = message;
    $('play-error').showModal();
  }
  const refreshSelected = (d, association = false) => {
    if (d.path !== openedPath) return;
    if (d.error) {
      editorSession?.setPending(false, association ? '' : d.error);
      if (association && matching) matching.note.textContent = d.error;
      return;
    }
    editorSession = null;
    refreshDetailOnNextLibrary = true;
  };
  const events = {
    library: applyLibrary,
    'watch-delta': applyWatchDelta,
    'cinema-prefs': updatePrefs,
    'cinema-art': artResult,
    'detail-cast': showDetailCast,
    'cinema-note': (d) => {
      $('frame-note').textContent = d.text;
      refreshArt();
    },
    'movie-gallery': showMovieGallery,
    season: showSeason,
    'season-artwork': (d) => seasonResponse(d, true),
    progress: applyProgress,
    'source-note': (message) => { $('source-note').textContent = message; },
    'source-settings': renderSources,
    'source-result': renderSourceMatch,
    'source-review': showSourceReview,
    'quark-folders': showQuarkFolders,
    'quark-login-status': quarkLoginStatus,
    'quark-request-login': requestQuarkLogin,
    'quark-error': quarkError,
    'quark-updated': updateQuark,
    'quark-wait': (on) => { $('quark-wait').hidden = !on; },
    'collection-error': showError,
    'play-error': showError,
    launch: renderLaunch,
    'poster-ready': (d) => posterReady(d.key),
    candidates: showCandidates,
    association: (d) => refreshSelected(d, true),
    'local-saved': refreshSelected,
    'collection-saved': collectionSaved,
    'cache-pruned': () => {
      artCache.clear();
      seasonDetails = {};
    },
    watch: (d) => {
      const previous = watch;
      watch = d.watch;
      renderContinue();
      for (const refresh of wallPosters.values()) refresh(previous);
      refreshDetailWatch(previous);
    },
  };
  if (window.iina) {
    for (const [name, handle] of Object.entries(events)) {
      iina.onMessage(name, (d) => handle(typeof d?.p === 'string' ? JSON.parse(d.p) : d));
    }
  }
  send('ready', { locale: navigator.languages?.[0] || navigator.language });
}
const uiLabels = collectLabels();
bindNavigation();
bindSettings();
connectHost();
