const pendingCinema = new Map();
function singleLookup(key, callback) {
  const epoch = languageEpoch;
  key = epoch + ':' + key;
  if (!pendingCinema.has(key)) {
    const task = Promise.resolve()
      .then(() => {
        assertLocale(epoch);
        return callback();
      })
      .finally(() => pendingCinema.delete(key));
    pendingCinema.set(key, task);
  }
  return pendingCinema.get(key);
}
function tmdbURL(endpoint, params = {}) {
  const options = { api_key: tmdbKey, language: uiLocale, ...params };
  const query = Object.entries(options)
    .map(([k, v]) => k + '=' + encodeURIComponent(v))
    .join('&');
  return 'https://api.themoviedb.org/3/' + endpoint + '?' + query;
}
async function byId(type, id, suffix = '', options = {}) {
  if (!tmdbKey || !validRecord({ type, id })) return null;
  return tmdbJSON(tmdbURL(type + '/' + Number(id) + suffix, options));
}
async function tmdbJSON(url) {
  const epoch = languageEpoch;
  for (let attempt = 0; attempt < 2; attempt++) {
    assertLocale(epoch);
    let result;
    try {
      result = await iina.http.get(url, { headers: { Accept: 'application/json' } });
    } catch (e) {
      result = { statusCode: e?.statusCode };
    }
    assertLocale(epoch);
    const status = Number(result?.statusCode);
    if (status === 429 && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      continue;
    }
    if (status === 200) {
      try {
        const row = typeof result.data === 'string' ? JSON.parse(result.data) : result.data;
        if (isPlainObject(row)) return row;
      } catch (_) {}
    }
    const text =
      status === 401
        ? tr('TMDB 密钥无效（401），请在媒体库设置中检查。')
        : status === 429
          ? tr('TMDB 请求过于频繁（429），请稍后重试。')
          : tr('TMDB 请求失败') + (status ? ' (' + status + ')' : '');
    throw Object.assign(new Error(text), { status });
  }
}
async function searchTMDB(type, query, year, language) {
  const params = { language, include_adult: false, query };
  if (type === 'movie' && year) params.year = year;
  const data = await tmdbJSON(tmdbURL('search/' + type, params));
  if (!Array.isArray(data.results)) throw Error(tr('TMDB 请求失败'));
  return data.results.filter((r) => Number.isSafeInteger(r?.id) && r.id > 0);
}
function uniqueResults(groups) {
  const unique = new Map();
  for (const row of groups.flat()) if (!unique.has(row.id)) unique.set(row.id, row);
  return [...unique.values()];
}
function searchVariations(f) {
  const hints = [f.title, ...(f.searchHints || [])];
  if (f.kind !== 'series' && / 1$/.test(f.title)) hints.push(f.title.slice(0, -2));
  return [...new Set(hints.filter(safeLookupName))];
}
function releaseOf(row) {
  return String(row.release_date || row.first_air_date || '').slice(0, 4);
}
function scoreCandidate(row, query, year) {
  const date = releaseOf(row);
  const delta = year && date ? Math.abs(Number(year) - Number(date)) : null;
  const points = delta === null ? 0 : delta === 0 ? 24 : delta === 1 ? -5 : -36;
  if (sameTitle(row, query)) return 120 + points;
  const title = titleNorm(query);
  return points + (title && exactNames(row).some((s) => titleNorm(s).includes(title)) ? 50 : 0);
}
function rankCandidates(rows, query, year) {
  return rows
    .map((r) => ({ r, score: scoreCandidate(r, query, year) }))
    .sort((a, b) => b.score - a.score);
}
function bestResult(rows, query, year) {
  const [first, next] = rankCandidates(rows, query, year);
  return first?.score >= 94 && first.score !== next?.score ? first.r : null;
}
function recordFromTMDB(type, row) {
  const originalTitle = row.original_title || row.original_name || '';
  return {
    type,
    id: Number(row.id),
    title: row.title || row.name || originalTitle,
    originalTitle,
    year: releaseOf(row),
    overview: row.overview || '',
    rating: Number(row.vote_average) || null,
    posterPath: imagePath(row.poster_path),
    backdropPath: imagePath(row.backdrop_path),
    genres: (row.genres || []).map((g) => g.name).filter(Boolean),
    cachedAt: Date.now(),
  };
}
function posterPathFor(type, id) {
  return '@data/cinema-poster-' + (english() ? 'en-' : '') + type + '-' + id + '.jpg';
}
function downloadPoster(m) {
  if (!validRecord(m) || !imagePath(m.posterPath)) return null;
  const dest = posterPathFor(m.type, m.id);
  return singleArt('download:' + dest, async () => {
    if (jpgFrom(dest, 'poster')) return true;
    if (iina.file.exists(dest)) iina.file.delete(dest);
    await iina.http.download('https://image.tmdb.org/t/p/w342' + m.posterPath, dest);
    return iina.file.exists(dest);
  });
}
