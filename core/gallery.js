// Only a matched movie can request online artwork. For local stills the
// WebView sends a slot number, never a filesystem destination or a seek time.
function galleryPath(f, index) {
  return framePath(f)
    .replace('cinema-frame-', 'cinema-frame-gallery-')
    .replace('.jpg', '-' + index + '.jpg');
}
const recentGalleries = new Map();
async function localMovieFrame(f, index) {
  if (!Number.isInteger(index) || index < 0 || index >= 6) return null;
  const generation = frameGeneration;
  const eligible = () =>
    allowFrames &&
    generation === frameGeneration &&
    !skipPath(f.path) &&
    f.path.startsWith('/') &&
    VIDEO.test(f.path) &&
    items.some(
      (x) =>
        x.path === f.path &&
        x.mediaKey === f.mediaKey &&
        (x.kind || x.category) === 'films' &&
        !x.icloud,
    );
  if (!eligible()) return null;
  const path = galleryPath(f, index),
    first = galleryPath(f, 0);
  const cached = jpgFrom(path, 'frame');
  if (cached) return cached;
  // A single process serves the entire strip, including lazy-loaded cards.
  // Do not retry a missing slot on every scroll through a short/static clip.
  const key = first + ':' + generation;
  if (Date.now() - (recentGalleries.get(key) || 0) < 60000) return null;
  await singleArt(key, () => {
    const task = frameQueue.then(async () => {
      if (!eligible()) return;
      const paths = Array.from({ length: 6 }, (_, i) => galleryPath(f, i));
      const absent = paths.filter((p) => !iina.file.exists(p));
      if (!absent.length) return;
      try {
        const helper = iina.utils.resolvePath(helperLocation);
        const dest = iina.utils.resolvePath(first);
        if (!dest || !helper || !iina.file.exists(helper)) return;
        await iina.utils.exec(helper, [f.path, dest, 'gallery']);
      } finally {
        if (!eligible()) {
          for (const p of absent) if (iina.file.exists(p)) iina.file.delete(p);
        } else {
          recentGalleries.set(key, Date.now());
          if (recentGalleries.size > 48) recentGalleries.delete(recentGalleries.keys().next().value);
        }
      }
    });
    frameQueue = task.catch(() => {});
    return frameQueue;
  });
  return eligible() ? jpgFrom(path, 'frame') : null;
}
function moviePaths(m, row) {
  const files = new Set();
  if (imagePath(m.backdropPath)) files.add(m.backdropPath);
  for (const path of row?.paths || []) if (imagePath(path)) files.add(path);
  return [...files];
}
async function movieGallery(data) {
  const path = norm(data?.path),
    f = items.find((x) => x.path === path);
  const m = f && meta[f.mediaKey],
    epoch = languageEpoch;
  if (!f || skipPath(path) || !validRecord(m) || m.type !== 'movie' || m.id !== data.id) return;
  const key = 'gallery:movie:' + m.id;
  let row = seasonMeta[key];
  const valid = () =>
    epoch === languageEpoch &&
    !skipPath(path) &&
    items.some((x) => x.path === path && x.mediaKey === f.mediaKey) &&
    meta[f.mediaKey]?.id === m.id;
  const publish = () =>
    post('movie-gallery', { id: m.id, path, locale: uiLocale, paths: moviePaths(m, row) });
  if (row) {
    publish();
    if (Date.now() - row.createdAt < 30 * 864e5) return;
  }
  if (!tmdbKey) {
    if (!row) publish();
    return;
  }
  try {
    const fresh = await singleLookup(key, async () => {
      const langs = english() ? 'en,null' : 'zh,null';
      const result = await byId('movie', m.id, '/images', { include_image_language: langs });
      if (Number(result.id) !== Number(m.id) || !Array.isArray(result.backdrops)) return null;
      const wide = result.backdrops.filter(
        (v) => v && imagePath(v.file_path) && Number(v.aspect_ratio || v.width / v.height) > 1.2,
      );
      // Prefer text-free landscape stills, then include localized artwork.
      const paths = [
        ...new Set(
          [...wide.filter((v) => !v.iso_639_1), ...wide.filter((v) => v.iso_639_1)].map(
            (v) => v.file_path,
          ),
        ),
      ];
      return { paths, language: uiLocale, createdAt: Date.now() };
    });
    if (!valid()) return;
    if (!fresh) {
      if (!row) publish();
      return;
    }
    const changed = !row || row.paths.join(',') !== fresh.paths.join(',');
    row = seasonMeta[key] = fresh;
    saveSeasons();
    if (changed) publish();
  } catch (_) {
    if (!row && valid()) publish();
  }
}
async function movieImage(f, m, data) {
  if (data.local === true) return localMovieFrame(f, data.shot);
  if (
    !validRecord(m) ||
    m.type !== 'movie' ||
    m.id !== data.movieId ||
    !Number.isSafeInteger(data.shot) ||
    data.shot < 0
  )
    return null;
  const row = seasonMeta['gallery:movie:' + m.id];
  const file = moviePaths(m, row)[data.shot];
  if (!file) return null;
  if (m.backdropPath === file) {
    const original = await tmdbArt(m, true);
    if (original) return original;
  }
  if (data.mode === 'movie-wide') {
    const full = await cachedTMDBImage(file, 'movie-wide', 'w1280', 'wide');
    if (full) return full;
  }
  return cachedTMDBImage(file, 'movie-still', 'w500', 'still');
}
