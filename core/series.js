// Local parsing. Only confirmed sibling sequences may default to season one.
function cnOrdinal(n) {
  if (/^\d+$/.test(n)) return +n;
  const digit = '零一二三四五六七八九',
    p = n.split('十');
  if (p.length === 1) return digit.indexOf(n);
  return (p[0] ? digit.indexOf(p[0]) : 1) * 10 + (p[1] ? digit.indexOf(p[1]) : 0);
}
function cnParts(name) {
  return String(name)
    .normalize('NFKC')
    .replace(
      /第\s*(\d{1,3}|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])\s*([季集话話])/g,
      (_, n, t) => ' ' + (t === '季' ? 'S' : 'E') + String(cnOrdinal(n)).padStart(2, '0') + ' ',
    )
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function parseEpisodeTag(raw) {
  const a =
    raw.match(/\b(?:season|se|s)[ ._-]*(\d{1,2})[ ._-]*(?:episode|ep|e)[ ._-]*(\d{1,3})\b/i) ||
    raw.match(/\b(\d{1,2})x(\d{1,3})\b/i);
  if (a) return { season: +a[1], number: +a[2], index: a.index };
  const b = raw.match(/\b(?:episode|ep|e)[ ._-]*(\d{1,3})\b/i);
  if (b) return { season: null, number: +b[1], index: b.index };
  return null;
}
function guessCategory(path, root) {
  const file = cnParts(humanize(path.split('/').pop())),
    dirs = path.slice(root.length).split('/').slice(0, -1).reverse();
  if (parseEpisodeTag(file)) return 'series';
  for (const part of dirs) {
    const s = cnParts(part);
    if (/^(films?|movies?|cinema|电影|影片|电影区)$/i.test(s)) return 'films';
    if (
      /^(series?|tv shows?|television|tv|shows?|电视剧|剧集|美剧|英剧|日剧|韩剧|番剧|国产剧|港剧|台剧)$/i.test(
        s,
      ) ||
      /\b(?:season|saison|se|s)[ -]*\d{1,2}$/i.test(s)
    )
      return 'series';
  }
  return 'films';
}
function parseSeries(raw, path, root, parent) {
  const n = cnParts(raw),
    tag = parseEpisodeTag(n);
  const folders = path.slice(root.length).split('/').slice(0, -1).filter(Boolean);
  // When a single series folder is selected, the root itself supplies the title.
  if (!folders.length || folders.every((s) => /^(?:s|se|season|saison)[ -]*\d{1,2}$/i.test(cnParts(s))))
    folders.unshift(root.replace(/^quark:\/\/[^/]+/, '').replace(/\/$/, '').split('/').pop());
  let folder = '',
    folderSeason = null;
  for (const name of folders.reverse()) {
    const part = cnParts(name),
      m = part.match(/\b(?:s|se|season|saison)[ -]*(\d{1,2})$/i);
    if (m && folderSeason === null) folderSeason = +m[1];
    const test = (m ? part.slice(0, m.index) : part).replace(/[\s.\-_]+$/, '').trim();
    if (test && (!genericDirectory(test) || /^\d{4}$/.test(test)) && !suspicious(test)) {
      folder = test;
      break;
    }
  }
  const pre = tag
    ? n
        .slice(0, tag.index)
        .replace(/[\s.\-_]+$/, '')
        .trim()
    : '';
  const hasTitle =
    pre &&
    (!genericDirectory(pre) || /^\d{4}$/.test(pre)) &&
    !genericFilename(pre) &&
    !suspicious(pre) &&
    !/^\d{1,3}$/.test(pre);
  const titleSource = hasTitle ? pre : folder;
  const { year, alternate, title: fullTitle } = seriesIdentity(titleSource, folder);
  let title = fullTitle;
  if (suspicious(title) || (genericDirectory(title) && !/^\d{4}$/.test(title))) title = UNKNOWN_SHOW;
  const seasonNumber = tag && tag.season !== null ? tag.season : folderSeason;
  const episodeNumber = tag ? tag.number : /^\d{1,3}$/.test(n) ? +n : null;
  const episode =
    seasonNumber !== null && episodeNumber !== null
      ? 'S' + String(seasonNumber).padStart(2, '0') + 'E' + String(episodeNumber).padStart(2, '0')
      : '';
  return {
    title,
    year,
    alternate,
    unidentified: title === UNKNOWN_SHOW,
    episode,
    seasonNumber,
    episodeNumber,
    parentTitle: folder || parent,
    matchSource: hasTitle ? 'file' : 'folder',
    searchHints: title === UNKNOWN_SHOW ? [] : [title],
  };
}

// Infer a bare episode number only from a run of siblings, never an isolated sequel.
// Work on the scan's in-memory list. No additional directory traversals or requests.
function groupNumberedSeries(files, assignments = overrides) {
  const groups = new Map();
  for (const f of files) {
    if (f.sourceId || assignments[f.path] === 'films' || collectionFilms.has(f.path) ||
        manualMeta[f.mediaKey] || f.episodeNumber != null) continue;
    const dir = f.path.slice(0, f.path.lastIndexOf('/'));
    const parts = dir.replace(/^quark:\/\/[^/]+/, '').split('/').filter(Boolean);
    if (parts.some((x) => /^(?:电影|影片|电影区|电影合集|films?|movies?|cinema)$/i.test(x))) continue;
    const raw = cnParts(f.name)
      .replace(/\s*[- ]*\[?(?:2160p|1080p|720p|4k|8k|蓝光|高清|超清)\b.*$/i, '')
      .trim();
    if (parseEpisodeTag(raw)) continue;
    const numbered = raw.replace(/([一-鿿])(\d{1,3})$/, '$1 $2');
    const suffix = numbered.match(/^(?:(.+?)[\s\-–—]+)?[\[(【]?(\d{1,3})[\])】]?$/);
    if (!suffix || Number(suffix[2]) < 1) continue;
    const n = Number(suffix[2]);
    let prefix = (suffix[1] || '').trim(),
      folder = cnParts(parts[parts.length - 1] || '');
    const seasonEnd = /\b(?:s|se|season|saison)\s*(\d{1,2})$/i;
    const fs = folder.match(seasonEnd),
      ps = prefix.match(seasonEnd);
    if (fs && ps && +fs[1] !== +ps[1]) continue;
    if (fs) folder = folder.slice(0, fs.index).trim() || cnParts(parts[parts.length - 2] || '');
    if (ps) prefix = prefix.slice(0, ps.index).trim();
    const season = ps ? +ps[1] : fs ? +fs[1] : 1;
    // Prefer a repeated filename stem over a folder containing edition or release notes.
    const stem = prefix || folder,
      { title, year, alternate } = seriesIdentity(stem, folder);
    if (
      !title ||
      suspicious(title) ||
      genericDirectory(title) ||
      genericFilename(title) ||
      /^\d+$/.test(title) ||
      /(?:\b(?:part|disc|disk|cd|dvd|vol|track|cam|img|dsc|vid|clip|sample)|花絮|预告片?|片段|花絮集|合辑|合集|录屏|分段)$/i.test(
        title,
      )
    )
      continue;
    const groupKey = JSON.stringify([dir, comparable(title), year, season]);
    if (!groups.has(groupKey))
      groups.set(groupKey, {
        title,
        year,
        alternate,
        season,
        folder,
        files: [],
        nums: new Set(),
        tv: f.kind === 'series',
      });
    const g = groups.get(groupKey);
    g.files.push([f, n]);
    g.nums.add(n);
  }
  for (const g of groups.values()) {
    const seq = Array.from(g.nums).sort((a, b) => a - b);
    let longest = 0,
      run = 0,
      last = -1;
    for (const n of seq) {
      run = n === last + 1 ? run + 1 : 1;
      longest = Math.max(longest, run);
      last = n;
    }
    const sameFolder = comparable(g.folder).startsWith(comparable(g.title));
    const min = g.tv ? 3 : sameFolder ? 5 : 10;
    if (seq.length < min || longest < Math.min(6, min) || seq.length !== g.files.length) continue;
    for (const [f, n] of g.files) {
      // Leave isolated numbers (often years, disc numbers or an unrelated sequel) alone.
      if (!g.nums.has(n - 1) && !g.nums.has(n + 1)) continue;
      f.kind = 'series';
      if (!assignments[f.path]) f.category = 'series';
      f.title = g.title;
      f.year = g.year;
      f.alternate = g.alternate;
      f.seasonNumber = g.season;
      f.episodeNumber = n;
      f.episode = 'S' + String(g.season).padStart(2, '0') + 'E' + String(n).padStart(2, '0');
      f.unidentified = false;
      f.matchSource = 'sequence';
      f.searchHints = [g.title];
      f.mediaKey = mediaKey(f);
    }
  }
}
