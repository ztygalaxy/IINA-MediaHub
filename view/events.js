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
  errors = data.errors || [];
  busy = !!data.busy;
  loadingMeta = !!data.loadingMeta;
  metaProgress = data.metaProgress || '';
  renderStatus();
}
function updatePrefs(data) {
  const changed = frames !== data.frames;
  setUILanguage(data);
  applyPrefs(data);
  render();
  if (changed) refreshArt();
  const f = items.find((x) => x.path === openedPath);
  const favoriteButton = $('overlay').querySelector('.like-btn');
  if (f && favoriteButton) favoriteButton.replaceWith(favorite(f));
  if (f && changed && !isSeries(f)) requestMovieGallery(f);
}
function applyLibrary(data) {
  const before = items.find((f) => f.path === openedPath);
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
  buildGroups();
  applyProgress(data);
  renderExcluded(data.excluded || []);
  renderLaunch(data.launch);
  render();
  if (openedPath) {
    const f = items.find((x) => x.path === openedPath);
    if (!f) closeDetail();
    else if (
      refreshDetailOnNextLibrary ||
      previous !== meta[f.mediaKey]?.id ||
      before?.mediaKey !== f.mediaKey
    )
      openDetail(f, { season: selectedSeason });
    else refreshDetailWatch(previousWatch);
  }
  refreshDetailOnNextLibrary = false;
}
function bindSettings() {
  $('add').onclick = () => send('add');
  $('refresh').onclick = () => send('scan');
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
  const cat = $('manage-category');
  cat.onchange = () =>
    ($('delete-category').disabled = !cat.value || ['films', 'series'].includes(cat.value));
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
  $('overlay').onclick = (e) => {
    if (e.target === $('overlay')) closeDetail();
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openedPath && !$('settings-window').open) closeDetail();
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
    decadeFilter = 'all';
    $('search').value = '';
    render();
  };
}
function connectHost() {
  const refreshSelected = (d) => {
    if (d.path !== openedPath) return;
    if (d.error && matching) {
      matching.note.textContent = d.error;
      for (const b of matching.results.querySelectorAll('button')) b.disabled = false;
    } else refreshDetailOnNextLibrary = true;
  };
  const events = {
    library: applyLibrary,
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
    launch: renderLaunch,
    'poster-ready': (d) => posterReady(d.key),
    candidates: showCandidates,
    association: refreshSelected,
    'local-saved': refreshSelected,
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
