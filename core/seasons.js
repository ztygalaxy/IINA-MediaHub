function cachedSeasonLimits() {
  const limits = new Map();
  for (const [key, row] of Object.entries(seasonMeta)) {
    const match = /^tv:(\d+):(\d+)$/.exec(key);
    if (!match || !row?.episodes?.length) continue;
    if (!limits.has(match[1])) limits.set(match[1], {});
    limits.get(match[1])[match[2]] = seasonLimit(row);
  }
  return limits;
}

async function sharedSeason(f, season, m) {
  const epoch = languageEpoch;
  const localCount = localSeasonSize(f, season),
    cacheKey = 'tv:' + m.id + ':' + season;
  const cached = seasonMeta[cacheKey];
  if (
    cached &&
    ((cached.language === uiLocale &&
      (!cached.splitCount || !localCount || cached.splitCount === localCount)) ||
      !tmdbKey)
  )
    return cached;
  if (!tmdbKey) throw Error(tr('请先联网获取一次该季资料，之后可离线查看分集标题。'));
  return singleLookup('season:' + cacheKey + ':' + localCount, async () => {
    const load = (language) => byId('tv', m.id, '/season/' + season, { language });
    const primary = await load(uiLocale);
    assertLocale(epoch);
    let entries = Array.isArray(primary.episodes) ? primary.episodes : [];
    if (
      !english() &&
      (!entries.length || entries.some((ep) => !localizedName(ep.name) || !hasHan(ep.overview)))
    ) {
      try {
        const fallback = await load(ALTERNATE_ZH);
        const more = Array.isArray(fallback.episodes) ? fallback.episodes : [];
        const byNumber = new Map(more.map((ep) => [ep.episode_number, ep]));
        if (!entries.length) entries = more;
        else
          entries = entries.map((ep) => {
            const alt = byNumber.get(ep.episode_number);
            if (!alt) return ep;
            return {
              ...ep,
              name: preferChinese(ep.name, alt.name, localizedName),
              overview: preferChinese(ep.overview, alt.overview),
            };
          });
      } catch (e) {
        if (!entries.length) throw e;
        log(tr('暂无补充分集资料　') + season);
      }
    }
    const episodes = numberedBroadcasts(entries, localCount).map((ep) => ({
      number: Number(ep.episode_number),
      rating: Number(ep.vote_average) || 0,
      originalNumber: Number(ep.originalNumber || ep.episode_number),
      name: String(ep.name || ''),
      overview: String(ep.overview || ''),
      airDate: String(ep.air_date || ''),
      stillPath: String(ep.still_path || ''),
    }));

    assertLocale(epoch);
    seasonMeta[cacheKey] = {
      episodes,
      ...seasonImages(primary),
      splitCount: entries.length !== episodes.length ? localCount : 0,
      language: uiLocale,
      createdAt: Date.now(),
    };
    saveSeasons();
    return seasonMeta[cacheKey];
  });
}
async function getSeason({ path, season }) {
  const f = indexed(path);
  if (f?.kind !== 'series' || !Number.isInteger(season) || season < 0 || season > 99) return;
  const m = meta[f.mediaKey];
  if (!validRecord(m) || m.type !== 'tv') {
    post('season', { path, season, episodes: [], error: tr('请先匹配 TMDB 剧集，再获取分集标题。') });
    return;
  }
  const epoch = languageEpoch;
  const payload = { path, season, seriesId: m.id, locale: uiLocale, episodes: [] };
  try {
    const row = await sharedSeason(f, season, m);
    payload.episodes = row.episodes;
    payload.posterPath = row.posterPath;
    payload.backdropPath = row.backdropPath;
  } catch (e) {
    payload.error = redact(e.message || e);
  }
  if (epoch === languageEpoch && indexed(path)?.mediaKey === f.mediaKey && meta[f.mediaKey]?.id === m.id)
    post('season', payload);
}
