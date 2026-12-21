// Do not equate a number in the title with a release year. Preserve an alternate
// interpretation only when a separate final 4-digit token could be a release year.
function seriesIdentity(input, parent) {
  const raw = withoutNoise(cnParts(input));
  const bracket = raw.match(/[\[(【]\s*((?:18|19|20)\d{2})\s*[\])】]\s*$/);
  const stamp = bracket && bracket.index > 0 ? bracket[1] : '';
  let title = stamp ? raw.slice(0, bracket.index).replace(/[\s-]+$/, '') : raw;
  const suffix = !stamp && title.match(/^(.+?)[\s-]+((?:18|19|20)\d{2})$/);
  const parentStamp = cnParts(parent).match(/[\[(【]\s*((?:18|19|20)\d{2})\s*[\])】]$/);
  const year = stamp || parentStamp?.[1] || '';
  let alternate = null;
  if (suffix && !year) alternate = { title: suffix[1].trim(), year: suffix[2] };
  return { title, year, alternate };
}
function titleNorm(t) {
  return comparable(t)
    .replace(/([一-鿿ぁ-ヿ가-힣])\s+(?=\d)/g, '$1')
    .replace(/(\d)\s+(?=[一-鿿ぁ-ヿ가-힣])/g, '$1');
}
function exactNames(r) {
  return [r.name, r.original_name, r.title, r.original_title, ...(r.aliases || [])].filter(Boolean);
}
function sameTitle(r, query) {
  const q = titleNorm(query);
  return q && exactNames(r).some((x) => titleNorm(x) === q);
}
function canSearchTitle(q) {
  return (
    q &&
    !suspicious(q) &&
    !genericFilename(q) &&
    (!genericDirectory(q) || /^\d{4}$/.test(q)) &&
    q !== UNKNOWN_SHOW &&
    q !== UNKNOWN_FILM
  );
}
function planFor(f) {
  if (f.sourceId || folderSource(f.path)) return [];
  const out = [],
    tv = f.kind === 'series',
    add = (query, year, exactOnly = false) => {
      if (!canSearchTitle(query) || out.some((v) => v.query === query && v.year === year)) return;
      out.push({ query, year: year || '', exactOnly });
    };
  if (f.intactTitle) add(f.intactTitle, '', true);
  for (const q of searchVariations(f)) add(q, f.year, !!f.alternate || !!f.intactTitle);
  if (f.alternate) add(f.alternate.title, f.alternate.year, true);
  if (tv && f.parentTitle && f.matchSource === 'file') {
    const other = seriesIdentity(f.parentTitle, '');
    // A different directory name is only evidence when one is a translation
    // or when the file stem carries no usable title.
    if (
      (!canSearchTitle(f.title) || hasHan(other.title) !== hasHan(f.title)) &&
      !/^[a-z]+(?:\s+\d+)?$/i.test(other.title) &&
      !genericDirectory(other.title)
    )
      add(other.title, other.year, true);
  }
  return out;
}
async function nameCandidates(type, query, year) {
  const epoch = languageEpoch;
  const rows = await chineseSearch(type, query, year);
  assertLocale(epoch);
  // Never join search results by rank. Only a matching TMDB id can contribute an alias.
  if (english() && hasHan(query) && rows.length && !rows.some((r) => sameTitle(r, query))) {
    // The UI stays in English. Check translated aliases by ID, never by rank.
    for (const r of rows.slice(0, 4)) {
      try {
        assertLocale(epoch);
        const d = await byId(type, r.id, '/translations');
        const aliases = (d?.translations || [])
          .filter((t) => t.iso_639_1 === 'zh')
          .map((t) => t.data?.name || t.data?.title)
          .filter(Boolean);
        if (aliases.length) r.aliases = [...(r.aliases || []), ...aliases];
      } catch (_) {}
    }
  }
  if (
    !english() &&
    !hasHan(query) &&
    /[a-z]/i.test(query) &&
    rows.length &&
    !rows.some((r) => sameTitle(r, query))
  ) {
    try {
      const alt = await searchTMDB(type, query, year, 'en-US');
      const aliases = new Map(alt.map((v) => [v.id, v.name || v.title]));
      return rows.map((v) => (aliases.has(v.id) ? { ...v, aliases: [aliases.get(v.id)] } : v));
    } catch (_) {}
  }
  return rows;
}
function cachedAlias(f) {
  const type = f.kind === 'series' ? 'tv' : 'movie',
    q = titleNorm(f.title);
  const matches = Object.values(meta).filter(
    (m) =>
      m?.type === type &&
      (!f.year || m.year === f.year) &&
      [m.title, m.originalTitle, ...(m.aliases || [])].some((x) => x && titleNorm(x) === q),
  );
  return matches.length && new Set(matches.map((m) => m.id)).size === 1 ? matches[0] : null;
}
async function identifyTitle(f, duration = 0) {
  const epoch = languageEpoch;
  const type = f.kind === 'series' ? 'tv' : 'movie';
  const cached = cachedAlias(f);
  if (cached) return cached;
  for (const { query, year, exactOnly } of planFor(f)) {
    if (!safeLookupName(query)) continue;
    assertLocale(epoch);
    const rows = await nameCandidates(type, query, year);
    assertLocale(epoch);
    const exact = rows.filter((r) => sameTitle(r, query));
    // An edition can reuse the base title in original_name. Exact display names
    // take priority over those aliases when the requested edition is unqualified.
    const primary = exact.filter((r) => titleNorm(r.name || r.title) === titleNorm(query));
    const candidates = primary.length ? primary : exact.length || exactOnly ? exact : rows;
    const hint = { ...f, year, duration };
    const match =
      bestResult(candidates, query, year) ||
      (await (type === 'tv'
        ? resolveTVTie(candidates, query, hint)
        : resolveMovieTie(candidates, query, hint)));
    assertLocale(epoch);
    if (!match) {
      if (exact.length > 1) return null;
      continue;
    }
    if (
      exactOnly &&
      year &&
      String(match.first_air_date || match.release_date || '').slice(0, 4) !== year
    )
      continue;
    assertLocale(epoch);
    const rec = recordFromTMDB(type, await chineseRecord(type, match));
    rec.aliases = Array.from(new Set([...(match.aliases || []), query].filter(Boolean)));
    return rec;
  }
  return null;
}
