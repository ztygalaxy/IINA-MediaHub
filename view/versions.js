function seasonEntries(group, season, choices) {
  const entries = new Map();
  for (const file of group) {
    if (seasonOf(file) !== season) continue;
    const id = episodeId(file);
    if (!entries.has(id)) entries.set(id, { id, files: [], done: false });
    const entry = entries.get(id);
    entry.files.push(file);
    if (watch[file.path]?.completed) entry.done = true;
  }
  for (const entry of entries.values()) {
    const { files, id } = entry;
    const selected = files.find((file) => file.path === choices.get(id));
    entry.file = selected || latestWatchedFile(files, watch) || firstPlayable(files);
  }
  return [...entries.values()];
}

// Changing encodes changes the file, never the episode that playback advances to.
function detailDestination(f, group, choices) {
  const choice = viewingChoice(group);
  const base = choice?.target || f;
  const id = episodeId(base);
  const selected = choices?.get(id);
  const target = (selected && group.find((file) => file.path === selected)) || base;
  return {
    target,
    currentId: choice ? id : null,
    upcoming: !!choice && episodeId(choice.source) !== id && !watchInfo(target.path),
  };
}

function versionInfo(file) {
  const name = file.path.split('/').pop().replace(/\.icloud$/i, '');
  const resolution = /(?:^|[^a-z0-9])(4k|2160p|1080p|720p|480p|8k|4320p)(?![a-z0-9])/i.exec(name)?.[1].toLowerCase();
  const quality = ['4k', '2160p'].includes(resolution) ? '4K'
    : ['8k', '4320p'].includes(resolution) ? '8K' : resolution;
  const codec = /(?:^|[^a-z0-9])(hevc|[hx][. ]?265|avc|[hx][. ]?264|av1|vp9)(?![a-z0-9])/i.exec(name)?.[1].toUpperCase();
  return { name, quality, codec: /265/.test(codec) ? 'HEVC' : /264|AVC/.test(codec) ? 'H.264' : codec };
}

function versionStatus(file, inline = false) {
  if (file.icloud) return tr('已存储在 iCloud');
  if (watch[file.path]?.completed) return inline ? tr('此版本已看完') : '✓ ' + tr('已看完');
  const progress = watchInfo(file.path);
  if (!progress) return inline ? tr('此版本未看') : tr('未看');
  const time = resumeLabel(progress);
  return inline ? (english() ? time + ' on this version' : '此版本' + time) : time;
}

function setVersionPanel(line, open) {
  line.querySelector('.version-panel').hidden = !open;
  line.querySelector('.version-toggle').setAttribute('aria-expanded', String(open));
}

function versionPicker(entry, line, copy, choose) {
  const { file, files } = entry;
  const summary = el('div', 'version-summary');
  const panel = el('div', 'version-panel');
  const count = countLabel(files.length, 'version', ' 个版本');
  const info = files.map(versionInfo);
  const index = files.indexOf(file);
  const caption = [info[index].quality || info[index].codec, count].filter(Boolean).join(' · ');
  function expand(show) {
    setVersionPanel(line, show);
    if (show) {
      panel.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'nearest' });
    } else toggle.focus({ preventScroll: true });
  }
  const toggle = button(tr('选择版本') + ' · ' + caption, () => expand(panel.hidden),
    'version-toggle secondary', 'next', caption);
  toggle.title = mediaLocation(file.path);
  summary.append(toggle, el('span', 'episode-state', versionStatus(file, true)));
  copy.querySelector('.episode-heading').after(summary);
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', tr('选择版本'));
  files.forEach((variant, i) => {
    const { quality, codec, name } = info[i];
    const option = button(mediaLocation(variant.path) + ' · ' + versionStatus(variant), () => {
      if (i === index) expand(false);
      else choose(variant);
    }, 'version-option', 'check', '', i === index);
    option.title = mediaLocation(variant.path);
    option._file = variant;
    const detail = el('span', 'version-info');
    if (quality) detail.append(el('b', '', quality === '4K' ? '4K UHD' : quality));
    if (codec) detail.append(el('span', '', codec));
    const duplicate = info.some((other, j) => i !== j && other.quality === quality && other.codec === codec);
    if (!quality || duplicate) {
      const sameName = info.some((other, j) => i !== j && other.name === name);
      detail.append(el('span', 'version-name', sameName ? mediaLocation(variant.path) : name));
    }
    option.append(detail, el('span', '', versionStatus(variant)));
    panel.append(option);
  });
  line.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.stopPropagation();
    event.preventDefault();
    expand(false);
  });
  line.append(panel);
  setVersionPanel(line, false);
}
