// Artwork is resolved in the global plugin, never by passing an arbitrary path
// from the WebView to the extractor. Only files already in items are eligible.
// Optional display hints for locally curated hero artwork. No TMDB record is modified.
const cinemaVisuals = readJSON('@data/cinema-visuals.json', {}, isPlainObject);
function displayMeta() {
  const display = {};
  for (const key of Object.keys(meta)) {
    const v = meta[key],
      hint = cinemaVisuals[v.type + '-' + v.id];
    if (!hint || !iina.file.exists(wideFor(v))) display[key] = v;
    else
      display[key] = {
        ...v,
        altTitle: hint.altTitle,
        fullBleed: !!hint.fullBleed,
        genres: v.genres?.length ? v.genres : (hint.genres || []).map(tr),
      };
  }
  // Send just the episode bounds needed on the shelf, not the entire season cache.
  const limits = new Map();
  for (const [key, row] of Object.entries(seasonMeta)) {
    const match = /^tv:(\d+):(\d+)$/.exec(key);
    if (!match || !row?.episodes?.length) continue;
    if (!limits.has(match[1])) limits.set(match[1], {});
    limits.get(match[1])[match[2]] = seasonLimit(row);
  }
  for (const [key, value] of Object.entries(display)) {
    const seasonEnds = value.type === 'tv' && limits.get(String(value.id));
    if (seasonEnds) display[key] = { ...value, seasonEnds };
  }
  return display;
}
const cinemaStore = '@data/cinema-prefs.json';
const cinemaPrefs = readJSON(cinemaStore, {}, isPlainObject);
const cinemaLikes = new Set(Array.isArray(cinemaPrefs.favorites) ? cinemaPrefs.favorites : []);
let allowFrames = cinemaPrefs.frames !== false;
let autoNext = cinemaPrefs.autoNext !== false;
let frameBackend = null;
const artJobs = new Map();
let frameQueue = Promise.resolve(),
  frameGeneration = 0;
function cinemaState() {
  return {
    languageMode,
    locale: uiLocale,
    pause: cardPrefs,
    frames: allowFrames,
    framesUnavailable: allowFrames && frameBackend === false,
    autoNext,
    favorites: Array.from(cinemaLikes),
  };
}
function saveCinema() {
  const value = cinemaState();
  writeJSON(cinemaStore, { pause: value.pause, frames: value.frames, favorites: value.favorites, autoNext });
  post('cinema-prefs', value);
}
function wideFor(m) {
  return '@data/cinema-wide-' + (english() ? 'en-' : '') + m.type + '-' + m.id + '.jpg';
}
function validRecord(m) {
  return m && /^(tv|movie)$/.test(m.type) && /^[0-9]+$/.test(String(m.id));
}
function singleArt(id, job) {
  if (artJobs.has(id)) return artJobs.get(id);
  const p = Promise.resolve()
    .then(job)
    .finally(() => artJobs.delete(id));
  artJobs.set(id, p);
  return p;
}
function tmdbArt(m, wide) {
  const epoch = languageEpoch;
  if (!validRecord(m)) return null;
  const path = wide ? wideFor(m) : posterPathFor(m.type, m.id);
  return singleArt(path, async () => {
    assertLocale(epoch);
    const source = wide ? 'wide' : 'poster';
    const cached = jpgFrom(path, source);
    if (cached) return cached;
    if (m.needsLocale) {
      const other = path.replace(
        /(cinema-poster-|cinema-wide-)(?:en-)?/,
        (_, prefix) => prefix + (english() ? '' : 'en-'),
      );
      return jpgFrom(other, source);
    }
    const remote = wide ? m.backdropPath : m.posterPath;
    if (!/^\/[a-zA-Z0-9_-]+\.(jpg|jpeg|png)$/i.test(remote || '')) return null;
    try {
      if (wide) await iina.http.download('https://image.tmdb.org/t/p/w1280' + remote, path);
      else await downloadPoster(m);
      return jpgFrom(path, source);
    } catch (_) {
      return null;
    }
  });
}
// All requests share frameQueue. Verify the app once before using its
// libraries. A missing runtime must not cause a retry for every poster.
async function extractFrames(args, eligible) {
  if (frameBackend === false || !eligible()) return null;
  const generation = frameGeneration;
  const ruby = '/usr/bin/ruby';
  try {
    if (!frameBackend) {
      const script = iina.utils.resolvePath(frameScript);
      if (!script || !iina.file.exists(script) || !iina.file.exists(ruby)) throw Error();
      const check = await iina.utils.exec('/usr/bin/codesign', [
        '--verify', '--deep', '--strict',
        '-R=anchor apple generic and identifier "com.colliderli.iina"', '/Applications/IINA.app',
      ]);
      if (generation !== frameGeneration) return null;
      if (check?.status !== 0) throw Error();
      frameBackend = script;
    }
    if (!eligible()) return null;
    const result = await iina.utils.exec(ruby, ['--disable-gems', '--', frameBackend, ...args]);
    // 1 and 10 indicate a missing or incompatible runtime. A failed video
    // or a decode timeout must not disable subsequent requests.
    if (!Number.isInteger(result?.status) || result.status < 0 || [1, 10].includes(result.status))
      throw Error();
    return result;
  } catch (_) {
    if (generation === frameGeneration) {
      frameBackend = false;
      log(tr('本地取帧暂不可用。'));
      post('cinema-prefs', cinemaState());
    }
    return null;
  }
}
function frameFor(f, ms = 0) {
  if (skipPath(f.path) || !allowFrames || f.icloud || !f.path.startsWith('/') || !VIDEO.test(f.path))
    return null;
  const path = framePath(f, ms);
  const generation = frameGeneration;
  return singleArt(path + ':' + generation, async () => {
    const cached = jpgFrom(path, 'frame');
    if (cached) {
      if (ms && ms === previewKey(f)) expireOtherPreviews(f, ms);
      return cached;
    }
    const task = frameQueue.then(async () => {
      const eligible = () => allowFrames && (!ms || ms === previewKey(f)) &&
        generation === frameGeneration && !skipPath(f.path) && items.some((x) => x.path === f.path);
      if (!eligible()) return null;
      try {
        const dest = iina.utils.resolvePath(path);
        if (!dest) return null;
        const args = [f.path, dest];
        if (ms) args.push((ms / 1000).toFixed(3));
        const r = await extractFrames(args, eligible);
        if (!r) return null;
        if (!eligible()) {
          if (iina.file.exists(path)) iina.file.delete(path);
          return null;
        }
        const image = jpgFrom(path, 'frame');
        if (image && ms) expireOtherPreviews(f, ms);
        if (!image) log(tr('本地取帧未完成（') + String(r && r.status) + '）');
        return image;
      } catch (_) {
        log(tr('取帧失败，请检查本地文件权限及 IINA 安装位置。'));
        return null;
      }
    });
    frameQueue = task.catch(() => null);
    return task;
  });
}
async function cinemaArtwork(data) {
  const epoch = languageEpoch;
  if (!data || !Number.isSafeInteger(data.id)) return;
  const f = items.find((x) => x.path === data.path),
    wide = data.mode === 'wide' || data.mode === 'still';
  let art = null,
    retryPreview = false;
  try {
    if (f && !skipPath(f.path)) {
      const m = meta[f.mediaKey];
      if (data.mode === 'movie-still' || data.mode === 'movie-wide') {
        art = await movieImage(f, m, data);
      } else if (['episode', 'episode-wide', 'season-poster', 'season-wide'].includes(data.mode)) {
        art = await detailImage(f, m, data.mode);
      } else {
        if (data.mode === 'still') {
          const ms = previewKey(f);
          if (ms && allowFrames && !f.icloud) {
            art = await frameFor(f, ms);
            retryPreview = !art && allowFrames && frameBackend !== false && ms === previewKey(f);
          }
          if (!art) art = await episodeArt(f, m);
        }
        if (epoch !== languageEpoch) return;
        if (!art && data.mode !== 'frame') art = await tmdbArt(m, wide);
        if (!art) art = await frameFor(f);
        if (!art && data.mode !== 'frame') art = await tmdbArt(m, !wide);
      }
    }
  } catch (_) {
    log(tr('无法读取封面。'));
  }
  if (epoch !== languageEpoch) return;
  post('cinema-art', {
    id: data.id,
    retryPreview,
    ...(f && !skipPath(f.path) && art && !(art.source === 'frame' && !allowFrames)
      ? art
      : { source: 'empty' }),
  });
}
// IINA's loadFile() clears the window's entire message hub. Bind only after it returns.
function bindCinemaWindow() {
  win.onMessage('move-window', applyWindowFrame);
  win.onMessage('cinema-art', cinemaArtwork);
  win.onMessage('movie-gallery', movieGallery);
  win.onMessage('cinema-like', (data) => {
    const f = items.find((x) => x.path === data.path);
    if (!f) return;
    const id = (f.kind || f.category) === 'series' ? f.mediaKey : f.path;
    if (data.liked) cinemaLikes.add(id);
    else cinemaLikes.delete(id);
    saveCinema();
  });
  win.onMessage('cinema-frames', (data) => {
    if (!data || typeof data.on !== 'boolean') return;
    allowFrames = data.on;
    frameBackend = null;
    recentGalleries.clear();
    frameGeneration++;
    saveCinema();
  });
  win.onMessage('auto-next', (data) => {
    if (typeof data?.on !== 'boolean') return;
    autoNext = data.on;
    saveCinema();
    iina.global.postMessage(null, 'auto-next', { on: autoNext });
  });
  win.onMessage('cinema-clear-frames', () => {
    frameGeneration++;
    let count = 0;
    try {
      for (const f of iina.file.list('@data/', {}) || []) {
        if (
          !f.isDir &&
          /^cinema-frame-(?:gallery-[a-z0-9]+-[a-z0-9]+-[0-5]|watch-[a-z0-9]+-[a-z0-9]+-\d+|[a-z0-9]+-[a-z0-9]+)\.jpg$/.test(
            f.filename,
          )
        ) {
          iina.file.delete('@data/' + f.filename);
          count++;
        }
      }
      post('cinema-note', { text: tr('已清除 ') + count + tr(' 张本地取帧封面。') });
    } catch (_) {
      post('cinema-note', { text: tr('无法清除全部取帧缓存。') });
    }
  });
}
