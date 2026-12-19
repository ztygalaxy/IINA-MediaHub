function textButton(text, fn, style = 'secondary') {
  const node = el('button', style, text);
  node.type = 'button';
  node.onclick = fn;
  return node;
}
function episodeRow(ep, info, waiting) {
  const w = watchInfo(ep.path),
    n = episodeParts(ep).number;
  const line = el('div', 'episode-row' + (w ? ' live' : ''));
  const title = info?.name || (n === null ? ep.name : episodeLabel(n));
  const copy = el('div', 'episode-copy');
  copy.append(el('div', 'episode-title', title));
  const summary = ep.icloud ? tr('已存储在 iCloud') : info?.overview;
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
  const command = (action) => () => send('watch-action', { path: ep.path, action });
  menu.append(
    textButton(tr('在访达中显示'), () => send('reveal', { path: ep.path }), 'sm'),
    textButton(tr('从头播放'), command('restart'), 'sm'),
    textButton(tr('标记为已看'), command('watched'), 'sm'),
  );
  bindEpisodeMenu(toggle, menu);
  more.append(toggle, menu);
  line.append(episodeThumbnail(ep, n, waiting), copy, play, more);
  return line;
}
function renderEpisodes(f, group, container) {
  endEpisodeView();
  container._stripResize?.disconnect();
  container.replaceChildren();
  const seasons = seasonKeys(group);
  if (!seasons.includes(selectedSeason)) selectedSeason = seasons[0];
  const episodes = group.filter((x) => seasonOf(x) === selectedSeason);
  const m = meta[f.mediaKey],
    key = m?.id && selectedSeason !== 'unknown' ? m.id + ':' + selectedSeason : '';
  const details = seasonDetails[key],
    byNumber = new Map((details?.episodes || []).map((v) => [v.number, v]));
  const header = el('div', 'season-header'),
    tabs = el('div', 'season-tabs');
  const rerender = () => renderEpisodes(f, group, container);
  header.append(
    el('h3', '', tr('选集')),
    el('span', 'small-note'),
    textButton(
      compactEpisodes ? tr('分集详情') : tr('快速选集'),
      () => {
        compactEpisodes = !compactEpisodes;
        rerender();
      },
      'secondary sm',
    ),
  );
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
  prepareSeason(container, episodes, byNumber, key);
  requestDetailCast(
    f,
    container.closest('.modal'),
    Number.isInteger(selectedSeason) ? selectedSeason : null,
  );
  if (details?.error) container.append(el('p', 'small-note', details.error));
  const list = el('div', 'episode-list' + (compactEpisodes ? ' compact' : ''));
  for (const ep of episodes) {
    const n = episodeParts(ep).number;
    if (compactEpisodes) {
      const b = textButton(
        n ?? ep.name,
        () => send('play', { path: ep.path }),
        watchInfo(ep.path) ? 'live' : '',
      );
      b.title = byNumber.get(n)?.name || ep.name;
      list.append(b);
    } else list.append(episodeRow(ep, byNumber.get(n), container._season.waiting));
  }
  container.append(list);
}
function closeDetail() {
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
function openDetail(f, season = null) {
  if (!f) return;
  closeDetail();
  openedPath = f.path;
  const tv = isSeries(f),
    group = groupFor(f),
    m = effective(f),
    w = watchInfo(f.path);
  const box = $('overlay'),
    dialog = el('section', 'modal'),
    head = el('div', 'modal-head'),
    copy = el('div', 'detail-copy');
  const close = textButton('×', closeDetail, 'detail-close');
  close.setAttribute('aria-label', tr('关闭详情'));
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', pretty(f));
  const metaRow = el('div', 'detail-meta');
  if (releaseYear(f)) metaRow.append(el('span', '', releaseYear(f)));
  if (ratingValue(f)) metaRow.append(el('span', 'rating', '★ ' + ratingValue(f).toFixed(1) + '/10'));
  if (tv) metaRow.append(el('span', '', episodesLabel(group.length)));
  if (m.genres?.length) metaRow.append(el('span', '', m.genres.join(' · ')));
  const cast = el('section', 'detail-cast'),
    actions = el('div', 'detail-actions'),
    lower = el('section', 'detail-lower');
  cast.hidden = true;
  const primary = w ? tr('继续播放') : tv ? tr('选集') : tr('播放电影');
  const play = () => {
    if (tv && !w) lower.scrollIntoView({ block: 'start', behavior: 'smooth' });
    else send('play', { path: f.path });
  };
  actions.append(
    action(primary, play, 'primary-play', 'play', primary),
    favorite(f),
    textButton(tr('✎ 编辑资料'), () => showEditor(f, dialog)),
    textButton(tr('↗ 在访达中显示'), () => send('reveal', { path: f.path })),
  );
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
  );
  if (w)
    copy.append(
      el('div', 'resume-line', remaining(w.duration - w.position)),
      textButton(
        tr('↺ 从头播放'),
        () => send('watch-action', { path: f.path, action: 'restart' }),
        'secondary sm',
      ),
      textButton(
        tr('✓ 标记为已看'),
        () => send('watch-action', { path: f.path, action: 'watched' }),
        'secondary sm',
      ),
    );
  head.append(posterElement(f, 'detail-art'), copy);
  artwork(head, f, 'wide');
  const editor = el('div', 'edit-area');
  editor.id = 'detail-editor';
  editor.hidden = true;
  dialog.append(close, head, editor, lower);
  box.replaceChildren(dialog);
  box.hidden = false;
  $('iina-cinema').inert = true;
  if (tv) {
    selectedSeason = season ?? seasonOf(f);
    renderEpisodes(f, group, lower);
    requestSeason(f, selectedSeason);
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
