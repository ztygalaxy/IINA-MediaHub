let activeEpisodeMenu = null;
function closeEpisodeMenu(restoreFocus = false) {
  if (!activeEpisodeMenu) return;
  const { button, menu } = activeEpisodeMenu;
  activeEpisodeMenu = null;
  menu.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  if (restoreFocus && button.isConnected) button.focus({ preventScroll: true });
}
function bindEpisodeMenu(button, menu, populate) {
  button.setAttribute('aria-expanded', 'false');
  menu.addEventListener('click', (e) => {
    if (e.target.closest('button')) closeEpisodeMenu();
  });
  button.onclick = () => {
    const toggle = activeEpisodeMenu?.button === button;
    closeEpisodeMenu();
    if (toggle) return;
    populate();
    activeEpisodeMenu = { button, menu };
    button.setAttribute('aria-expanded', 'true');
    menu.hidden = false;
    const anchor = button.getBoundingClientRect(),
      box = button.closest('.modal').getBoundingClientRect();
    const wrap = button.parentNode.getBoundingClientRect(),
      gap = 5;
    const below = box.bottom - anchor.bottom - gap - 10,
      above = anchor.top - box.top - gap - 10;
    const up = below < menu.scrollHeight + 2 && above > below;
    menu.style.maxHeight = Math.max(36, up ? above : below) + 'px';
    menu.style.right = wrap.right - anchor.right + 'px';
    menu.style.top =
      (up ? anchor.top - wrap.top - gap - menu.offsetHeight : anchor.bottom - wrap.top + gap) + 'px';
  };
}
function dismissOutsideEpisodeMenu(e) {
  if (activeEpisodeMenu && !activeEpisodeMenu.button.parentNode?.contains(e.target)) closeEpisodeMenu();
}
for (const event of ['pointerdown', 'click', 'focusin'])
  document.addEventListener(event, dismissOutsideEpisodeMenu, true);
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape' || !activeEpisodeMenu) return;
    e.preventDefault();
    e.stopPropagation();
    closeEpisodeMenu(true);
  },
  true,
);
document.addEventListener(
  'scroll',
  (e) => {
    if (activeEpisodeMenu && e.target === activeEpisodeMenu.button.closest('.modal')) closeEpisodeMenu();
  },
  true,
);
for (const event of ['resize', 'blur']) window.addEventListener(event, () => closeEpisodeMenu());
// Separate the detail view from the wall: refreshing favorites or the poster
// grid must not disconnect the observer for offscreen episodes.
let episodeObserver;
function endEpisodeView() {
  closeEpisodeMenu();
  episodeObserver?.disconnect();
  episodeObserver = null;
}
function watchEpisodeArt(node) {
  if (!episodeObserver)
    episodeObserver = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting || !e.target.isConnected) continue;
          episodeObserver?.unobserve(e.target);
          requestArt(e.target, e.target.dataset.art);
        }
      },
      { rootMargin: '100px 60px' },
    );
  episodeObserver.observe(node);
}
function episodeImageStamp(f, mode, m) {
  if (f.movieShot) return f.movieShot.file;
  if (!m?.id || !['episode', 'episode-wide', 'season-poster', 'season-wide'].includes(mode)) return '';
  const { season, number } = episodeParts(f),
    data = seasonDetails[m.id + ':' + season];
  if (mode === 'season-poster') return data?.posterPath;
  if (mode === 'season-wide') return data?.backdropPath;
  return data?.episodes.find((x) => x.number === number)?.stillPath || '';
}
function requestSeason(f, season) {
  if (season === 'unknown') return;
  const m = meta[f.mediaKey];
  if (!m?.id) return;
  const key = m.id + ':' + season;
  currentSeasonRequest = key;
  const known = seasonDetails[key];
  if (known && !known.error && known.posterPath !== undefined && known.size === groupFor(f).length)
    return;
  send('season', { path: f.path, season });
}
function seasonResponse(data, artOnly = false) {
  const f = items.find((x) => x.path === data?.path);
  if (!f || !isSeries(f) || (data.locale && data.locale !== uiLocale)) return;
  const m = meta[f.mediaKey];
  if (!m?.id || (data.seriesId && data.seriesId !== m.id)) return;
  const key = m.id + ':' + data.season,
    old = seasonDetails[key];
  if (artOnly && !old) return;
  const row = artOnly
    ? old
    : { episodes: data.episodes || [], error: data.error || '', size: groupFor(f).length };
  row.posterPath = data.posterPath;
  row.backdropPath = data.backdropPath;
  seasonDetails[key] = row;
  if (row.episodes?.length && !artOnly) {
    m.seasonEnds = { ...m.seasonEnds, [data.season]: seasonLimit(row) };
    renderContinue();
    wallPosters.get(uid(f))?.();
  }
  const activeFile = items.find((x) => x.path === openedPath),
    container = $('overlay').querySelector('.detail-lower');
  if (
    !container ||
    !activeFile ||
    f.mediaKey !== activeFile.mediaKey ||
    data.season !== selectedSeason ||
    key !== currentSeasonRequest
  )
    return;
  if (artOnly) updateSeasonHeader(container);
  else refreshDetailContent(activeFile, container.closest('.modal'));
}
function showSeason(data) {
  seasonResponse(data);
}
function seasonLayer(parent, cls, f, mode, stamp, thumb) {
  // Keep the visible layer until the next image has decoded. A second click
  // cancels only the pending layer, including when returning to the visible one.
  const current = parent.querySelector('.' + cls + '.loaded');
  const pending = parent.querySelector('.' + cls + ':not(.loaded)');
  const same = (n) => n && n._file.path === f?.path && n.dataset.art === mode && n._stamp === stamp;
  if (same(pending)) return;
  pending?.remove();
  if (!f) {
    current?.remove();
    return;
  }
  if (same(current)) return;
  const layer = el('div', cls);
  layer._stamp = stamp;
  layer.setAttribute('aria-hidden', 'true');
  const reveal = () => {
    if (layer.parentNode !== parent) return;
    layer.classList.add('loaded');
    for (const other of parent.querySelectorAll('.' + cls + '.loaded'))
      if (other !== layer) other.remove();
  };
  let preview;
  layer._ready = () => {
    preview?.remove();
    preview = null;
    reveal();
  };
  layer._empty = () => {
    if (!preview && !layer.classList.contains('loaded')) layer.remove();
  };
  parent.append(artwork(layer, f, mode));
  // Reuse exactly the clicked still for instant feedback during a cold fetch.
  if (thumb?.naturalWidth && !artCache.get(artKey(f, mode))?.src) {
    preview = thumb.cloneNode();
    layer.append(preview);
    preview.decode().then(
      () => {
        if (preview && layer.parentNode === parent) reveal();
      },
      () => {
        preview?.remove();
        preview = null;
      },
    );
  }
}
function updateSeasonHeader(container) {
  const state = container._season;
  const head = container.closest('.modal')?.querySelector('.modal-head');
  if (!head || !state) return;
  const { season, row, episodes, choice } = state;
  head.querySelector('.eyebrow').textContent =
    season === 'unknown' ? tr('剧集') : tr('剧集') + '  ·  ' + seasonLabel(season);
  const first = episodes[0];
  seasonLayer(
    head.querySelector('.detail-art'),
    'season-cover',
    row?.posterPath ? first : null,
    'season-poster',
    row?.posterPath,
  );
  // Opening a show uses its default artwork. Never infer a choice from list order.
  const backdrop = state.switched && row?.backdropPath;
  let thumb;
  for (const b of container.querySelectorAll('.scene-shot')) {
    const selected = b._file === choice;
    b.setAttribute('aria-pressed', String(selected));
    if (selected) thumb = b._img;
  }
  if (choice)
    seasonLayer(
      head,
      'season-background',
      choice,
      'episode-wide',
      episodeImageStamp(choice, 'episode-wide', meta[choice.mediaKey]),
      thumb,
    );
  else seasonLayer(head, 'season-background', backdrop ? first : null, 'season-wide', backdrop);
}
function selectScene(container, ep) {
  if (ep.movieShot) setMovieShot(container.closest('.detail-lower'), ep);
  else {
    container._season.choice = ep;
    updateSeasonHeader(container);
  }
  const dialog = container.closest('.modal');
  if (dialog.scrollTop > 65)
    dialog.scrollTo({
      top: 0,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
}
function stillStrip(container, scenes, movie = false) {
  const box = el('div', 'scene-strip'),
    track = el('div', 'scene-track');
  track.setAttribute('role', 'group');
  track.setAttribute('aria-label', movie ? tr('电影剧照') : tr('本季剧照'));
  const step = (sign) =>
    track.scrollBy({
      left: sign * Math.max(130, track.clientWidth * 0.8),
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  const left = action(tr('向左浏览剧照'), () => step(-1), 'scene-prev', 'prev');
  const right = action(tr('向右浏览剧照'), () => step(1), 'scene-next', 'next');
  function edges() {
    left.hidden = track.scrollLeft < 3;
    right.hidden = track.scrollLeft + track.clientWidth >= track.scrollWidth - 3;
  }
  for (const ep of scenes) {
    const label = movie
      ? tr('电影剧照') + ' ' + (ep.movieShot.index + 1)
      : episodeLabel(episodeParts(ep).number);
    const b = action(tr('用作背景') + ' · ' + label, () => selectScene(container, ep), 'scene-shot');
    artwork(b, ep, movie ? 'movie-still' : 'episode', true);
    b._empty = () => {
      b.hidden = true;
      if (!track.querySelector('.scene-shot:not([hidden])')) {
        box.hidden = true;
        if (movie) container.hidden = true;
      }
      container._missing?.();
      edges();
    };
    track.append(b);
  }
  track.addEventListener('scroll', edges, { passive: true });
  track.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const visible = [...track.querySelectorAll('.scene-shot:not([hidden])')];
    const index = visible.indexOf(e.target) + (e.key === 'ArrowRight' ? 1 : -1);
    e.preventDefault();
    visible[index]?.focus();
  });
  box.append(track, left, right);
  container.append(box);
  if (typeof ResizeObserver !== 'undefined') {
    container._stripResize = new ResizeObserver(edges);
    container._stripResize.observe(track);
  }
  requestAnimationFrame(edges);
}
function seasonSummary(episodes, done) {
  if (!done) return seriesSummary(episodes);
  const label = done + ' / ' + episodes.length + ' ' + tr('已看');
  return episodeTally(episodes).extras ? seriesSummary(episodes) + ' · ' + label : label;
}
function prepareSeason(container, episodes, byNumber, key, done) {
  const row = seasonDetails[key],
    waiting = !!key && !row && selectedSeason !== 'unknown';
  const seen = new Set(),
    scenes = [];
  for (const ep of episodes) {
    const path = byNumber.get(episodeParts(ep).number)?.stillPath;
    if (!path || seen.has(path)) continue;
    seen.add(path);
    scenes.push(ep);
  }
  const old = container._season;
  const choice =
    old?.season === selectedSeason ? scenes.find((ep) => ep.path === old.choice?.path) : null;
  const switched = !!old && (old.switched || old.season !== selectedSeason);
  container._season = { season: selectedSeason, row, waiting, episodes, scenes, choice, switched };
  const count = container.querySelector('.season-header .small-note');
  count.textContent = seasonSummary(episodes, done);
  if (scenes.length > 1) stillStrip(container, scenes);
  updateSeasonHeader(container);
}
function episodeThumbnail(ep, n, waiting) {
  const label = n === null ? '—' : String(n).padStart(2, '0');
  const tile = ep.icloud ? cloudAction(ep, 'episode-thumb', false) : action(
    tr('播放') + ' · ' + watchTitle(ep),
    () => send('play', { path: ep.path }),
    'episode-thumb',
  );
  if (!waiting) artwork(tile, ep, 'episode', true);
  tile.append(el('span', 'episode-num', label));
  if (!ep.icloud) tile.append(icon('play', true));
  return tile;
}
function requestMovieGallery(f) {
  if (isSeries(f)) return;
  const m = meta[f.mediaKey];
  if (m?.id && m.type === 'movie') send('movie-gallery', { id: m.id, path: f.path });
  else localMovieGallery(f);
}
function localMovieGallery(f) {
  const available = frames && !f.icloud && f.path.startsWith('/');
  const shots = available
    ? Array.from({ length: 6 }, (_, index) => ({
        ...f,
        movieShot: { index, local: true, file: 'local-' + index },
      }))
    : [];
  renderMovieGallery(f, shots, available);
}
function showMovieGallery(data) {
  if (!Array.isArray(data?.paths) || data.path !== openedPath || data.locale !== uiLocale) return;
  const f = items.find((x) => x.path === openedPath),
    m = f && meta[f.mediaKey];
  if (!f || isSeries(f) || m?.id !== data.id || m?.type !== 'movie') return;
  if (!data.paths.some((file) => file !== m.backdropPath)) return localMovieGallery(f);
  renderMovieGallery(
    f,
    data.paths.map((file, index) => ({ ...f, movieShot: { file, index, id: m.id } })),
    false,
  );
}
function renderMovieGallery(f, shots, local) {
  const container = $('overlay').querySelector('.detail-lower');
  if (!container || openedPath !== f.path || isSeries(f)) return;
  const main = meta[f.mediaKey]?.backdropPath;
  const selected = container._movieShot?.movieShot.file || main;
  const current = shots.find((s) => s.movieShot.file === selected);
  endEpisodeView();
  container._stripResize?.disconnect();
  container.querySelector('.movie-gallery')?.remove();
  if (shots.length) {
    const gallery = el('section', local ? 'movie-gallery local' : 'movie-gallery');
    gallery.append(el('h3', '', tr('电影剧照')));
    container.prepend(gallery);
    if (!local)
      gallery._missing = () => {
        if (!gallery.isConnected) return;
        const usable = [...gallery.querySelectorAll('.scene-shot:not([hidden])')];
        if (!usable.some((b) => b._file.movieShot.file !== main)) localMovieGallery(f);
      };
    stillStrip(gallery, shots, true);
    container._stripResize = gallery._stripResize;
  }
  setMovieShot(container, current);
}
function setMovieShot(container, shot) {
  const head = container.closest('.modal')?.querySelector('.modal-head');
  if (!head) return;
  container._movieShot = shot;
  const file = shot?.movieShot.file;
  const main = meta[shot?.mediaKey]?.backdropPath;
  let thumb;
  for (const b of container.querySelectorAll('.scene-shot')) {
    const selected = b._file.movieShot.file === file;
    b.setAttribute('aria-pressed', String(selected));
    if (selected) thumb = b._img;
  }
  const useDefault =
    !shot ||
    (file === main &&
      (head.classList.contains('loaded') || !head.querySelector('.season-background.loaded')));
  seasonLayer(head, 'season-background', useDefault ? null : shot, 'movie-wide', file, thumb);
}
