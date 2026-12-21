let likes = new Set(),
  frames = true,
  framesUnavailable = false,
  serial = 0;
const artCache = new Map(),
  pendingArt = new Map(),
  waitingArt = new Map();
let artObserver;
function uid(f) {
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
      if (node.classList.contains('hero'))
        img.classList.toggle('landscape', img.naturalWidth > img.naturalHeight);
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
