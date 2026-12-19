// Only paths from a matched TMDB response can be used to construct URLs.
// The WebView asks for a mode and an indexed episode, never an image URL.
function imagePath(value) {
  return typeof value === 'string' && /^\/[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png)$/i.test(value) ? value : '';
}
function seasonImages(s) {
  return { posterPath: imagePath(s.poster_path), backdropPath: imagePath(s.backdrop_path) };
}
function seasonFile(path, kind) {
  return imagePath(path) ? '@data/cinema-' + kind + '-' + path.slice(1) : '';
}
function stillFile(ep) {
  return seasonFile(ep?.stillPath, 'still');
}
function cachedTMDBImage(path, kind, size, source) {
  const file = seasonFile(path, kind);
  if (!file) return null;
  return singleArt(file, async () => {
    const cached = jpgFrom(file, source);
    if (cached) return cached;
    try {
      if (iina.file.exists(file)) iina.file.delete(file);
      await iina.http.download('https://image.tmdb.org/t/p/' + size + path, file);
      const art = jpgFrom(file, source);
      if (!art && iina.file.exists(file)) iina.file.delete(file);
      return art;
    } catch (_) {
      return null;
    }
  });
}
function episodeSource(f, m) {
  if (!validRecord(m) || m.type !== 'tv') return {};
  const { season, number } = episodeParts(f);
  if (!Number.isInteger(season)) return {};
  const row = seasonMeta['tv:' + m.id + ':' + season];
  return { row, ep: row?.episodes?.find((x) => Number(x.number) === number) };
}
async function episodeArt(f, m) {
  const { ep } = episodeSource(f, m);
  return cachedTMDBImage(ep?.stillPath, 'still', 'w500', 'still');
}
async function detailImage(f, m, mode) {
  const epoch = languageEpoch,
    { row, ep } = episodeSource(f, m);
  if (mode === 'season-poster')
    return cachedTMDBImage(row?.posterPath, 'season-poster', 'w500', 'poster');
  if (mode === 'season-wide') return cachedTMDBImage(row?.backdropPath, 'season-wide', 'w1280', 'wide');
  // A real episode image, then a frame of this exact local file. Do not
  // substitute a series poster or a Continue Watching screenshot.
  let art = null;
  if (mode === 'episode-wide' && ep?.stillPath)
    art = await cachedTMDBImage(ep.stillPath, 'still-wide', 'original', 'wide');
  if (!art && epoch === languageEpoch && !skipPath(f.path)) art = await episodeArt(f, m);
  if (!art && epoch === languageEpoch && allowFrames && !skipPath(f.path)) art = await frameFor(f);
  return art;
}
function expireStills(season) {
  function remove(path) {
    try {
      if (path && iina.file.exists(path)) iina.file.delete(path);
    } catch (_) {}
  }
  for (const file of Array.isArray(season?.paths) ? season.paths : []) {
    remove(seasonFile(file, 'movie-still'));
    remove(seasonFile(file, 'movie-wide'));
  }
  remove(seasonFile(season?.posterPath, 'season-poster'));
  remove(seasonFile(season?.backdropPath, 'season-wide'));
  for (const ep of Array.isArray(season?.episodes) ? season.episodes : []) {
    remove(stillFile(ep));
    remove(seasonFile(ep?.stillPath, 'still-wide'));
  }
}
