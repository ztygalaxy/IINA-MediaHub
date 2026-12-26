const paths = {
  collection: 'M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4',
  play: 'M6 4.6Q6 2.5 8 3.6L21 11Q22.6 12 21 13L8 20.4Q6 21.5 6 19.4Z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  heart:
    'M20.6 5.5a5.5 5.5 0 00-7.8 0l-.8.9-.8-.9a5.5 5.5 0 00-7.8 7.8L12 21l8.6-7.7a5.5 5.5 0 000-7.8z',
  list: 'M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13',
  locate: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 2v4m0 12v4M2 12h4m12 0h4M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  check: 'M5 12.5 10 17.5 19.5 6.5',
  search: 'M17 10a7 7 0 11-14 0 7 7 0 0114 0zm-2 5 6 6',
  next: 'm9 5 7 7-7 7',
  prev: 'm15 5-7 7 7 7',
  home: 'M3 10 12 3l9 7v10h-6v-7H9v7H3z',
  tv: 'M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M8 21h8',
  movie: 'M3 10h18v10H3zM3 10 2 5l18-3 1 5ZM8 5l3 3m3-4 3 3',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  back: 'M20 12H4m7-7-7 7 7 7',
};
function icon(name, fill = false) {
  const ns = 'http://www.w3.org/2000/svg',
    svg = document.createElementNS(ns, 'svg'),
    p = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', paths[name]);
  p.setAttribute('fill', fill || name === 'play' || name === 'pause' ? 'currentColor' : 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', name === 'play' ? '1' : '1.8');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  svg.append(p);
  return svg;
}
function button(label, fn, cls = '', ic = '', caption = '', pressed) {
  const b = el('button', cls);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  if (ic) b.append(icon(ic, ic === 'heart' && pressed === true && cls.includes('round')));
  if (caption) b.append(el('span', '', caption));
  if (pressed !== undefined) b.setAttribute('aria-pressed', String(!!pressed));
  b.onclick = fn;
  return b;
}
Object.assign(paths, {
  options:
    'M11.12 2.05L12.88 2.05Q13.67 2.05 13.83 2.86L14.03 3.8Q14.34 5.8 16.38 4.77L17.17 4.27Q17.85 3.78 18.41 4.34' +
    'L19.66 5.59Q20.22 6.15 19.76 6.83L19.23 7.64Q18.04 9.27 20.21 9.98L21.12 10.19Q21.95 10.32 21.95 11.12' +
    'L21.95 12.88Q21.95 13.67 21.14 13.83L20.2 14.03Q18.2 14.34 19.23 16.38L19.73 17.17Q20.22 17.85 19.66 18.41' +
    'L18.41 19.66Q17.85 20.22 17.17 19.76L16.36 19.23Q14.73 18.04 14.02 20.21L13.81 21.12Q13.68 21.95 12.88 21.95' +
    'L11.12 21.95Q10.33 21.95 10.17 21.14L9.97 20.2Q9.66 18.2 7.62 19.23L6.83 19.73Q6.15 20.22 5.59 19.66' +
    'L4.34 18.41Q3.78 17.85 4.24 17.17L4.77 16.36Q5.96 14.73 3.79 14.02L2.88 13.81Q2.05 13.68 2.05 12.88' +
    'L2.05 11.12Q2.05 10.33 2.86 10.17L3.8 9.97Q5.8 9.66 4.77 7.62L4.27 6.83Q3.78 6.15 4.34 5.59' +
    'L5.59 4.34Q6.15 3.78 6.83 4.24L7.64 4.77Q9.27 5.96 9.98 3.79L10.19 2.88Q10.32 2.05 11.12 2.05' +
    'ZM15.35 12a3.35 3.35 0 1 1-6.7 0 3.35 3.35 0 1 1 6.7 0Z',
  filter: 'M3 6h18M6 12h12m-9 6h6',
  edit: 'M4.3 15.7 16.4 3.6a2 2 0 0 1 2.83 0l1.17 1.17a2 2 0 0 1 0 2.83L8.3 19.7 3 21zM14.6 5.4l4 4',
  reveal: 'M9 18H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2.5 3H20a2 2 0 0 1 2 2v2.5M19.5 15a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM18.4 17.9l3.1 3.1',
  close: 'm6 6 12 12M18 6 6 18',
  plus: 'M12 4v16M4 12h16',
  refresh: 'M4 10a8 8 0 1 1 2 8M4 4v6h6',
});
let featureId = '',
  focusList = [],
  focusReasons = [],
  filtersOpen = false,
  railSignature = '';
function action(label, fn, cls, ic, caption = '', pressed) {
  const b = button(label, fn, cls, ic, caption, pressed);
  b.title = label;
  return b;
}
function openSettings() {
  $('settings-window').showModal();
  $('settings-window').scrollTop = 0;
}
function setTools(show, focus = false) {
  clearTimeout(searchTimer);
  filtersOpen = show;
  render();
  if (focus) {
    $('search').focus();
    $('search').select();
  }
}
function clearFilters() {
  clearTimeout(searchTimer);
  $('search').value = '';
  decadeFilter = 'all';
  render();
}
function renderActiveFilters(count) {
  const bar = $('active-filters');
  bar.replaceChildren();
  bar.hidden = filtersOpen || !hasFilters();
  if (bar.hidden) return;
  function chip(label, remove) {
    const b = action(tr('移除筛选条件') + ' · ' + label, () => {
      remove();
      render();
    }, 'filter-chip', 'close', label);
    bar.append(b);
  }
  const term = $('search').value.trim();
  if (term) chip(term, () => { $('search').value = ''; });
  if (decadeFilter !== 'all')
    chip($('year-filter').selectedOptions[0].text, () => { decadeFilter = 'all'; });
  if (count && bar.childElementCount > 1)
    bar.append(action(tr('清除筛选'), clearFilters, 'filter-clear', '', tr('清除筛选')));
}
function nav(id) {
  if (currentSet) {
    sortOrder = collectionReturn.sort;
    currentSet = collectionReturn = null;
  }
  active = id;
  featureId = '';
  filtersOpen = false;
  clearFilters();
  window.scrollTo(0, 0);
}
function loadToolbar() {
  bindContinueRail();
  const submit = action(
    tr('搜索'),
    () => {
      clearTimeout(searchTimer);
      render();
      $('search').focus();
    },
    'search-submit',
    'search',
  );
  $('search').parentNode.prepend(submit);
  $('search').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) submit.click();
  };
  $('identity').querySelector('.brand').onclick = () => nav('all');
  $('quick').append(
    action(
      tr('搜索片库'),
      () => {
        setTools(true, true);
        window.scrollTo(0, 0);
      },
      'glass round',
      'search',
    ),
    action(tr('媒体库设置'), openSettings, 'glass round', 'options'),
  );
  $('settings-close').append(icon('close'));
  $('settings-close').onclick = () => $('settings-window').close();
  $('settings-window').onclick = (e) => {
    if (e.target === $('settings-window')) {
      const r = e.target.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        e.target.close();
    }
  };
  $('use-frames').onchange = (e) => send('cinema-frames', { on: e.target.checked });
  const clearBtn = $('clear-frames');
  let clearTimer;
  function resetClear() {
    clearTimeout(clearTimer);
    clearBtn.textContent = tr('清除取帧缓存');
    clearTimer = null;
  }
  clearBtn.cancelConfirm = resetClear;
  clearBtn.onclick = () => {
    if (clearTimer) {
      resetClear();
      $('frame-note').textContent = tr('正在清除…');
      send('cinema-clear-frames');
      return;
    }
    clearBtn.textContent = tr('确认清除');
    $('frame-note').textContent = tr('仅清除本地缩略图，开启取帧时可重新生成。');
    clearTimer = setTimeout(() => {
      resetClear();
      $('frame-note').textContent = '';
    }, 6000);
  };
  $('settings-window').onclose = () => {
    resetClear();
    $('frame-note').textContent = '';
  };
  new ResizeObserver(fitTabs).observe($('toolbar'));
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || !$('overlay').hidden) return;
    if (e.metaKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setTools(true, true);
      window.scrollTo(0, 0);
    }
    if (e.key === 'Escape' && filtersOpen) {
      e.preventDefault();
      filtersOpen = false;
      clearFilters();
    }
  });
}
function fitTabs() {
  const tabs = $('tabs'), menu = tabs.querySelector('.category-menu');
  if (!menu) return;
  const toolbar = $('toolbar'),
    style = getComputedStyle(toolbar),
    width = toolbar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    side = getComputedStyle(tabs).position === 'absolute'
      ? 2 * Math.max($('identity').offsetWidth, $('quick').offsetWidth)
      : $('identity').offsetWidth + $('quick').offsetWidth;
  const room = Math.max(0, width - side - 16);
  tabs.style.maxWidth = room + 'px';
  tabs.classList.remove('folded');
  if (tabs.scrollWidth > tabs.clientWidth + 1) tabs.classList.add('folded');
}
function renderNav() {
  const tabs = $('tabs');
  tabs.replaceChildren();
  tabs.classList.remove('folded');
  tabs.style.maxWidth = '';
  const custom = categories.filter((c) => !['films', 'series'].includes(c.id));
  for (const [id, caption, glyph] of [
    ['all', tr('首页'), 'home'],
    ['series', tr('剧集'), 'tv'],
    ['films', tr('电影'), 'movie'],
  ]) {
    const c = categories.find((v) => v.id === id),
      txt = c ? categoryName(c) : caption;
    tabs.append(action(txt, () => nav(id), '', glyph, txt, active === id));
  }
  if (custom.length) {
    const selected = custom.find((c) => active === c.id);
    const menu = el('label', 'category-menu' + (selected ? ' selected' : ''));
    const select = el('select');
    select.setAttribute('aria-label', tr('自定分类'));
    const prompt = new Option(tr('分类'), '');
    prompt.disabled = true;
    select.append(prompt);
    for (const { name, id } of custom) {
      tabs.append(action(name, () => nav(id), 'category-tab', '', name, active === id));
      select.append(new Option(name, id));
    }
    select.value = selected?.id || '';
    select.onchange = () => nav(select.value);
    menu.append(el('span', '', selected?.name || tr('分类')), icon('next'), select);
    tabs.append(menu);
  }
  tabs.append(action(tr('收藏'), () => nav('saved'), '', 'heart', tr('收藏'), active === 'saved'));
  fitTabs();
  $('filter-action').replaceChildren(
    action(
      filtersOpen ? tr('收起筛选') : tr('搜索与排序'),
      () => setTools(!filtersOpen),
      'filter-btn',
      'filter',
      filtersOpen ? tr('收起') : tr('筛选'),
      filtersOpen,
    ),
  );
  $('tools').hidden = !filtersOpen;
  $('section-name').textContent =
    active === 'saved'
      ? tr('我的收藏')
      : active === 'all'
        ? $('search').value.trim()
          ? tr('搜索结果')
          : tr('我的片库')
        : categoryName(categories.find((v) => v.id === active) || { name: tr('片库') });
}
function favorite(f) {
  const id = uid(f);
  const b = button('', () => send('cinema-like', { path: f.path, liked: !likes.has(id) }),
    'frost round like-btn');
  b._favorite = () => {
    const on = likes.has(id);
    b.title = on ? tr('取消收藏') : tr('加入收藏');
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', String(on));
    b.replaceChildren(icon('heart', on));
  };
  b._favorite();
  return b;
}
function cloudAction(f, style, caption = true) {
  const label = tr('在访达中显示');
  const hint = [label, watchTitle(f), tr('请先在访达中下载再播放')].join(' · ');
  return action(hint, (event) => {
    event.stopPropagation();
    send('reveal', { path: f.path });
  }, style, 'reveal', caption ? label : '');
}
function watching() {
  return [...collectionGroups()]
    .map((group) => viewingChoice(group))
    .filter((choice) => choice && !choice.hidden)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
function caption(f, w) {
  const { number } = episodeParts(f);
  const episode = isSeries(f) && number !== null && seasonOf(f) === 1 && episodeTally(groupFor(f)).seasons === 1
    ? episodeLabel(number) : seasonEpisodeLabel(f);
  return w ? resumeLabel(w, episode) : [tr('下一集'), episode].filter(Boolean).join(' · ');
}
function tvCount(f) {
  return seriesSummary(groupFor(f), true);
}
// A local file and a cloud copy can have different media keys even when
// matched to the same work. Keep these aliases scoped to the banner.
function bannerKeys(f) {
  const keys = [f.mediaKey || uid(f)];
  const m = effective(f);
  const type = m.type || (isSeries(f) ? 'tv' : 'movie');
  if (m.id) keys.push('match:' + type + ':' + m.id);
  const title = (m.title || (!f.unidentified && f.title) || '')
    .normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  if (title) keys.push('title:' + type + ':' + releaseYear(f) + ':' + title);
  return keys;
}
// Pick from visible titles, not the full index. A newer episode raises the
// show's rank without changing which episode will play.
function bannerPicks(cards, resume, now = Date.now()) {
  const day = 86400000;
  const candidates = [], completed = [], excluded = new Set(), seen = new Set();
  const matches = (set, keys) => keys.some(key => set.has(key));
  const remember = (set, keys) => keys.forEach(key => set.add(key));
  for (const f of resume) remember(excluded, bannerKeys(f));
  for (const f of cards) {
    if (f.movieSet || f.icloud || f.offline) continue;
    const keys = bannerKeys(f);
    if (matches(excluded, keys)) continue;
    const group = groupFor(f);
    // A second encode must not bring a dismissed or watched title back.
    if (group.some((x) => watch[x.path]?.dismissed || watch[x.path]?.completed || resumable(watch[x.path]))) {
      remember(excluded, keys);
      if (group.every((x) => watch[x.path]?.completed && !watch[x.path]?.dismissed)) completed.push(f);
      continue;
    }
    const latest = group.reduce((a, b) => !b.icloud && !b.offline && newestFirst(a, b) > 0 ? b : a, f);
    const m = meta[f.mediaKey];
    candidates.push({file: f, keys, latest, saved: likes.has(uid(f)), rating: ratingValue(f),
      artwork: !!(m?.backdropPath || m?.posterPath || m?.id)});
  }
  const available = candidates.filter(({keys}) => !matches(excluded, keys));
  if (!available.length) {
    const fallback = resume.length ? resume : completed;
    const slides = [];
    for (const file of fallback) {
      if (file.icloud || file.offline) continue;
      const keys = bannerKeys(file);
      if (matches(seen, keys)) continue;
      remember(seen, keys);
      slides.push({file});
      if (slides.length === 5) break;
    }
    return slides;
  }

  // Rotate ties once per day, never on each resize, progress tick or redraw.
  const start = Math.floor(now / day) % available.length;
  const pool = available.slice(start).concat(available.slice(0, start));
  const picks = [];
  const streams = [
    ['最近添加', (x) => x.latest.addedAt >= now - 30 * day && x.latest.addedAt <= now,
      (a, b) => newestFirst(a.latest, b.latest)],
    ['高分未看', (x) => x.rating >= 8, (a, b) => b.rating - a.rating],
    ['收藏未看', (x) => x.saved, () => 0],
  ];
  function pick(reason, eligible, compare) {
    let winner;
    for (const item of pool) {
      if (matches(seen, item.keys) || !eligible(item)) continue;
      if (!winner || (compare(item, winner) || winner.artwork - item.artwork) < 0) winner = item;
    }
    if (!winner) return false;
    remember(seen, winner.keys);
    picks.push({file: winner.file, reason});
    return true;
  }
  // Give each reason a turn before using another title of the same kind.
  while (picks.length < 5) {
    const count = picks.length;
    for (const stream of streams) {
      if (picks.length === 5) break;
      pick(...stream);
    }
    if (count === picks.length) break;
  }
  while (picks.length < 5) {
    if (!pick('', () => true, (a, b) => newestFirst(a.latest, b.latest))) break;
  }
  return picks;
}
function renderHero() {
  const slot = $('feature');
  if (!focusList.length) {
    slot.style.removeProperty('--hero-tint');
    return slot.replaceChildren();
  }
  const index = Math.max(
      0,
      focusList.findIndex((f) => uid(f) === featureId),
    ),
    f = focusList[index];
  const m = effective(f),
    choice = viewingChoice(groupFor(f)),
    target = choice?.target || firstPlayable(groupFor(f)),
    w = watchInfo(target.path),
    title = pretty(f),
    en = m.altTitle || m.originalTitle || f.title;
  const previous = slot.firstElementChild;
  const key = artKey(f, 'wide');
  const count = isSeries(f) ? tvCount(f) : '';
  const reason = focusReasons[index];
  const signature = JSON.stringify([key, uid(f), index, focusList.map(pretty), reason, title, en, releaseYear(f),
    m.genres, m.overview, m.fullBleed, m.rating, count, target.path, target.icloud, !!choice, !!w]);
  if (previous?._signature === signature) {
    const like = previous.querySelector('.like-btn');
    if (like.getAttribute('aria-pressed') !== String(likes.has(uid(f)))) like._favorite();
    return;
  }
  const hero = previous?._file.path === f.path ? previous : el('section', 'hero');
  hero._signature = signature;
  hero.classList.toggle('signal', !!m.fullBleed);
  if (hero === previous) {
    for (const node of [...hero.children]) if (node !== hero._img) node.remove();
    hero._file = f;
    if (hero._key !== key) requestArt(hero, 'wide');
  } else {
    artwork(hero, f, 'wide');
    hero._empty = () => {
      hero._tint = {};
      slot.style.removeProperty('--hero-tint');
    };
  }
  const story = el('div', 'story'),
    heading = el('div');
  const h = el('h1', title.length <= 3 ? 'short' : title.length > 10 ? 'long' : '', title);
  h.title = title;
  heading.append(h);
  if (en && en !== title && en.length <= 16 && /^[a-zA-Z][ a-zA-Z.'0-9,:-]+$/.test(en))
    heading.append(el('div', 'word', en.toUpperCase()));
  const line = el('div', 'line');
  function add(value, cls) {
    if (value) {
      if (line.childNodes.length) line.append(el('i'));
      line.append(el('span', cls, value));
    }
  }
  if (reason) add(tr(reason), 'pick-reason');
  if (ratingValue(f)) add('★ ' + m.rating.toFixed(1), 'star');
  add(releaseYear(f));
  if (m.genres?.length) add(m.genres.slice(0, 2).join(' · '));
  if (count) add(count);
  if (/(?:^|[^a-z0-9])(?:4k|2160p)(?![a-z0-9])/i.test(f.name)) line.append(el('span', 'quality', '4K'));
  story.append(heading);
  if (line.childNodes.length) story.append(line);
  if (m.overview) story.append(el('p', '', m.overview));
  const actions = el('div', 'actions'),
    primary = w ? tr('继续播放') : choice ? tr('播放下一集') : tr('播放'),
    secondary = isSeries(f) ? tr('选集') : tr('详情');
  actions.append(
    target.icloud ? cloudAction(target, 'light action') : action(
      w ? primary + ' · ' + watchTitle(target) : primary,
      () => send('play', { path: target.path }),
      'light action',
      'play',
      primary,
    ),
    action(secondary, (e) => openDetail(focusList[index], { locate: isSeries(f), trigger: e.currentTarget }),
      'action frost', 'list', secondary),
    favorite(f),
  );
  story.append(actions);
  hero.append(story);
  if (focusList.length > 1) {
    const go = (i) => {
      featureId = uid(focusList[(i + focusList.length) % focusList.length]);
      renderHero();
    };
    const ctrl = el('div', 'switches');
    focusList.forEach((x, i) => ctrl.append(action(pretty(x), () => go(i), 'dot', '', '', i === index)));
    const previous = action(tr('上一部'), () => go(index - 1), 'hero-arrow previous', 'prev');
    const next = action(tr('下一部'), () => go(index + 1), 'hero-arrow next', 'next');
    hero.append(previous, next, ctrl);
  }
  if (hero !== previous) slot.replaceChildren(hero);
}
function setTrackProgress(track, percent) {
  track.firstChild.style.width = percent + '%';
  track.setAttribute('aria-valuenow', Math.round(percent));
}
function progressTrack(percent) {
  const track = el('div', 'track');
  track.append(el('i'));
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-label', tr('播放进度'));
  setTrackProgress(track, percent);
  return track;
}
function posterIndicator(status) {
  if (status.kind === 'movie') return progressTrack(status.percent);
  const badge = el('span', 'poster-badge ' + status.kind);
  badge.setAttribute('aria-hidden', 'true');
  if (status.kind === 'watched') badge.append(icon('check'));
  else {
    badge.dataset.compact = status.compact;
    badge.append(el('span', '', status.label));
  }
  return badge;
}
const wallPosters = new Map();
function bindPosterWatch(f, card, art, play, initial) {
  const title = pretty(f);
  let indicator, lastLabel;
  const update = ({ target, action, status }) => {
    const hint = action + ' · ' + (target ? watchTitle(target) : title);
    if (!f.icloud && play.title !== hint) {
      play.title = hint;
      play.setAttribute('aria-label', hint);
    }
    const hasTrack = status?.kind === 'movie' && indicator?.classList.contains('track');
    if (hasTrack) setTrackProgress(indicator, status.percent);
    if (status?.label === lastLabel) return;
    lastLabel = status?.label;
    card._watchLabel = lastLabel;
    card._favorite();
    if (hasTrack) return;
    indicator?.remove();
    indicator = status && posterIndicator(status);
    if (indicator) art.append(indicator);
  };
  update(initial);
  card._watch = (previous) => {
    const group = groupFor(f);
    if (!previous || group.some(({ path }) => {
      const a = previous[path], b = watch[path];
      return a?.completed !== b?.completed || a?.position !== b?.position ||
        a?.duration !== b?.duration || a?.updatedAt !== b?.updatedAt;
    })) update(posterState(group));
  };
}
function tile(f, wide, choice, mode) {
  if (f.movieSet) return collectionTile(f);
  const state = wide ? null : posterState(groupFor(f));
  const w = choice && watchInfo(f.path);
  const card = el('article', 'tile'),
    art = posterElement(f, 'frame', true, mode),
    title = pretty(f);
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card._id = uid(f);
  card._favorite = () => {
    const saved = likes.has(card._id);
    const old = art.querySelector('.saved-heart');
    if (!saved) old?.remove();
    else if (!old) {
      const heart = icon('heart', true);
      heart.classList.add('saved-heart');
      art.append(heart);
    }
    card.setAttribute('aria-label', [tr('查看详情 · ') + title, saved && tr('已收藏'), card._watchLabel]
      .filter(Boolean).join(' · '));
  };
  card._favorite();
  card.onclick = () => openDetail(card._file, { trigger: card });
  card.onkeydown = (e) => {
    if (e.target === card && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      card.onclick();
    }
  };
  const txt = w ? tr('继续播放') : choice ? tr('播放下一集') : tr('播放');
  const play = f.icloud ? cloudAction(f, 'play-hot', false) : action(
    txt + ' · ' + title,
    (e) => {
      e.stopPropagation();
      const group = groupFor(f);
      const dest = choice ? f : viewingChoice(group)?.target || firstPlayable(group);
      send('play', { path: dest.path });
    },
    'play-hot',
    'play',
  );
  art.append(play);
  if (state) bindPosterWatch(f, card, art, play, state);
  if (w) art.append(progressTrack(w.percent));
  if (choice) {
    art.append(
      action(
        tr('从继续观看中移除'),
        (e) => {
          e.stopPropagation();
          send('watch-action', { path: choice.source.path, action: 'dismiss' });
        },
        'dismiss',
        'close',
      ),
    );
  }
  if (groupFor(f).some((x) => x.icloud)) art.append(el('span', 'cloud-mark', '☁'));
  const label = el('b', '', title);
  label.title = title;
  card.append(art, label);
  const sub = choice ? caption(f, w) : tagLine(f);
  if (sub || !wide) card.append(el('small', '', sub));
  return card;
}
// Compare the requested artwork separately from _key, which can point to a
// fallback frame. Leave offscreen posters to the intersection observer.
function syncTileArt(art) {
  const key = artKey(art._file, art.dataset.art);
  if (art._key && key !== art._stamp) requestArt(art, art.dataset.art);
  art._stamp = key;
}
function updateResume(card) {
  const f = card._file, w = watchInfo(f.path);
  if (!w) return;
  const track = card.querySelector('.track');
  if (card._percent !== w.percent) setTrackProgress(track, w.percent);
  card._percent = w.percent;
  const sub = card.querySelector('small'), text = caption(f, w);
  if (sub.textContent !== text) sub.textContent = text;
  syncTileArt(card.firstElementChild);
}
function syncTiles(parent, files, wide = false) {
  const previous = new Map([...parent.children].map((card) => [card._id, card]));
  const next = files.map((f) => {
    const id = uid(f), choice = wide ? railChoices.get(id) : null;
    const mode = choice ? (watchInfo(f.path) ? 'still' : 'episode') : wide ? 'wide' : 'cover';
    const signature = JSON.stringify([uiLocale, f.path, f.mediaKey, f.icloud, mode, choice?.source.path,
      pretty(f), !choice && tagLine(f), groupFor(f).some((x) => x.icloud), f.movieSet?.paths]);
    let card = previous.get(id);
    if (card?._signature !== signature) {
      card = tile(f, wide, choice, mode);
      card._signature = signature;
    } else {
      previous.delete(id);
      card._favorite();
      card._watch?.();
    }
    card._file = f;
    const art = card.firstElementChild;
    art._file = f.movieSet ? filesByPath.get(f.path) : f;
    if (mode === 'still') updateResume(card);
    else syncTileArt(art);
    if (!wide) wallPosters.set(id, card._watch);
    return card;
  });
  for (const card of previous.values()) {
    if (activeTileMenu?.card === card) closeTileMenu();
    artObserver?.unobserve(card.firstElementChild);
    waitingArt.get(card.firstElementChild._key)?.nodes.delete(card.firstElementChild);
    card.remove();
  }
  let cursor = parent.firstElementChild;
  for (const card of next) {
    if (card === cursor) cursor = cursor.nextElementSibling;
    else parent.insertBefore(card, cursor);
  }
}
const railChoices = new Map();
let railColumns = 0;
function railPicks(featured, count, columns) {
  if (!count || count >= columns) return [];
  const slots = columns - count, shows = [], movies = [];
  for (const f of featured) {
    if (f.icloud || groupFor(f).some((episode) => watch[episode.path]?.dismissed)) continue;
    if (isSeries(f)) shows.push(f);
    else if (movies.length < slots) movies.push(f);
    if (shows.length === slots) break;
  }
  return shows.concat(movies).slice(0, slots);
}
function bindContinueRail() {
  const rail = $('continue-list'), controls = $('rail-controls');
  const columns = () => Number(getComputedStyle($('continue-section')).getPropertyValue('--columns'));
  railColumns = columns();
  function page(direction) {
    if (rail.childElementCount < 2) return;
    const step = rail.children[1].offsetLeft - rail.firstChild.offsetLeft;
    rail.scrollBy({
      left: direction * railColumns * step,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }
  const [back, forward] = controls.children;
  back.append(icon('prev'));
  forward.append(icon('next'));
  back.onclick = () => page(-1);
  forward.onclick = () => page(1);
  function edges() {
    const end = rail.scrollWidth - rail.clientWidth;
    controls.hidden = end <= 1;
    back.disabled = rail.scrollLeft <= 1;
    forward.disabled = rail.scrollLeft >= end - 1;
  }
  rail.addEventListener('scroll', edges, { passive: true });
  new ResizeObserver(() => {
    const next = columns();
    if (railColumns !== next) {
      railColumns = next;
      renderContinue();
    }
    edges();
  }).observe(rail);
  rail.onkeydown = (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const card = event.target.closest('.tile');
    if (!card) return;
    event.preventDefault();
    (event.key === 'ArrowRight' ? card.nextElementSibling : card.previousElementSibling)?.focus();
  };
  rail.updateEdges = edges;
}
function updateContinue(changes, previous) {
  if (active !== 'all' || currentSet || filtersOpen || hasFilters()) return;
  const paths = Object.keys(changes), path = paths[0];
  const first = $('continue-list').firstElementChild;
  const choice = first && railChoices.get(first._id);
  const before = previous[path], after = watch[path];
  // The leading title stays in place while the same file keeps playing.
  if (paths.length === 1 && choice?.source.path === path && choice.target.path === path &&
      resumable(before) && resumable(after) && !after.dismissed && after.updatedAt >= before.updatedAt) {
    choice.updatedAt = after.updatedAt;
    updateResume(first);
    return;
  }
  renderContinue(false, wall.cards);
}
function renderContinue(force = false, cards = null) {
  const show = active === 'all' && !currentSet && !filtersOpen && !hasFilters();
  railChoices.clear();
  if (show) for (const entry of watching()) railChoices.set(uid(entry.target), entry);
  const list = [...railChoices.values()].map((entry) => entry.target);
  const featured = [], local = [];
  const visible = show ? cards ?? visibleCards() : [];
  for (const f of visible) {
    if (f.movieSet) continue;
    if (railChoices.has(uid(f))) continue;
    if (effective(f).id) featured.push(f);
    else if (frames && !framesUnavailable) local.push(f);
  }
  const slides = bannerPicks(visible, list);
  focusList = slides.map((x) => x.file);
  focusReasons = slides.map((x) => x.reason);
  renderHero();
  const picks = railPicks(featured, list.length, railColumns);
  picks.push(...railPicks(local, list.length + picks.length, railColumns));
  const signature = JSON.stringify([
    list.map((f) => [
      f.path,
      railChoices.get(uid(f)).source.path,
      !!watchInfo(f.path),
    ]),
    picks.map(uid),
  ]);
  const section = $('continue-section'), rail = $('continue-list');
  if (!force && signature === railSignature) {
    for (const card of rail.children) if (card.firstElementChild.dataset.art === 'still') updateResume(card);
    return;
  }
  railSignature = signature;
  const offset = rail.scrollLeft;
  section.hidden = !list.length;
  $('rail-count').textContent = countLabel(list.length, 'title', ' 部');
  const head = $('rail-head'), heading = $('picks-heading');
  heading.hidden = !picks.length;
  if (picks.length) {
    head.style.setProperty('--split', list.length + 1);
    heading.textContent = tr(picks.every(isSeries) ? '剧集精选' : '片库精选');
  } else head.style.removeProperty('--split');
  syncTiles(rail, list.concat(picks), true);
  rail.scrollLeft = offset;
  rail.updateEdges();
}
