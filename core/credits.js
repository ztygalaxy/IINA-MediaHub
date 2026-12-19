async function castDetails(m, season, episode) {
  const epoch = languageEpoch;
  const tv = m.type === 'tv',
    seasonal = tv && Number.isInteger(season),
    single = seasonal && Number.isInteger(episode);
  const id =
    'cast:' + m.type + ':' + m.id + (seasonal ? ':' + season : '') + (single ? ':' + episode : '');
  const hit = seasonMeta[id];
  if (hit?.completeCast && Date.now() - hit.createdAt < 30 * 86400000) return hit;
  if (!tmdbKey) return hit;
  return singleLookup(id, async () => {
    const path = (seasonal ? '/season/' + season : '') + (single ? '/episode/' + episode : '');
    let details;
    try {
      details = await byId(m.type, m.id, path + (tv && !seasonal ? '/aggregate_credits' : '/credits'));
    } catch (error) {
      if (hit) return hit;
      throw error;
    }
    if (!Array.isArray(details?.cast)) return hit;
    const cast = [],
      seen = new Set();
    for (const x of [...details.cast, ...(details.guest_stars || [])]) {
      const name = String(x?.name || x?.original_name || '').trim();
      if (!name || seen.has(x.id || name)) continue;
      seen.add(x.id || name);
      const role = String(x.character || x.roles?.[0]?.character || '')
        .split(' / ')[0]
        .replace(/\s*\((?:voice|uncredited|archive footage)\)/gi, '')
        .trim();
      const photo = imagePath(x.profile_path) ? 'https://image.tmdb.org/t/p/w185' + x.profile_path : '';
      cast.push({ name, role, photo });
    }
    const entry = { createdAt: Date.now(), cast, completeCast: true };
    assertLocale(epoch);
    seasonMeta[id] = entry;
    saveSeasons();
    return entry;
  });
}
function portraitPath(person) {
  const prefix = 'https://image.tmdb.org/t/p/w185';
  return typeof person?.photo === 'string' && person.photo.startsWith(prefix)
    ? imagePath(person.photo.slice(prefix.length))
    : '';
}
// Only accept an indexed file. The web view cannot supply a remote URL or a TMDB ID.
async function detailCast(data) {
  const path = norm(data?.path),
    f = items.find((x) => x.path === path),
    m = f && meta[f.mediaKey];
  if (!f || skipPath(path) || !validRecord(m) || !Number.isSafeInteger(data?.request)) return;
  const epoch = languageEpoch,
    season = m.type === 'tv' ? data.season : null;
  if (
    season !== null &&
    (!Number.isInteger(season) ||
      season < 0 ||
      season > 99 ||
      !items.some((ep) => ep.mediaKey === f.mediaKey && episodeParts(ep).season === season))
  )
    return;
  const current = () =>
    epoch === languageEpoch &&
    !skipPath(path) &&
    items.some((x) => x.path === path && x.mediaKey === f.mediaKey) &&
    meta[f.mediaKey]?.id === m.id &&
    meta[f.mediaKey]?.type === m.type;
  const publish = (payload) => {
    if (current())
      post('detail-cast', {
        request: data.request,
        path,
        locale: uiLocale,
        season,
        id: m.id,
        ...payload,
      });
  };
  const read = async (s) => {
    const key = 'cast:' + m.type + ':' + m.id + (s === null ? '' : ':' + s);
    if (data.index != null) return seasonMeta[key]?.cast || [];
    try {
      return (await castDetails(m, s, null))?.cast || [];
    } catch (_) {
      return seasonMeta[key]?.cast || [];
    }
  };
  let cast = await read(season);
  if (!current()) return;
  if (!cast.length && season !== null) cast = await read(null);
  if (!current()) return;
  // Send the roster first. Fetch a portrait only when its tile comes into view.
  const index = data.index;
  if (index == null) {
    publish({ people: cast.map((p) => ({ name: p.name, role: p.role, portrait: !!portraitPath(p) })) });
    return;
  }
  if (!Number.isInteger(index) || index < 0 || index >= cast.length) return;
  const file = portraitPath(cast[index]);
  if (!file) return;
  try {
    const portrait = tmdbKey
      ? await cachedTMDBImage(file, 'portrait', 'w185', 'portrait')
      : jpgFrom(seasonFile(file, 'portrait'), 'portrait');
    if (portrait?.src) publish({ index, src: portrait.src });
  } catch (_) {
    /* Keep the name, role and initial offline. */
  }
}
