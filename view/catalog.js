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
const isSeries = (f) => (f.kind || f.category) === 'series';
const effective = (f) => ({ ...meta[f.mediaKey], ...manualMeta[f.mediaKey] });
const pretty = (f) =>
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
  for (const f of items) {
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
const groupFor = (f) => groups.get(uid(f)) || [f];
function viewingChoice(group, history = watch) {
  return continueChoice(group, history, meta[group[0]?.mediaKey]?.seasonEnds);
}
// Different encodes of the same episode share one place in the show's count.
// Unnumbered files have no reliable identity beyond their own path.
function episodeTally(group) {
  const episodes = new Set(), completed = new Set();
  for (const f of group) {
    const { season, number } = episodeParts(f);
    const id = number === null ? f.path : season + ':' + number;
    episodes.add(id);
    if (watch[f.path]?.completed) completed.add(id);
  }
  return { done: completed.size, total: episodes.size };
}
function posterState(group) {
  const series = isSeries(group[0]);
  const { done, total } = series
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
      label: english() ? count + ' watched' : '已看 ' + count + ' 集',
    };
  } else if (progress) {
    const percent = Math.round(progress.percent) + '%';
    if (series) {
      const { season, number } = episodeParts(target);
      const multi = seasonKeys(group).length > 1;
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
  if (n === 'unknown') return tr('其他分集');
  if (Number(n) === 0) return tr('特别篇');
  return english() ? 'Season ' + n : '第 ' + n + ' 季';
}
function tagLine(f, total) {
  return [
    isSeries(f) ? episodesLabel(total) : '',
    releaseYear(f),
    ratingValue(f) ? '★ ' + ratingValue(f).toFixed(1) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
function visibleCards() {
  const needle = $('search').value.trim().normalize('NFKC').toLowerCase(),
    cards = [];
  for (const [id, group] of groups) {
    const f = firstPlayable(group);
    if (
      active === 'saved' ? !likes.has(id) : active !== 'all' && !group.some((x) => x.category === active)
    )
      continue;
    const year = Number(releaseYear(f));
    if (decadeFilter !== 'all' && Math.floor(year / 10) * 10 !== Number(decadeFilter)) continue;
    if (needle) {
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
    cards.push(f);
  }
  const compare = new Intl.Collator(uiLocale, { numeric: true }).compare;
  const [field, order] = sortOrder.split('-');
  const value =
    field === 'rating'
      ? ratingValue
      : field === 'year'
        ? (f) => Number(releaseYear(f))
        : (f) => Number(!!meta[f.mediaKey]?.id);
  cards.sort((a, b) => {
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
function renderStatus() {
  $('errors').textContent = errors.join('\n');
  $('progress').textContent = busy
    ? tr('正在扫描文件夹…  ')
    : errors.includes(metaProgress)
      ? ''
      : metaProgress;
  $('refresh').disabled = busy || loadingMeta;
  $('enrich').disabled = busy || loadingMeta || !hasKey || !items.length;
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
  const sel = $('manage-category'),
    current = sel.value;
  sel.replaceChildren(...categories.map((c) => new Option(categoryName(c), c.id)));
  if (categories.some((c) => c.id === current)) sel.value = current;
  sel.onchange();
  $('key-state').textContent = hasKey ? tr('密钥已保存在本机') : tr('尚未设置密钥');
  syncKeyField();
}
function render() {
  renderFolders();
  renderNav();
  renderStatus();
  const years = [
    ...new Set(items.map((f) => Math.floor(Number(releaseYear(f)) / 10) * 10).filter(Boolean)),
  ].sort((a, b) => b - a);
  const select = $('year-filter');
  select.replaceChildren(
    new Option(tr('全部年代'), 'all'),
    ...years.map((y) => new Option(y + (english() ? 's' : ' 年代'), y)),
  );
  if (!years.includes(Number(decadeFilter))) decadeFilter = 'all';
  select.value = decadeFilter;
  artObserver?.disconnect();
  const cards = visibleCards();
  renderContinue(true, cards);
  $('count').textContent = countLabel(cards.length, 'title', ' 部');
  const grid = $('grid');
  wallPosters.clear();
  grid.replaceChildren();
  const fragment = document.createDocumentFragment();
  for (const f of cards) fragment.append(tile(f));
  grid.append(fragment);
  const empty = $('empty');
  empty.hidden = !!cards.length;
  if (empty.hidden) return;
  const first = !roots.length && !items.length,
    saved = active === 'saved';
  empty.replaceChildren(
    el(
      'h2',
      '',
      busy
        ? tr('正在查找影片…')
        : first
          ? tr('从一个影片文件夹开始')
          : saved
            ? tr('还没有收藏')
            : tr('没有找到影片'),
    ),
  );
  if (busy) return;
  empty.append(
    el(
      'p',
      '',
      first
        ? tr('电影和剧集会按海报排列，文件名和位置保持不变。')
        : saved
          ? tr('在首页或影片详情中点爱心，即可收藏。')
          : tr('试试其他筛选条件，或在设置中检查影片文件夹。'),
    ),
  );
  if (first)
    empty.append(action(tr('添加文件夹'), () => send('add'), 'light action', 'plus', tr('添加文件夹')));
}
