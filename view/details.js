function textButton(text, fn, style = 'secondary') {
  const node = el('button', style, text);
  node.type = 'button';
  node.onclick = fn;
  return node;
}
function watchedBadge() {
  return el('span', 'watched-badge', '✓ ' + tr('已看'));
}
function episodeMenu(menu, ep) {
  const command = (action) => () => send('watch-action', { path: ep.path, action });
  menu.replaceChildren(
    ...(ep.path.startsWith('quark://') ? [] :
      [textButton(tr('在访达中显示'), () => send('reveal', { path: ep.path }), 'sm')]),
    ...(ep.icloud ? [] : [textButton(tr('从头播放'), command('restart'), 'sm')]),
    watch[ep.path]?.completed
      ? textButton(tr('标记为未看'), command('unwatched'), 'sm')
      : textButton(tr('标记为已看'), command('watched'), 'sm'),
  );
  const previous = earlierUnwatched(groupFor(ep), ep, watch);
  const count = new Set(previous.map((file) => episodeParts(file).number)).size;
  if (!count) return;
  const { season, number } = episodeParts(ep);
  menu.append(textButton(tr('标记此前全部已看'), () => {
    const question = tr('将本季第 {number} 集之前尚未看完的 {count}标为已看？本集及后续进度保持不变。')
      .replace('{number}', number).replace('{count}', episodesLabel(count));
    if (!confirm(question)) return;
    menu.closest('.episode-row').focus({ preventScroll: true });
    send('watch-action', { path: ep.path, action: 'watched-before', season, number });
  }, 'sm'));
}
function episodeRow(entry, info, waiting, upcoming, choose) {
  const { file: ep, files, done } = entry;
  const w = watchInfo(ep.path),
    n = episodeParts(ep).number;
  const line = el('div', 'episode-row' + (w ? ' live' : watch[ep.path]?.completed ? ' watched' : ''));
  line.tabIndex = -1;
  const title = info?.name || (n === null ? ep.name : episodeLabel(n));
  const copy = el('div', 'episode-copy');
  const heading = el('div', 'episode-heading');
  heading.append(el('div', 'episode-title', title));
  if (done) heading.append(watchedBadge());
  else if (files.length === 1 || (upcoming && !w)) {
    const status = w ? resumeLabel(w) : upcoming ? tr('下一集') : tr('未看');
    heading.append(el('span', 'episode-state' + (upcoming && !w ? ' next' : ''), status));
  }
  copy.append(heading);
  const summary = ep.icloud ? tr('请先在访达中下载再播放') : info?.overview;
  if (summary) copy.append(el('div', 'episode-summary', summary));
  if (w) {
    const progress = el('div', 'episode-bar'),
      bar = el('i');
    bar.style.width = w.percent + '%';
    progress.append(bar);
    copy.append(progress);
  }
  const play = ep.icloud ? cloudAction(ep, 'ep-play sm') : textButton(
    w ? tr('▶ 继续播放') : tr('▶ 播放'),
    () => send('play', { path: ep.path }),
    'ep-play sm',
  );
  const more = el('div', 'episode-more'),
    menu = el('div', 'ep-menu'),
    toggle = textButton('⋯', null, 'secondary sm');
  toggle.setAttribute('aria-label', tr('文件选项'));
  menu.hidden = true;
  bindEpisodeMenu(toggle, menu, () => episodeMenu(menu, ep));
  more.append(toggle, menu);
  line.append(episodeThumbnail(ep, n, waiting), copy, play, more);
  if (files.length > 1) versionPicker(entry, line, copy, choose);
  return line;
}
function seasonActions(episodes, season) {
  const select = el('select', 'season-actions secondary sm');
  select.setAttribute('aria-label', tr('整季标记'));
  const label = new Option(tr('整季标记'), '');
  label.disabled = true;
  select.append(label, new Option(tr('标记为已看'), 'watched'), new Option(tr('标记为未看'), 'unwatched'));
  select.value = '';
  select.onchange = () => {
    const action = select.value;
    select.value = '';
    const question = action === 'watched'
      ? tr('将本季全部标为已看？')
      : tr('将本季全部标为未看并清除本季播放进度？');
    if (confirm(question)) send('watch-action', { path: episodes[0].path, season, action });
  };
  return select;
}
function locateEpisode(f, container) {
  const group = groupFor(f);
  const target = viewingChoice(group)?.target;
  if (target && selectedSeason !== seasonOf(target)) {
    selectedSeason = seasonOf(target);
    renderEpisodes(f, group, container);
    requestSeason(f, selectedSeason);
  }
  const row = container.querySelector('.episode-list > [aria-current="true"]');
  if (!row) {
    container.scrollIntoView({ block: 'start' });
    return;
  }
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: 'center' });
}
function restoreEpisodePosition(dialog, anchor, top, control = anchor) {
  control.focus({ preventScroll: true });
  dialog.scrollTop = Math.round(dialog.scrollTop + anchor.getBoundingClientRect().top - top);
}
function renderEpisodes(f, group, container) {
  endEpisodeView();
  container._stripResize?.disconnect();
  container.replaceChildren();
  const seasons = seasonKeys(group);
  if (!seasons.includes(selectedSeason)) selectedSeason = seasons[0];
  const choices = (container._versions ||= new Map());
  const entries = seasonEntries(group, selectedSeason, choices);
  const episodes = entries.map((entry) => entry.file);
  const m = meta[f.mediaKey],
    key = m?.id && selectedSeason !== 'unknown' ? m.id + ':' + selectedSeason : '';
  const details = seasonDetails[key],
    byNumber = new Map((details?.episodes || []).map((v) => [v.number, v]));
  const header = el('div', 'season-header'),
    tools = el('div', 'season-tools row'),
    tabs = el('div', 'season-tabs');
  let { target, currentId, upcoming } = detailDestination(f, group, choices);
  const rerender = () => renderEpisodes(f, group, container);
  header.append(el('h3', '', tr('选集')), el('span', 'small-note'));
  function updateLocator() {
    tools.querySelector('.episode-locate')?.remove();
    if (!currentId) return;
    const label = upcoming ? tr('定位下一集') : tr('定位当前集');
    tools.prepend(action(
      label + ' · ' + (seasonEpisodeLabel(target) || target.name),
      () => locateEpisode(f, container),
      'episode-locate secondary sm', 'locate', label,
    ));
  }
  updateLocator();
  tools.append(
    seasonActions(episodes, selectedSeason),
    textButton(
      compactEpisodes ? tr('分集详情') : tr('快速选集'),
      () => {
        compactEpisodes = !compactEpisodes;
        rerender();
        if (currentId && selectedSeason === seasonOf(target)) locateEpisode(f, container);
      },
      'episode-mode secondary sm',
    ),
  );
  header.append(tools);
  for (const season of seasons) {
    tabs.append(
      textButton(
        seasonLabel(season),
        () => {
          selectedSeason = season;
          rerender();
          requestSeason(f, season);
        },
        'season-pill' + (season === selectedSeason ? ' active' : ''),
      ),
    );
  }
  container.append(header, tabs);
  prepareSeason(container, episodes, byNumber, key, entries.filter((entry) => entry.done).length);
  requestDetailCast(
    f,
    container.closest('.modal'),
    Number.isInteger(selectedSeason) ? selectedSeason : null,
  );
  if (details?.error) container.append(el('p', 'small-note', details.error));
  const list = el('div', 'episode-list' + (compactEpisodes ? ' compact' : ''));
  let extras;
  function makeRow(entry) {
    const { file: ep, done, id } = entry;
    const n = episodeParts(ep).number;
    const current = currentId === id;
    let row;
    if (compactEpisodes) {
      row = textButton(
        (done ? '✓ ' : '') + (n ?? ep.name),
        () => send(ep.icloud ? 'reveal' : 'play', { path: ep.path }),
        current ? 'live' : done ? 'watched' : '',
      );
      row.title = (byNumber.get(n)?.name || ep.name) + ' · ' +
        (ep.icloud ? tr('在访达中显示') + ' · ' + tr('请先在访达中下载再播放')
          : done ? tr('已看') : watchInfo(ep.path) ? tr('继续播放') : tr('未看'));
      if (ep.icloud) {
        row.prepend('☁ ');
        row.setAttribute('aria-label', row.title);
      }
    } else row = episodeRow(entry, byNumber.get(n), container._season.waiting, current && upcoming, (selected) => {
      choices.set(id, selected.path);
      const dialog = container.closest('.modal');
      const top = row.getBoundingClientRect().top;
      rerender();
      detailPlayback(f, dialog);
      const next = [...container.querySelectorAll('.episode-row')].find((el) => el._file === selected);
      restoreEpisodePosition(dialog, next, top, next.querySelector('.version-toggle'));
    });
    row._file = ep;
    if (current) row.setAttribute('aria-current', 'true');
    return row;
  }
  const rows = new Map();
  for (const entry of entries) {
    const row = makeRow(entry);
    rows.set(entry.id, row);
    if (compactEpisodes && episodeParts(entry.file).number === null) {
      extras ??= el('div', 'episode-list compact episode-files');
      extras.append(row);
    } else list.append(row);
  }
  if (list.childElementCount) container.append(list);
  if (extras) container.append(extras);
  // A watch message cannot change the season artwork, tabs or file list.
  // Keep those controls mounted so a focused still stays in view.
  container._refreshProgress = (changed) => {
    const next = detailDestination(f, group, choices);
    if (next.target !== target || next.currentId !== currentId || next.upcoming !== upcoming) {
      changed.add(currentId);
      changed.add(next.currentId);
      ({ target, currentId, upcoming } = next);
      updateLocator();
    }
    const updated = seasonEntries(group, selectedSeason, choices);
    header.querySelector('.small-note').textContent = seasonSummary(episodes, updated.filter((e) => e.done).length);
    for (const entry of updated) {
      const row = rows.get(entry.id);
      if (!changed.has(entry.id) && row._file === entry.file) continue;
      if (activeEpisodeMenu && row.contains(activeEpisodeMenu.button)) closeEpisodeMenu();
      const thumbnail = row.querySelector('.episode-thumb');
      if (thumbnail) episodeObserver?.unobserve(thumbnail);
      const replacement = makeRow(entry);
      row.replaceWith(replacement);
      rows.set(entry.id, replacement);
    }
  };
}
function closeDetail() {
  guardEdits(dismissDetail);
}
let detailTrigger = null;
function dismissDetail(reopening = false) {
  editorSession = null;
  endEpisodeView();
  releaseCast();
  $('overlay').querySelector('.detail-lower')?._stripResize?.disconnect();
  $('overlay').replaceChildren();
  $('overlay').hidden = true;
  $('iina-cinema').inert = false;
  matching = null;
  openedPath = '';
  selectedSeason = null;
  currentSeasonRequest = '';
  if (!reopening) {
    detailTrigger?.focus({ preventScroll: true });
    detailTrigger = null;
  }
}
function detailPlayback(f, dialog) {
  const tv = isSeries(f),
    lower = dialog.querySelector('.detail-lower'),
    { target, currentId, upcoming } = detailDestination(f, groupFor(f), lower._versions),
    w = watchInfo(target.path),
    line = dialog.querySelector('.watch-line'),
    actions = dialog.querySelector('.detail-actions');
  let primary = tv ? tr('选集') : tr('播放电影');
  if (w) primary = tr('继续播放');
  else if (currentId) primary = upcoming ? tr('播放下一集') : tr('播放');
  const play = () => {
    if (tv && !currentId) lower.scrollIntoView({ block: 'start', behavior: 'smooth' });
    else send('play', { path: target.path });
  };
  actions.querySelector('.primary-play')?.remove();
  const playButton = target.icloud ? cloudAction(target, 'primary-play')
    : action(primary, play, 'primary-play', 'play', primary);
  actions.prepend(playButton);
  const reveal = dialog.querySelector('.detail-reveal');
  reveal.hidden = target.path.startsWith('quark://');
  reveal.onclick = () => send('reveal', { path: target.path });
  line.replaceChildren();
  if (target.icloud) {
    line.append(el('span', 'small-note', tr('请先在访达中下载再播放')));
    return;
  }
  if (tv && !w) {
    if (currentId) line.append(el('span', '', seasonEpisodeLabel(target)));
    return;
  }
  const controls = el('div', 'row watch-actions');
  const mark = (action) => () => send('watch-action', { path: target.path, action });
  if (w) {
    line.append(el('span', '', resumeLabel(w, seasonEpisodeLabel(target))));
    controls.append(textButton(tr('↺ 从头播放'), mark('restart'), 'secondary sm'));
  }
  if (watch[target.path]?.completed) {
    line.append(watchedBadge());
    controls.append(textButton(tr('标记为未看'), mark('unwatched'), 'secondary sm'));
  } else controls.append(textButton(tr('✓ 标记为已看'), mark('watched'), 'secondary sm'));
  line.append(controls);
}
function refreshDetailWatch(previous) {
  const dialog = $('overlay').querySelector('.modal');
  if (!dialog) return;
  const f = filesByPath.get(openedPath);
  if (!f) return;
  const group = groupFor(f);
  const state = (w) => [!!w?.completed, resumable(w) ? Math.ceil((w.duration - w.position) / 60) : 0].join('/');
  const changed = new Set(group.filter((ep) => state(previous[ep.path]) !== state(watch[ep.path])).map(episodeId));
  if (!changed.size && viewingChoice(group, previous)?.target === viewingChoice(group)?.target) return;
  refreshDetailContent(f, dialog, changed);
}
function refreshDetailContent(f, dialog, changed) {
  const scroll = dialog.scrollTop;
  const anchor = document.activeElement;
  const focused = dialog.contains(anchor) && anchor.closest('.episode-list > *');
  const focusId = focused && episodeId(focused._file);
  const versionControl = focused && anchor.matches('.version-option, .version-toggle');
  const top = focused && (versionControl ? anchor : focused).getBoundingClientRect().top;
  const expanded = new Set([...dialog.querySelectorAll('.version-panel:not([hidden])')]
    .map((panel) => episodeId(panel.closest('.episode-row')._file)));
  detailPlayback(f, dialog);
  if (isSeries(f)) {
    const lower = dialog.querySelector('.detail-lower');
    if (changed) lower._refreshProgress(changed);
    else renderEpisodes(f, groupFor(f), lower);
  }
  // Restore panel heights before scrolling. A new progress record can change
  // the default file for a row while the user is looking at another version.
  let row;
  if (expanded.size || focusId) {
    for (const item of dialog.querySelectorAll('.episode-list > *')) {
      const id = episodeId(item._file);
      if (expanded.has(id)) setVersionPanel(item, true);
      if (id === focusId) row = item;
    }
  }
  dialog.scrollTop = scroll;
  if (!row) return;
  if (anchor.isConnected) {
    restoreEpisodePosition(dialog, versionControl ? anchor : row, top, anchor);
    return;
  }
  let control;
  if (anchor.matches('.version-option')) {
    control = [...row.querySelectorAll('.version-option')]
      .find((option) => option._file.path === anchor._file.path);
  } else if (anchor.matches('.version-toggle')) control = row.querySelector('.version-toggle');
  restoreEpisodePosition(dialog, control || row, top);
}
function openDetail(f, { season = null, locate = false, trigger = null, edit = false } = {}) {
  if (!f) return;
  if (!openedPath || trigger) detailTrigger = trigger || document.activeElement;
  dismissDetail(true);
  openedPath = f.path;
  const tv = isSeries(f),
    group = groupFor(f),
    m = effective(f);
  const box = $('overlay'),
    dialog = el('section', 'modal'),
    head = el('div', 'modal-head'),
    copy = el('div', 'detail-copy');
  const tools = el('div', 'detail-tools');
  tools.append(
    button(tr('编辑资料'), () => showEditor(f, dialog), 'detail-edit', 'edit'),
    button(tr('在访达中显示'), null, 'detail-reveal', 'reveal'),
    button(tr('关闭详情'), closeDetail, 'detail-close', 'close'),
  );
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', pretty(f));
  const metaRow = el('div', 'detail-meta');
  if (f.path.startsWith('quark://')) metaRow.append(el('span', '', tr('夸克网盘')));
  if (m.code && m.code !== pretty(f)) metaRow.append(el('span', '', m.code));
  if (releaseYear(f)) metaRow.append(el('span', '', releaseYear(f)));
  if (ratingValue(f)) metaRow.append(el('span', 'rating', '★ ' + ratingValue(f).toFixed(1) + '/10'));
  if (tv) metaRow.append(el('span', '', seriesSummary(group)));
  if (m.genres?.length) metaRow.append(el('span', '', m.genres.join(' · ')));
  const cast = el('section', 'detail-cast'),
    actions = el('div', 'detail-actions'),
    lower = el('section', 'detail-lower');
  cast.hidden = true;
  actions.append(favorite(f));
  const desc = el(
    'p',
    'detail-description',
    m.overview || tr(f.sourceId ? '暂无简介。可在“编辑资料”中填写。' : '暂无简介。可以在“编辑资料”中匹配影片或手动填写。'),
  );
  desc.onclick = () => desc.classList.toggle('expanded');
  copy.append(
    el('div', 'eyebrow', tv ? tr('剧集') : tr('电影')),
    el('h2', '', pretty(f)),
    metaRow,
    desc,
    cast,
    actions,
    el('div', 'row watch-line'),
  );
  head.append(posterElement(f, 'detail-art'), copy);
  artwork(head, f, 'wide');
  const editor = el('div', 'edit-area');
  editor.id = 'detail-editor';
  editor.hidden = true;
  dialog.append(tools, head, editor, lower);
  detailPlayback(f, dialog);
  box.replaceChildren(dialog);
  box.hidden = false;
  $('iina-cinema').inert = true;
  if (tv) {
    selectedSeason = season ?? seasonOf(viewingChoice(group)?.target || f);
    renderEpisodes(f, group, lower);
    requestSeason(f, selectedSeason);
    if (locate) locateEpisode(f, lower);
  } else {
    const file = el('div', 'file-info');
    file.append(
      el('h3', '', tr('文件信息')),
      el('p', '', tr('文件名　') + f.name),
      el('p', '', tr('位置　') + mediaLocation(f.path)),
    );
    lower.append(file);
    requestDetailCast(f, dialog);
    requestMovieGallery(f);
  }
  if (edit) {
    showEditor(f, dialog);
    editor.querySelector('input')?.focus({ preventScroll: true });
  }
}
