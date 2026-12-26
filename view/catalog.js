const $ = (id) => document.getElementById(id);
function el(tag, classes, text) {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  if (text !== undefined) node.textContent = text;
  return node;
}
function send(event, data = {}) {
  if (window.iina) iina.postMessage(event, data);
  else $('errors').textContent = tr('请在 IINA 中打开媒体库。');
}
let roots = [],
  categories = [],
  items = [],
  errors = [],
  report = [],
  meta = {},
  manualMeta = {},
  watch = {};
let busy = false,
  checkingIndex = false,
  loadingMeta = false,
  hasKey = false,
  metaProgress = '',
  active = 'all',
  sortOrder = 'featured',
  decadeFilter = 'all';
let openedPath = '',
  selectedSeason = null,
  matching = null,
  seasonDetails = {},
  currentSeasonRequest = '',
  refreshDetailOnNextLibrary = false,
  searchTimer,
  compactEpisodes = false;
const groups = new Map();
const filesByPath = new Map();
const hiddenCategories = new Set();
const isSeries = (f) => (f.kind || f.category) === 'series';
const effective = (f) => ({ ...meta[f.mediaKey], ...manualMeta[f.mediaKey] });
const pretty = (f) =>
  f.movieSet?.name ||
  manualMeta[f.mediaKey]?.title ||
  meta[f.mediaKey]?.title ||
  (f.unidentified ? tr(f.title) : f.title) ||
  tr('未命名');
const releaseYear = (f) => manualMeta[f.mediaKey]?.year || meta[f.mediaKey]?.year || f.year || '';
const ratingValue = (f) => Number(meta[f.mediaKey]?.rating) || 0;
const categoryName = (c) => (['films', 'series'].includes(c.id) ? tr(c.name) : c.name);
const seasonOf = (f) => episodeParts(f).season ?? 'unknown';
const orderOf = (n) => (typeof n === 'number' ? n : Infinity);
function buildGroups() {
  groups.clear();
  filesByPath.clear();
  hiddenCategories.clear();
  for (const c of categories) if (c.showOnHome === false) hiddenCategories.add(c.id);
  for (const f of items) {
    filesByPath.set(f.path, f);
    const id = uid(f);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(f);
  }
  for (const group of groups.values())
    group.sort(
      (a, b) =>
        orderOf(seasonOf(a)) - orderOf(seasonOf(b)) ||
        orderOf(episodeParts(a).number) - orderOf(episodeParts(b).number) ||
        a.path.localeCompare(b.path, uiLocale, { numeric: true }),
    );
}
function inTab(f) {
  return active === 'all' || active === 'saved' ? !hiddenCategories.has(f.category) : f.category === active;
}
// Filter before picking the representative, resume target or version of a mixed series.
function tabGroup(group) {
  if (!hiddenCategories.size && (active === 'all' || active === 'saved')) return group;
  return group.every(inTab) ? group : group.filter(inTab);
}
const groupFor = (f) => tabGroup(groups.get(uid(f)) || [f]);
function viewingChoice(group, history = watch) {
  return continueChoice(group, history, meta[group[0]?.mediaKey]?.seasonEnds);
}
// Different encodes of the same episode share one place in the show's count.
// Unnumbered files have no reliable identity beyond their own path.
function episodeTally(group) {
  const episodes = new Set(), completed = new Set(), seasons = new Set();
  let extras = 0;
  for (const f of group) {
    const id = episodeId(f);
    if (watch[f.path]?.completed) completed.add(id);
    if (episodes.has(id)) continue;
    episodes.add(id);
    const { season, number } = episodeParts(f);
    if (season > 0 && number > 0) seasons.add(season);
    else extras++;
  }
  return { done: completed.size, total: episodes.size, seasons: seasons.size, extras };
}
function seriesSummary(group, includeSeasons = false) {
  const { total, seasons, extras } = episodeTally(group);
  return [
    includeSeasons && seasons > 1 && countLabel(seasons, 'season', ' 季'),
    total > extras && episodesLabel(total - extras),
    extras && countLabel(extras, 'extra', ' 个附加视频'),
  ].filter(Boolean).join(' · ');
}
function posterState(group) {
  const series = isSeries(group[0]);
  const { done, total, seasons, extras } = series
    ? episodeTally(group)
    : { done: watch[group[0].path]?.completed ? 1 : 0, total: 1 };
  const target = viewingChoice(group)?.target;
  const progress = target && watchInfo(target.path);
  const action = !target ? tr('播放') : progress ? tr('继续播放') : tr('播放下一集');
  const state = { total, target, action, status: null };
  if (done === total) {
    state.status = { kind: 'watched', label: tr('已看') };
  } else if (done) {
    const count = done + '/' + total;
    state.status = {
      kind: 'series',
      compact: count,
      label: english() ? count + ' watched' : '已看 ' + count + (extras ? ' 个视频' : ' 集'),
    };
  } else if (progress) {
    const percent = Math.round(progress.percent) + '%';
    if (series) {
      const { season, number } = episodeParts(target);
      const multi = seasons > 1 || season === 0;
      const code = number === null ? '' : (multi ? 'S' + season : '') + 'E' + number;
      const episode = number === null || multi ? code : episodeLabel(number);
      state.status = {
        kind: 'series',
        compact: [code, percent].filter(Boolean).join(' '),
        label: [episode, percent].filter(Boolean).join(' · '),
      };
    } else {
      state.status = { kind: 'movie', percent: progress.percent, label: tr('播放进度') + ' ' + percent };
    }
  }
  return state;
}
const seasonKeys = (group) => [...new Set(group.map(seasonOf))];
const firstPlayable = (group) => group.find((x) => !x.icloud) || group[0];
function seasonLabel(n) {
  if (n === 'unknown') return tr('附加视频');
  if (Number(n) === 0) return tr('特别篇');
  return english() ? 'Season ' + n : '第 ' + n + ' 季';
}
function tagLine(f) {
  return [
    f.path.startsWith('quark://') ? tr('夸克网盘') : '',
    isSeries(f) ? seriesSummary(groupFor(f)) : '',
    releaseYear(f),
    ratingValue(f) ? '★ ' + ratingValue(f).toFixed(1) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
function* collectionGroups() {
  for (const [id, files] of groups) {
    if (active === 'saved' && !likes.has(id)) continue;
    const group = tabGroup(files);
    if (group.length) yield group;
  }
}
function hasFilters() {
  return !!$('search').value.trim() || decadeFilter !== 'all';
}
function newestFirst(a, b) {
  return (b.addedAt || 0) - (a.addedAt || 0) || (b.createdAt || 0) - (a.createdAt || 0);
}
function visibleCards() {
  const needle = $('search').value.trim().normalize('NFKC').toLowerCase(),
    additions = sortOrder === 'added-desc' ? new Map() : null,
    cards = [], shownSets = new Set();
  for (const group of collectionGroups()) {
    let f = firstPlayable(group);
    const set = movieMembership.get(f.path);
    if (currentSet && set !== currentSet) continue;
    // Favorites and specific member searches keep individual films addressable.
    if (set && !currentSet && active !== 'saved' && decadeFilter === 'all' &&
        (!needle || set.name.normalize('NFKC').toLowerCase().includes(needle))) {
      if (shownSets.has(set.id)) continue;
      shownSets.add(set.id);
      f = { ...firstPlayable(set.files), movieSet: set };
    }
    const year = Number(releaseYear(f));
    if (decadeFilter !== 'all' && Math.floor(year / 10) * 10 !== Number(decadeFilter)) continue;
    if (needle && !f.movieSet) {
      const m = effective(f);
      const names = [
        pretty(f),
        f.title,
        m.originalTitle,
        meta[f.mediaKey]?.title,
        releaseYear(f),
        ...(m.aliases || []),
        ...group.map((x) => x.name),
      ];
      if (!names.join(' ').normalize('NFKC').toLowerCase().includes(needle)) continue;
    }
    // Rank by the newest visible episode without changing which episode represents the show.
    if (additions) additions.set(f, (f.movieSet?.files || group).reduce((a, b) => newestFirst(a, b) > 0 ? b : a));
    cards.push(f);
  }
  const compare = new Intl.Collator(uiLocale, { numeric: true }).compare;
  if (currentSet && sortOrder === 'featured') {
    const order = new Map(currentSet.files.map((f, index) => [f.path, index]));
    return cards.sort((a, b) => order.get(a.path) - order.get(b.path));
  }
  const [field, order] = sortOrder.split('-');
  const value =
    field === 'rating'
      ? ratingValue
      : field === 'year'
        ? (f) => Number(releaseYear(f))
        : (f) => Number(!!meta[f.mediaKey]?.id);
  cards.sort((a, b) => {
    if (additions) return newestFirst(additions.get(a), additions.get(b)) || compare(pretty(a), pretty(b));
    const names = compare(pretty(a), pretty(b));
    if (field === 'title') return order === 'desc' ? -names : names;
    const x = value(a),
      y = value(b);
    return (x && y && order === 'asc' ? x - y : y - x) || names;
  });
  return cards;
}
function watchInfo(path) {
  const w = watch[path];
  if (!resumable(w)) return null;
  return { ...w, percent: (w.position * 100) / w.duration };
}
function niceTime(seconds) {
  const minutes = Math.ceil(seconds / 60),
    h = Math.floor(minutes / 60);
  return [
    h ? h + (english() ? ' hr' : ' 小时') : '',
    minutes % 60 ? (minutes % 60) + (english() ? ' min' : ' 分钟') : '',
  ]
    .filter(Boolean)
    .join(' ');
}
function seasonEpisodeLabel(f) {
  if (!isSeries(f)) return '';
  const { season, number } = episodeParts(f);
  return number === null ? '' : seasonLabel(season) + ' · ' + episodeLabel(number);
}
function watchTitle(f) {
  return [pretty(f), seasonEpisodeLabel(f)].filter(Boolean).join(' · ');
}
let refreshBase = null, refreshResult = null, unavailable = 0, metaStep;
function renderRefresh() {
  const running = busy || loadingMeta || !!refreshBase;
  const feedback = $('refresh-feedback'), meter = $('refresh-meter');
  const warning = unavailable
    ? tr('部分文件夹无法访问。已保留上次的记录，请检查磁盘连接和访问权限后重试。')
    : errors[0] || metaProgress;
  const retry = !running && !!warning;
  $('refresh').disabled = running || matchingSource || (!roots.length && !quarkConnected);
  $('refresh').textContent = tr(!roots.length && quarkPanel.source.needsLogin ? '重新扫码' :
    retry ? '↻ 重试' : '↻ 刷新片库');
  let message = '';
  if (running) message = loadingMeta && !busy ? metaProgress : tr('正在扫描文件夹…  ').trim();
  else if (retry) message = warning;
  else if (refreshResult) {
    const { total, added } = refreshResult;
    const counts = english() ? countLabel(total, 'title') + ', ' + added + ' new'
      : total + ' 部影片，新增 ' + added + ' 部';
    message = '✓ ' + tr('刷新完成') + ' · ' + counts;
  }
  feedback.hidden = !message;
  feedback.classList.toggle('notice', retry);
  $('refresh-message').textContent = message;
  meter.hidden = !running;
  if (loadingMeta && !busy && metaStep?.total > 1) {
    meter.max = metaStep.total;
    meter.value = metaStep.current;
  } else meter.removeAttribute('value');
}
function renderStatus() {
  $('errors').textContent = errors.join('\n');
  $('progress').textContent = busy && !checkingIndex
    ? tr('正在扫描文件夹…  ')
    : errors.includes(metaProgress)
      ? ''
      : metaProgress;
  renderRefresh();
  $('enrich').disabled = busy || loadingMeta || matchingSource || !!refreshBase || !hasKey || !items.length;
  $('report').textContent = [...errors, ...report].join('\n');
}
function renderFolders() {
  const box = $('folders');
  box.replaceChildren();
  for (const path of roots) {
    const chip = el('div', 'folder'),
      label = el('span', '', '▣ ' + path);
    label.title = path;
    chip.append(
      label,
      button(tr('移除此文件夹'), () => send('remove', { path }), '', '', '×'),
    );
    box.append(chip);
  }
  const sel = $('manage-category');
  // New categories are appended. Let the user set visibility right after creation.
  const current = sel.options.length && categories.length > sel.options.length
    ? categories[categories.length - 1].id : sel.value;
  sel.replaceChildren(...categories.map((c) => new Option(categoryName(c), c.id)));
  if (categories.some((c) => c.id === current)) sel.value = current;
  sel.onchange();
  $('key-state').textContent = hasKey ? tr('密钥已保存在本机') : tr('尚未设置密钥');
  syncKeyField();
}
function render(preservePosition = false) {
  const anchor = preservePosition && wallPosition();
  renderFolders();
  renderNav();
  renderCollectionActions();
  renderStatus();
  const years = [
    ...new Set((currentSet?.files || items.filter(inTab)).map((f) => Math.floor(Number(releaseYear(f)) / 10) * 10).filter(Boolean)),
  ].sort((a, b) => b - a);
  const select = $('year-filter');
  select.replaceChildren(
    new Option(tr('全部年代'), 'all'),
    ...years.map((y) => new Option(y + (english() ? 's' : ' 年代'), y)),
  );
  if (!years.includes(Number(decadeFilter))) decadeFilter = 'all';
  select.value = decadeFilter;
  const cards = visibleCards();
  renderActiveFilters(cards.length);
  renderContinue(true, cards);
  $('count').textContent = countLabel(cards.length, 'title', ' 部');
  const empty = $('empty');
  empty.hidden = !!cards.length;
  renderWall(cards, anchor);
  if (empty.hidden) return;
  const state = emptyState();
  empty.replaceChildren(el('h2', '', tr(state.title)));
  if (state.hint) empty.append(el('p', '', tr(state.hint)));
  if (state.clear)
    empty.append(action(tr('清除筛选'), clearFilters, 'light action', 'close', tr('清除筛选')));
  if (state.add)
    empty.append(action(tr('添加文件夹'), () => send('add'), 'light action', 'plus', tr('添加文件夹')));
}
function emptyState() {
  if (busy) return { title: '正在查找影片…' };
  if (!roots.length && !items.length && !quarkConnected)
    return { title: '从一个影片文件夹开始', hint: '电影和剧集会按海报排列，文件名和位置保持不变。', add: true };
  if (hasFilters() && !collectionGroups().next().done)
    return { title: '没有符合条件的影片', hint: '试试其他片名或年代。', clear: true };
  if (active === 'all' && items.length && hiddenCategories.size)
    return { title: '首页暂无影片', hint: '从顶部分类浏览影片，或在分类管理中开启“在首页显示”。' };
  if (active === 'saved')
    return { title: '还没有收藏', hint: '在首页或影片详情中点爱心，即可收藏。' };
  if (!['all', 'films', 'series'].includes(active))
    return { title: '这个分类还没有影片', hint: '打开影片详情，在“编辑资料”中选择此分类并保存。' };
  return { title: '没有找到影片', hint: '试试其他筛选条件，或在设置中检查影片文件夹。' };
}
