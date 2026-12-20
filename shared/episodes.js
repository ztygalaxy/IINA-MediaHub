function episodeParts(f) {
  const parsed = /^S(\d+)E(\d+)$/i.exec(f.episode || '');
  const number = f.episodeNumber ?? (parsed ? Number(parsed[2]) : null);
  return { number, season: f.seasonNumber ?? (parsed ? Number(parsed[1]) : number === null ? null : 1) };
}

function reachedCredits(position, duration) {
  return position >= 60 && position >= duration * 0.92 && duration - position <= 75;
}

function resumable(w) {
  return !!w && !w.completed && w.duration >= 90 && w.position >= 45 &&
    !reachedCredits(w.position, w.duration);
}

// A numbered episode has one place in a show. Its files keep independent history.
function episodeId(file) {
  const { season, number } = episodeParts(file);
  return number === null ? file.path : season + ':' + number;
}

function earlierUnwatched(files, current, history) {
  const { season, number } = episodeParts(current);
  if (!current.mediaKey || (current.kind || current.category) !== 'series' ||
      !Number.isSafeInteger(season) || season < 1 || !Number.isSafeInteger(number) || number <= 1)
    return [];
  const completed = new Set();
  const earlier = files.filter((file) => {
    if (file.mediaKey !== current.mediaKey || (file.kind || file.category) !== 'series') return false;
    const part = episodeParts(file);
    if (part.season === season && history[file.path]?.completed) completed.add(part.number);
    return part.season === season && Number.isSafeInteger(part.number) &&
      part.number > 0 && part.number < number;
  });
  return earlier.filter((file) => !completed.has(episodeParts(file).number));
}

function seasonLimit(row) {
  if (!Array.isArray(row?.episodes)) return 0;
  return row.episodes.reduce((n, ep) => Math.max(n, Number(ep?.number) || 0), 0);
}
// Only follow a continuous, numbered run. A missing episode, special, or
// cloud placeholder is a reason to stop and leave the choice to the viewer.
function nextEpisode(files, current, ends = {}, history = null) {
  let { season, number } = episodeParts(current);
  if (!Number.isSafeInteger(season) || !Number.isSafeInteger(number) || season < 1 || number < 1) return null;
  const available = new Map(), last = new Map(), completed = new Set();
  for (const f of files) {
    if (f.mediaKey !== current.mediaKey || (f.kind || f.category) !== 'series') continue;
    const part = episodeParts(f);
    if (part.season < season || !part.number) continue;
    last.set(part.season, Math.max(last.get(part.season) || 0, part.number));
    const key = part.season + ':' + part.number;
    const record = history?.[f.path];
    if (record?.completed) completed.add(key);
    if (f.icloud) continue;
    const prior = available.get(key);
    // The index and the poster wall can list multiple encodes in different orders.
    const previous = prior && history?.[prior.path];
    const recent = resumable(record) ? record.updatedAt ?? 0 : -1;
    const priorTime = resumable(previous) ? previous.updatedAt ?? 0 : -1;
    if (!prior || recent > priorTime ||
        (recent === priorTime && f.path.localeCompare(prior.path, uiLocale, { numeric: true }) < 0))
      available.set(key, f);
  }
  for (let step = 0; step < available.size; step++) {
    if (number >= Math.max(last.get(season) || 0, ends[season] || 0)) {
      season++;
      number = 0;
    }
    const key = season + ':' + ++number;
    if (!available.has(key)) return null;
    if (!completed.has(key)) return available.get(key);
  }
  return null;
}

function latestWatchedFile(group, history) {
  let source = null, last = null;
  for (const f of group) {
    const w = history[f.path];
    if (f.icloud || (!w?.completed && !resumable(w))) continue;
    if (last && last.updatedAt > w.updatedAt) continue;
    source = f;
    last = w;
  }
  return source;
}

// Select one destination per title. A proposed next episode has no synthetic
// watch record. Its position in the shelf comes from the episode just finished.
function continueChoice(group, history, ends) {
  const source = latestWatchedFile(group, history);
  if (!source) return null;
  const last = history[source.path];
  let target = source;
  if (last.completed) {
    if ((source.kind || source.category) !== 'series') return null;
    target = nextEpisode(group, source, ends, history);
    if (!target) return null;
  }
  return { source, target, updatedAt: last.updatedAt, hidden: !!last.dismissed };
}
