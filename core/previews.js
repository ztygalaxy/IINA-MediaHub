function previewKey(f) {
  if (isQuark(f.path)) return 0;
  const w = watchState[f.path],
    t = Number(w?.preview ?? w?.position);
  if (
    !w ||
    w.completed ||
    w.dismissed ||
    t < 45 ||
    reachedCredits(t, w.duration) ||
    !Number.isFinite(t) ||
    t > 172800
  )
    return 0;
  if (
    (f.kind || f.category) === 'series' &&
    items.some((x) => {
      if (x.mediaKey !== f.mediaKey || x.path === f.path) return false;
      const other = watchState[x.path];
      return (
        other &&
        !other.completed &&
        !other.dismissed &&
        other.position >= 45 &&
        other.updatedAt > w.updatedAt
      );
    })
  )
    return 0;
  return Math.round(t * 1000);
}
function framePath(f, ms = 0) {
  const key = cacheTag(f.path);
  return '@data/cinema-frame-' + (ms ? 'watch-' + key + '-' + ms : key) + '.jpg';
}
function expireOtherPreviews(f, ms) {
  // Continue Watching groups all seasons of a show into one card. Preserve
  // previews for other movies even when their titles happen to match.
  const series = (f.kind || f.category) === 'series';
  const group = series
    ? items.filter((x) => x.mediaKey === f.mediaKey && (x.kind || x.category) === 'series')
    : [f];
  const keys = new Set(group.map((x) => cacheTag(x.path)));
  const keep = framePath(f, ms);
  try {
    for (const row of iina.file.list('@data/', {}) || []) {
      const n = row.filename,
        match = /^cinema-frame-watch-([a-z0-9]+-[a-z0-9]+)-\d+\.jpg$/.exec(n);
      if (!row.isDir && match && keys.has(match[1]) && '@data/' + n !== keep)
        iina.file.delete('@data/' + n);
    }
  } catch (_) {}
}
