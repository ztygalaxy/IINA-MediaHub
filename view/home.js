const paths = {
  play: 'M6 4.6Q6 2.5 8 3.6L21 11Q22.6 12 21 13L8 20.4Q6 21.5 6 19.4Z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  heart:
    'M20.6 5.5a5.5 5.5 0 00-7.8 0l-.8.9-.8-.9a5.5 5.5 0 00-7.8 7.8L12 21l8.6-7.7a5.5 5.5 0 000-7.8z',
  list: 'M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13',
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
function brand() {
  const a = el('div', 'brand');
  const mark = icon('play');
  mark.style.color = '#60bfff';
  a.append(mark, el('span', '', 'IINA'));
  return a;
}
Object.assign(paths, {
  options:
    'M4 6h5m4 0h7M4 18h9m4 0h3M4 12h10m4 0h2M9 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  filter: 'M3 6h18M6 12h12m-9 6h6',
  close: 'm6 6 12 12M18 6 6 18',
  plus: 'M12 4v16M4 12h16',
  refresh: 'M4 10a8 8 0 1 1 2 8M4 4v6h6',
});
let featureId = '',
  focusList = [],
  filtersOpen = false,
  heroSignature = '',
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
  filtersOpen = show;
  render();
  if (focus) {
    $('search').focus();
    $('search').select();
  }
}
function nav(id) {
  active = id;
  featureId = '';
  filtersOpen = false;
  $('search').value = '';
  decadeFilter = 'all';
  $('year-filter').value = 'all';
  render();
  window.scrollTo(0, 0);
}
function loadToolbar() {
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
  const home = brand();
  home.onclick = () => nav('all');
  home.title = tr('首页');
  $('identity').append(home);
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
  $('custom-category').onchange = (e) => nav(e.target.value);
  document.addEventListener('keydown', (e) => {
    if ($('settings-window').open || !$('overlay').hidden) return;
    if (e.metaKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setTools(true, true);
      window.scrollTo(0, 0);
    }
    if (e.key === 'Escape' && filtersOpen) {
      $('search').value = '';
      decadeFilter = 'all';
      $('year-filter').value = 'all';
      setTools(false);
    }
  });
}
function renderNav() {
  $('tabs').replaceChildren();
  for (const [id, caption] of [
    ['all', tr('首页')],
    ['series', tr('剧集')],
    ['films', tr('电影')],
    ['saved', tr('收藏')],
  ]) {
    const c = categories.find((v) => v.id === id),
      txt = c ? categoryName(c) : caption;
    $('tabs').append(button(txt, () => nav(id), '', '', txt, active === id));
  }
  const custom = categories.filter((c) => c.id !== 'films' && c.id !== 'series'),
    sel = $('custom-category');
  sel.replaceChildren(new Option(tr('自定分类'), 'all'));
  for (const c of custom) sel.append(new Option(categoryName(c), c.id));
  sel.hidden = !custom.length;
  sel.value = custom.some((c) => active === c.id) ? active : 'all';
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
  const on = likes.has(uid(f)),
    label = on ? tr('取消收藏') : tr('加入收藏');
  return action(
    label,
    () => send('cinema-like', { path: f.path, liked: !on }),
    'frost round like-btn',
    'heart',
    '',
    on,
  );
}
function watching() {
  const list = items
    .filter((x) => watchInfo(x.path))
    .sort((a, b) => Number(watch[b.path].updatedAt || 0) - Number(watch[a.path].updatedAt || 0));
  const seen = new Set();
  return list
    .filter((f) => {
      if (seen.has(uid(f))) return false;
      seen.add(uid(f));
      return true;
    })
    .slice(0, 12);
}
function caption(f) {
  const group = groupFor(f),
    ep = episodeParts(f),
    w = watchInfo(f.path);
  if (w)
    return [
      isSeries(f) && ep.number !== null
        ? (ep.season !== null ? seasonLabel(ep.season) + ' · ' : '') + episodeLabel(ep.number)
        : '',
      remaining(w.duration - w.position),
    ]
      .filter(Boolean)
      .join(' · ');
  return tagLine(f, group);
}
function tvCount(f) {
  const group = groupFor(f),
    n = seasonKeys(group).length;
  return n > 1 ? n + tr(' 季 · ') + episodesLabel(group.length) : episodesLabel(group.length);
}
function renderHero() {
  const slot = $('feature');
  slot.replaceChildren();
  if (!focusList.length) return;
  const index = Math.max(
      0,
      focusList.findIndex((f) => uid(f) === featureId),
    ),
    f = focusList[index];
  const m = effective(f),
    w = watchInfo(f.path),
    title = pretty(f),
    en = m.altTitle || m.originalTitle || f.title;
  const hero = el('section', 'hero' + (m.fullBleed ? ' signal' : ''));
  artwork(hero, f, 'wide');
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
  if (ratingValue(f)) add('★ ' + m.rating.toFixed(1), 'star');
  add(releaseYear(f));
  if (m.genres?.length) add(m.genres.slice(0, 2).join(' · '));
  if (isSeries(f)) add(tvCount(f));
  if (/(?:^|[^a-z0-9])(?:4k|2160p)(?![a-z0-9])/i.test(f.name)) line.append(el('span', 'quality', '4K'));
  story.append(heading);
  if (line.childNodes.length) story.append(line);
  if (m.overview) story.append(el('p', '', m.overview));
  const actions = el('div', 'actions'),
    primary = w ? tr('继续播放') : tr('播放'),
    secondary = isSeries(f) ? tr('选集') : tr('详情'),
    target = w ? f : firstPlayable(groupFor(f));
  actions.append(
    action(
      w ? primary + ' · ' + watchTitle(f) : primary,
      () => send('play', { path: target.path }),
      'light action',
      'play',
      primary,
    ),
    action(secondary, () => openDetail(f), 'action frost', 'list', secondary),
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
  slot.append(hero);
}
function tile(f, wide = false, w = null) {
  const card = el('article', 'tile'),
    art = posterElement(f, 'frame', true, w ? 'still' : wide ? 'wide' : 'cover'),
    title = pretty(f);
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', tr('查看详情 · ') + title);
  card.onclick = () => openDetail(f);
  card.onkeydown = (e) => {
    if (e.target === card && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      openDetail(f);
    }
  };
  const dest = w ? f : firstPlayable(groupFor(f)),
    txt = w ? tr('继续播放') : isSeries(f) ? tr('从第一集开始播放') : tr('播放');
  const play = action(
    txt + ' · ' + title,
    (e) => {
      e.stopPropagation();
      send('play', { path: dest.path });
    },
    'play-hot',
    'play',
  );
  art.append(play);
  if (w) {
    const track = el('div', 'track'),
      bar = el('i');
    track.append(bar);
    bar.style.width = w.percent + '%';
    art.append(track);
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', tr('播放进度'));
    track.setAttribute('aria-valuenow', Math.round(w.percent));
    art.append(
      action(
        tr('从继续观看中移除'),
        (e) => {
          e.stopPropagation();
          send('watch-action', { path: f.path, action: 'watched' });
        },
        'dismiss',
        'close',
      ),
    );
  }
  if (groupFor(f).some((x) => x.icloud)) art.append(el('span', 'cloud-mark', '☁'));
  if (likes.has(uid(f))) art.append(icon('heart', true));
  const label = el('b', '', title);
  label.title = title;
  card.append(art, label);
  const sub = w ? caption(f) : tagLine(f, groupFor(f));
  if (sub) card.append(el('small', '', sub));
  return card;
}
function renderContinue(force = false, cards = null) {
  const show = active === 'all' && !filtersOpen && !$('search').value.trim() && decadeFilter === 'all';
  const list = show ? watching() : [],
    featured = show
      ? (cards ?? visibleCards()).filter((f) => effective(f).id && !list.some((x) => uid(x) === uid(f)))
      : [];
  focusList = [...list, ...featured].slice(0, 5);
  if (!focusList.length && show && items.length)
    focusList = (cards ?? visibleCards()).filter((f) => !f.icloud).slice(0, 5);
  const sig = JSON.stringify(focusList.map((f) => [f.path, !!watchInfo(f.path)]));
  if (force || heroSignature !== sig) {
    heroSignature = sig;
    renderHero();
  }
  const signature = JSON.stringify(
    list.map((f) => [
      f.path,
      Math.floor(watch[f.path].position / 15),
      frames ? watch[f.path].preview : 0,
    ]),
  );
  if (!force && signature === railSignature) return;
  railSignature = signature;
  const section = $('continue-section'),
    rail = $('continue-list'),
    hdr = $('rail-head');
  rail.replaceChildren();
  hdr.replaceChildren();
  section.hidden = !list.length;
  if (!list.length) return;
  const picks = featured.filter(isSeries).slice(0, Math.max(0, 4 - list.length));
  section.classList.toggle('solo', list.length === 1);
  const label = el('h2', 'sec', tr('继续观看'));
  label.style.gridColumn = 'span ' + Math.min(list.length, 4);
  hdr.append(label);
  if (picks.length) hdr.append(el('h2', 'sec', tr('剧集精选')));
  list.forEach((f) => rail.append(tile(f, true, watchInfo(f.path))));
  picks.forEach((f) => {
    const n = tile(f, true);
    n.classList.add('pick');
    rail.append(n);
  });
}
