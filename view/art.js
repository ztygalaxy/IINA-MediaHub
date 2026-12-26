let likes = new Set(),
  frames = true,
  framesUnavailable = false,
  serial = 0;
const artCache = new Map(),
  pendingArt = new Map(),
  waitingArt = new Map();
let artObserver;
function uid(f) {
  if (f.movieSet) return f.movieSet.id;
  return isSeries(f) ? f.mediaKey : f.path;
}
function artKey(f, mode) {
  if (f.movieShot?.local) mode = 'movie-frame';
  const m = meta[f.mediaKey];
  // Playback ticks change position, but only a captured preview changes the image.
  const stamp = frames && mode === 'still' ? Math.round((watch[f.path]?.preview ?? 0) * 1000) : 0;
  return JSON.stringify([
    uiLocale,
    !!m?.needsLocale,
    mode,
    stamp,
    m?.type,
    m?.id,
    m?.posterPath,
    m?.backdropPath,
    frames,
    f.path,
    episodeImageStamp(f, mode, m),
  ]);
}
// Sample once. Prefer colored shadows to bright highlights, and keep a
// second histogram for high-key artwork with no substantial dark region.
function artworkTint(image) {
  const canvas = document.createElement('canvas');
  canvas.width = 24;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image,0,0,24,16);
  const pixels = ctx.getImageData(0,0,24,16).data;
  const bins = () => Array.from({length:12},()=>({r:0,g:0,b:0,weight:0}));
  const shadows = bins(), all = bins();
  function add(bin,r,g,b,weight) {
    bin.r += r*weight;
    bin.g += g*weight;
    bin.b += b*weight;
    bin.weight += weight;
  }
  for (let i=0; i<pixels.length; i+=4) {
    const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
    const high = Math.max(r,g,b), range = high - Math.min(r,g,b);
    if (pixels[i+3]<160 || high<30 || range<Math.max(12,high*.12)) continue;
    const hue = high===r ? (g-b)/range : high===g ? 2+(b-r)/range : 4+(r-g)/range;
    const index = (Math.round(hue*2)+12)%12;
    const weight = Math.sqrt(range/255);
    add(all[index],r,g,b,weight);
    if (high<=185 && .2126*r+.7152*g+.0722*b<=115)
      add(shadows[index],r,g,b,weight);
  }
  const largest = bins => bins.reduce((a,b)=>a.weight>=b.weight?a:b);
  const dark = largest(shadows);
  const dominant = dark.weight>=8 ? dark : largest(all);
  if (dominant.weight<6) return {};
  const {r,g,b} = dominant;
  const high = Math.max(r,g,b);
  // Ceiling on both peak channel and perceived brightness. Yellow and
  // green need more attenuation than blue at the same peak.
  const scale = Math.min(1/dominant.weight,132/high,78/(.2126*r+.7152*g+.0722*b));
  const channel = value => Math.round(value*scale);
  return {r:channel(r),g:channel(g),b:channel(b)};
}

function setHeroTint(hero, art) {
  // Reuse the color for the iPad launch handoff and subsequent carousel visits.
  // Some remote images can be displayed but cannot be read back by WebKit.
  if (!art.tint) {
    try {
      art.tint = artworkTint(hero._img);
    } catch {
      art.tint = {};
    }
  }
  hero._tint = art.tint;
  const {r, g, b} = art.tint;
  const style = hero.parentElement?.style;
  if (r == null) style?.removeProperty('--hero-tint');
  else style?.setProperty('--hero-tint', 'rgb(' + r + ',' + g + ',' + b + ')');
}
function applyArt(node, art) {
  if (!node.isConnected || node._key !== art.key) return;
  const img = node._img;
  if (!art.src) {
    node.dataset.source = 'empty';
    node._empty?.();
    return;
  }
  img.onload = () => {
    const ready = () => {
      if (!node.isConnected || node._key !== art.key) return;
      // A poster can be a landscape cover even when there is no separate backdrop.
      if (node.classList.contains('hero')) {
        img.classList.toggle('landscape', img.naturalWidth > img.naturalHeight);
        setHeroTint(node, art);
      }
      node.dataset.source = art.source;
      node.classList.add('loaded');
      node._ready?.();
    };
    if (node._ready && img.decode)
      img.decode().then(ready, () => {
        if (img.complete && img.naturalWidth) ready();
      });
    else ready();
  };
  img.onerror = () => {
    if (node._key !== art.key) return;
    if (
      art.source !== 'frame' &&
      frames &&
      !node.dataset.art.startsWith('season-') &&
      !node._file.movieShot
    )
      requestArt(node, 'frame');
    else node._empty?.();
  };
  img.src = art.src;
}
function requestArt(node, mode) {
  const f = node._file,
    key = artKey(f, mode);
  node._key = key;
  if (artCache.has(key)) {
    const v = artCache.get(key);
    artCache.delete(key);
    artCache.set(key, v);
    applyArt(node, v);
    return;
  }
  if (waitingArt.has(key)) {
    waitingArt.get(key).nodes.add(node);
    return;
  }
  const id = ++serial,
    job = {
      key,
      nodes: new Set([node]),
      mediaKey: f.mediaKey,
      preview: mode === 'still' ? uid(f) : null,
    };
  waitingArt.set(key, job);
  pendingArt.set(id, job);
  send('cinema-art', {
    id,
    path: f.path,
    mode,
    ...(f.movieShot
      ? { movieId: f.movieShot.id, shot: f.movieShot.index, local: !!f.movieShot.local }
      : {}),
  });
}
function artResult(data) {
  const job = pendingArt.get(data.id);
  if (!job) return;
  const { key, nodes, mediaKey } = job;
  pendingArt.delete(data.id);
  waitingArt.delete(key);
  const v = { key, mediaKey, src: data.src, source: data.source, preview: job.preview };
  if (job.preview && v.src && !data.retryPreview) {
    for (const [oldKey, old] of artCache) if (old.preview === job.preview) artCache.delete(oldKey);
  }
  if (!data.retryPreview && (v.src || ![...nodes].some((n) => n._file.movieShot?.local)))
    artCache.set(key, v);
  while (artCache.size > 96) artCache.delete(artCache.keys().next().value);
  for (const n of nodes) {
    applyArt(n, v);
    // A temporary fallback must never become the cached image for a pause.
    if (!data.retryPreview || !n.isConnected || n._previewRetry === key) continue;
    n._previewRetry = key;
    setTimeout(() => {
      if (n.isConnected && n._key === key && frames && artKey(n._file, 'still') === key)
        requestArt(n, 'still');
    }, 1500);
  }
}
function refreshArt(key) {
  for (const [k, v] of artCache) if (!key || v.mediaKey === key) artCache.delete(k);
  for (const [i, j] of pendingArt)
    if (!key || j.mediaKey === key) {
      pendingArt.delete(i);
      waitingArt.delete(j.key);
    }
  for (const n of document.querySelectorAll('[data-art]')) {
    if (key && n._file.mediaKey !== key) continue;
    if (!frames && n.dataset.source === 'frame') {
      n.classList.remove('loaded');
      n._img.removeAttribute('src');
      delete n.dataset.source;
    }
    if (n._key) requestArt(n, n.dataset.art);
  }
}
function retryMissingPosters() {
  refreshArt();
}
function posterReady(key) {
  if (
    [...artCache.values()].some(
      (v) => v.mediaKey === key && v.source !== 'poster' && v.source !== 'wide',
    )
  )
    refreshArt(key);
}
function artwork(node, file, mode = 'cover', lazy = false) {
  const f = isSeries(file) && mode === 'cover' ? firstPlayable(groupFor(file)) || file : file;
  const img = el('img');
  img.alt = '';
  img.draggable = false;
  node.dataset.art = mode;
  node._file = f;
  node._img = img;
  node.prepend(img);
  if (lazy && typeof IntersectionObserver !== 'undefined') {
    if ((mode === 'episode' && !node.classList.contains('frame')) || mode === 'movie-still') {
      watchEpisodeArt(node);
      return node;
    }
    if (!artObserver)
      artObserver = new IntersectionObserver(
        (entries) => {
          for (const e of entries)
            if (e.isIntersecting) {
              artObserver.unobserve(e.target);
              if (e.target.isConnected) requestArt(e.target, e.target.dataset.art);
            }
        },
        { rootMargin: '140px 0px' },
      );
    artObserver.observe(node);
  } else
    Promise.resolve().then(() => {
      if (node.isConnected) requestArt(node, mode);
    });
  return node;
}
function posterElement(f, cls = 'frame', lazy = false, mode = 'cover') {
  const wrap = el('div', cls);
  return artwork(wrap, f, mode, lazy);
}
