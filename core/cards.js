function pausePrefs(value) {
  const v = value || {};
  return {
    on: v.on !== false,
    external: v.external !== false,
    delay: [0, 0.5, 1, 2, 3, 5].includes(v.delay) ? v.delay : 1,
  };
}
let cardPrefs = pausePrefs(cinemaPrefs.pause);
const activeCards = new Map();
// Keep small, per-player snapshots in the plugin's private temp directory.
// No cross-VM callback during a native MPV event. No API key or media path.
const snapshotFile = (id) => '@tmp/cinema-card-' + id + '.json';
function forgetCard(id) {
  activeCards.delete(id);
  if (!/^[a-z0-9]{12,40}$/.test(id)) return;
  try {
    for (const path of [snapshotFile(id), snapshotFile(id) + '.cover'])
      if (iina.file.exists(path)) iina.file.delete(path);
  } catch (_) {}
}
function notifyPlayers(existingOnly = false) {
  for (const job of Array.from(activeCards.values())) startCard(job, existingOnly);
}
function startCard(data, existingOnly = false) {
  if (!data || !/^[a-z0-9]{12,40}$/.test(data.id) || typeof data.path !== 'string') return;
  const { id, path, duration } = data;
  const job = { id, path, duration };
  activeCards.set(id, job);
  const current = () => activeCards.get(id) === job;
  function reply(card, blocked = false) {
    if (!current()) return;
    // The player polls the JSON while paused. Keep large covers out of that loop.
    if (card?.poster) {
      const { poster, ...summary } = card;
      card = summary;
      try {
        iina.file.write(snapshotFile(id) + '.cover', poster);
        card.coverRevision = Date.now();
      } catch (_) {}
    }
    iina.file.write(snapshotFile(id), JSON.stringify({ prefs: cardPrefs, card: card || null, blocked }));
  }
  resolveCard(path, Number(duration) || 0, reply, current, existingOnly === true).catch(() => {
    if (current()) log(tr('暂停信息暂时不可用，保留已有的本地资料。'));
  });
}
function registerCards() {
  win.onMessage('detail-cast', detailCast);
  try {
    for (const v of iina.file.list('@tmp/', {}) || []) {
      if (!v.isDir && /^cinema-card-[a-z0-9]{12,40}\.json(?:\.cover)?$/.test(v.filename))
        iina.file.delete('@tmp/' + v.filename);
    }
  } catch (_) {}
  win.onMessage('pause-prefs', (d) => {
    cardPrefs = pausePrefs(d);
    saveCinema();
    notifyPlayers();
  });
  iina.global.onMessage('cinema-clear', (d) => {
    if (d?.id) forgetCard(d.id);
  });
  iina.global.onMessage('cinema-lookup', startCard);
}
async function resolveCard(path, duration, reply, current, existingOnly = false) {
  if (!cardPrefs.on || skipPath(path)) return reply(null, true);
  if (scanning) await scanning;
  if (!current()) return;
  if (skipPath(path)) return reply(null, true);
  const local = items.find((x) => x.path === path);
  if (!local && !cardPrefs.external) return reply(null, true);
  const f = local || outsideFile(path);
  if (!f || f.icloud) return reply(null, true);
  const k = f.mediaKey,
    custom = manualMeta[k] || {};
  let m = f.sourceId ? sourceRecord(f) : meta[k];
  if (m?.needsLocale && tmdbKey) {
    try {
      m = (await localizeRecord(k, m)) || m;
    } catch (_) {}
    if (!current()) return;
  }
  const tv = f.kind === 'series';
  const { season: s, number: e } = tv ? episodeParts(f) : { season: null, number: null };
  const card = {
    locale: uiLocale,
    title: custom.title || m?.title || (f.unidentified ? tr(f.title) : f.title),
    overview: custom.overview || m?.overview || '',
    year: custom.year || m?.year || f.year,
    rating: m?.rating,
    season: s,
    episode: e,
    episodeTitle: '',
    cast: [],
  };
  if (f.sourceId) {
    card.cast = m.cast.slice(0, 10);
    card.poster = sourceArtwork(f)?.src || '';
    reply(card);
    if (!card.poster && local && allowFrames && await frameFor(f) && current())
      reply({ ...card, posterFile: framePath(f) });
    return;
  }
  if (!m) {
    if (custom.title || !f.unidentified) reply(card);
    if (!existingOnly)
      try {
        m = await lookupCardTitle(f, duration, !!local);
      } catch (_) {}
    if (!current()) return;
  }
  if (!m || !validRecord(m)) {
    // Reuse existing local art. Never scan or add an outside directory for a pause card.
    if (local && allowFrames) {
      const still = await frameFor(f);
      if (still) {
        card.posterFile = framePath(f);
        reply(card);
      }
    }
    return;
  }
  card.title = custom.title || m.title;
  card.overview = custom.overview || m.overview || '';
  card.year = custom.year || m.year || f.year;
  card.rating = m.rating;
  const file = posterPathFor(m.type, m.id);
  card.posterFile = iina.file.exists(file) ? file : '';
  const key = 'tv:' + m.id + ':' + s;
  const episodeFor = () => seasonMeta[key]?.episodes?.find((x) => x.number === e);
  function applyEpisode(x) {
    if (!x) return;
    card.episodeTitle = localizedName(x.name) ? x.name : episodeLabel(e);
    card.overview = x.overview || card.overview;
    card.year = (x.airDate || '').slice(0, 4) || card.year;
    if (x.rating > 0) card.rating = x.rating;
  }
  if (tv && s != null && e != null) applyEpisode(episodeFor());
  reply(card);
  if (!card.posterFile) {
    tmdbArt(m, false)
      .then((art) => {
        if (art && current()) {
          card.posterFile = file;
          reply(card);
        } else if (!art && local && allowFrames && current())
          frameFor(f)
            ?.then((still) => {
              if (still) {
                card.posterFile = framePath(f);
                reply(card);
              }
            })
            .catch(() => {});
      })
      .catch(() => {});
  }
  if (tv && s != null && e != null && !episodeFor() && tmdbKey) {
    try {
      await sharedSeason(f, s, m);
    } catch (_) {}
    if (!current()) return;
    applyEpisode(episodeFor());
    reply(card);
  }
  const ep = tv ? episodeFor() : null,
    number = ep?.originalNumber ?? e;
  const credits = await castDetails(m, s, number);
  if (credits && current()) {
    card.cast = credits.cast.slice(0, 10);
    reply(card);
  }
}
