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
    textButton(tr('在访达中显示'), () => send('reveal', { path: ep.path }), 'sm'),
    textButton(tr('从头播放'), command('restart'), 'sm'),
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
  const summary = ep.icloud && files.length === 1 ? tr('已存储在 iCloud') : info?.overview;
  if (summary) copy.append(el('div', 'episode-summary', summary));
  if (w) {
    const progress = el('div', 'episode-bar'),
      bar = el('i');
    bar.style.width = w.percent + '%';
    progress.append(bar);
    copy.append(progress);
  }
  const play = textButton(
    w ? tr('▶ 继续播放') : tr('▶ 播放'),
    () => send('play', { path: ep.path }),
    'ep-play sm',
  );
  play.disabled = !!ep.icloud;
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
  const target = viewingChoice(group)?.target;
  const rerender = () => renderEpisodes(f, group, container);
  header.append(el('h3', '', tr('选集')), el('span', 'small-note'));
  if (target) {
    const label = watchInfo(target.path) ? tr('定位当前集') : tr('定位下一集');
    tools.append(action(
      label + ' · ' + (seasonEpisodeLabel(target) || target.name),
      () => locateEpisode(f, container),
      'episode-locate secondary sm', 'locate', label,
    ));
  }
  tools.append(
    seasonActions(episodes, selectedSeason),
    textButton(
      compactEpisodes ? tr('分集详情') : tr('快速选集'),
      () => {
        compactEpisodes = !compactEpisodes;
        rerender();
        if (target && selectedSeason === seasonOf(target)) locateEpisode(f, container);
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
  for (const entry of entries) {
    const { file: ep, done, id } = entry;
    const n = episodeParts(ep).number;
    const current = target && episodeId(target) === id;
    let row;
    if (compactEpisodes) {
      row = textButton(
        (done ? '✓ ' : '') + (n ?? ep.name),
        () => send('play', { path: ep.path }),
        current ? 'live' : done ? 'watched' : '',
      );
      row.disabled = !!ep.icloud;
      row.title = (byNumber.get(n)?.name || ep.name) + ' · ' +
        (done ? tr('已看') : watchInfo(ep.path) ? tr('继续播放') : tr('未看'));
    } else row = episodeRow(entry, byNumber.get(n), container._season.waiting, current, (selected) => {
      choices.set(id, selected.path);
      const dialog = container.closest('.modal');
      const top = row.getBoundingClientRect().top;
      rerender();
      detailPlayback(f, dialog);
      const next = [...container.querySelectorAll('.episode-row')].find((el) => el._file === selected);
      dialog.scrollTop += next.getBoundingClientRect().top - top;
      next.querySelector('.version-toggle').focus({ preventScroll: true });
    });
    row._file = ep;
    if (current) row.setAttribute('aria-current', 'true');
    list.append(row);
  }
  container.append(list);
}
function closeDetail() {
  guardEdits(dismissDetail);
}
function dismissDetail() {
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
}
function detailPlayback(f, dialog) {
  const tv = isSeries(f),
    lower = dialog.querySelector('.detail-lower'),
    group = groupFor(f),
    choice = viewingChoice(group),
    selected = choice && lower._versions?.get(episodeId(choice.target)),
    target = (selected && group.find((ep) => ep.path === selected)) || choice?.target || f,
    w = watchInfo(target.path),
    line = dialog.querySelector('.watch-line'),
    actions = dialog.querySelector('.detail-actions');
  let primary = tv ? tr('选集') : tr('播放电影');
  if (w) primary = tr('继续播放');
  else if (choice) primary = watchInfo(choice.target.path) ? tr('播放') : tr('播放下一集');
  const play = () => {
    if (tv && !choice) lower.scrollIntoView({ block: 'start', behavior: 'smooth' });
    else send('play', { path: target.path });
  };
  actions.querySelector('.primary-play')?.remove();
  const playButton = action(primary, play, 'primary-play', 'play', primary);
  playButton.disabled = !!target.icloud && (!tv || !!choice);
  actions.prepend(playButton);
  line.replaceChildren();
  if (tv && !w) {
    if (choice) line.append(el('span', '', seasonEpisodeLabel(target)));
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
  const f = items.find((x) => x.path === openedPath);
  if (!f) return;
  const group = groupFor(f);
  const state = (w) => [!!w?.completed, resumable(w) ? Math.ceil((w.duration - w.position) / 60) : 0].join('/');
  if (!group.some((ep) => state(previous[ep.path]) !== state(watch[ep.path])) &&
      viewingChoice(group, previous)?.target === viewingChoice(group)?.target) return;
  refreshDetailContent(f, dialog);
}
function refreshDetailContent(f, dialog) {
  const scroll = dialog.scrollTop;
  // Stills, descriptions and watched badges can change heights above the focused episode.
  const anchor = document.activeElement;
  const top = anchor?._file && dialog.contains(anchor) && anchor.matches('.episode-list > *')
    ? anchor.getBoundingClientRect().top : undefined;
  detailPlayback(f, dialog);
  if (isSeries(f)) renderEpisodes(f, groupFor(f), dialog.querySelector('.detail-lower'));
  dialog.scrollTop = scroll;
  if (top === undefined) return;
  const row = [...dialog.querySelectorAll('.episode-list > *')].find((el) => el._file.path === anchor._file.path);
  if (row) {
    row.focus({ preventScroll: true });
    dialog.scrollTop += row.getBoundingClientRect().top - top;
  }
}
function openDetail(f, { season = null, locate = false } = {}) {
  if (!f) return;
  dismissDetail();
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
    button(tr('在访达中显示'), () => send('reveal', { path: f.path }), 'detail-reveal', 'reveal'),
    button(tr('关闭详情'), closeDetail, 'detail-close', 'close'),
  );
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', pretty(f));
  const metaRow = el('div', 'detail-meta');
  if (releaseYear(f)) metaRow.append(el('span', '', releaseYear(f)));
  if (ratingValue(f)) metaRow.append(el('span', 'rating', '★ ' + ratingValue(f).toFixed(1) + '/10'));
  if (tv) metaRow.append(el('span', '', episodesLabel(episodeTally(group).total)));
  if (m.genres?.length) metaRow.append(el('span', '', m.genres.join(' · ')));
  const cast = el('section', 'detail-cast'),
    actions = el('div', 'detail-actions'),
    lower = el('section', 'detail-lower');
  cast.hidden = true;
  actions.append(favorite(f));
  const desc = el(
    'p',
    'detail-description',
    m.overview || tr('暂无简介。可以在“编辑资料”中匹配影片或手动填写。'),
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
      el('p', '', tr('位置　') + f.path),
    );
    lower.append(file);
    requestDetailCast(f, dialog);
    requestMovieGallery(f);
  }
}
