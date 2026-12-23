const owners = new Map();
// A late event from the last owner must not undo a manual change or revive
// progress after the window has closed. A new load starts a fresh session.
const stopped = new Map();
function stopTracking(path) {
  if (!owners.has(path)) return;
  stopped.set(owners.get(path), path);
  if (stopped.size > 64) stopped.delete(stopped.keys().next().value);
  owners.delete(path);
}
function updateWatch(sample) {
  const { path, session, event } = sample || {};
  const f = indexed(path);
  if (!f || f.icloud || !session) return;
  const end = ['ended', 'closed', 'switch'].includes(event),
    owner = owners.get(path);
  if (end && owner !== session) return;
  const old = watchState[path];
  if (event === 'loaded' || event === 'playing') stopped.delete(session);
  else if (stopped.get(session) === path) return;
  const duration = Number(sample.duration),
    position = Number(sample.position);
  if (
    !Number.isFinite(duration) ||
    duration < 90 ||
    !Number.isFinite(position) ||
    position < 0 ||
    position > duration + 2
  )
    return;
  if (end) {
    stopTracking(path);
    if (old?.position > position + 6) return;
  } else {
    if (owner && owner !== session) stopTracking(path);
    owners.set(path, session);
  }
  // Opening a player does not mean the file loaded. Only the requested
  // file's first valid sample may replace a saved position with zero.
  const restarted = event === 'loaded' && sample.restartKey && sample.restartKey === cacheTag(path);
  if (!restarted && position < 3 && old?.position >= 45) return;
  if (!restarted && old?.completed && position < 45) return;
  const capture = end || event === 'paused';
  watchState[path] = {
    duration,
    position: Math.min(position, duration),
    completed: reachedCredits(position, duration),
    preview: capture || restarted ? position : (old?.preview ?? old?.position ?? 0),
    updatedAt: Date.now(),
    dismissed: !!old?.dismissed && event !== 'loaded' && event !== 'playing',
  };
  saveWatch();
  sendWatch([f]);
  if (capture && allowFrames && previewKey(f)) frameFor(f, previewKey(f))?.catch(() => {});
}
// A hot update can leave the old standalone window alive. IINA 1.5.2 traps
// inside createPlayerInstance if that window's controller is no longer registered.
const controllerFile = '@tmp/mediahub-active-controller';
const controllerId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
function registerController() {
  try {
    iina.file.write(controllerFile, controllerId);
  } catch (_) {
    // Keep the library browsable. Playback requires a verified controller.
  }
}
function isCurrentController() {
  try {
    return iina.file.exists(controllerFile) && iina.file.read(controllerFile, {}) === controllerId;
  } catch (_) {
    return false;
  }
}
function playMedia({ path, restart }) {
  const f = indexed(path);
  if (!f) return false;
  if (!isCurrentController()) {
    post('play-error', tr('此媒体库窗口已失效。请关闭窗口，按 ⌥⌘L 重新打开媒体库。若仍无法播放，请重启 IINA。'));
    return false;
  }
  if (f.icloud) {
    post('play-error', tr('请先在访达中下载再播放'));
    return false;
  }
  const w = watchState[path];
  const resume = !restart && resumable(w);
  const offset = resume ? Math.max(0, Math.round(w.position) - 3) : 0;
  const label = restart ? 'hub:0:restart:' + cacheTag(path) : 'hub:' + offset;
  if (isQuark(path)) return playQuark(f, label);
  clearQuarkPlayback();
  try {
    if (iina.file.exists(path)) {
      const result = iina.global.createPlayerInstance({ url: path, enablePlugins: true, label });
      if (result !== false) return true;
    }
  } catch (_) {}
  post('play-error', tr('无法打开影片，请检查文件位置和访问权限后重试。'));
  return false;
}
function nextCard(path) {
  const f = indexed(path);
  if (!autoNext || f?.kind !== 'series' || f.icloud) return null;
  const m = meta[f.mediaKey];
  const ends = m?.type === 'tv' ? cachedSeasonLimits().get(String(m.id)) : undefined;
  const next = nextEpisode(items, f, ends, watchState);
  if (!next || isQuark(next.path) || !indexed(next.path) || !iina.file.exists(next.path)) return null;
  const { season, number } = episodeParts(next),
    { ep } = episodeSource(next, m),
    still = stillFile(ep);
  const art = (still && jpgFrom(still, 'still')) || (allowFrames && jpgFrom(framePath(next), 'frame'));
  return {
    path: next.path,
    info: {
      locale: uiLocale,
      title: manualMeta[f.mediaKey]?.title || m?.title || f.title,
      episode: ep?.name || episodeLabel(number),
      code: 'S' + season + ' E' + number,
      image: art?.src || '',
    },
  };
}
function respondNext(data, sender) {
  // IINA addresses plugin-created players by the numeric prefix of their label.
  const target = /^(\d+)-top\.tyzhang\.plugin\.iinamediahub$/.exec(sender);
  if (!target || !Number.isSafeInteger(data?.id) || typeof data.path !== 'string') return;
  setTimeout(() => {
    const next = nextCard(data.path);
    if (next) iina.global.postMessage(Number(target[1]), 'next-result', { id: data.id, ...next });
  }, 0);
}
function watchAction({ path, action, season, number }) {
  const file = indexed(path);
  if (!file) return;
  if (action === 'restart') {
    if (season === undefined) playMedia({ path, restart: true });
    return;
  }
  let targets = [file];
  if (action === 'dismiss') {
    if (!watchState[path]) return;
    watchState[path].dismissed = true;
  } else {
    let updatedAt = Date.now();
    if (action === 'watched-before') {
      const anchor = episodeParts(file);
      if (anchor.season !== season || anchor.number !== number) return;
      const group = items.filter((x) => x.kind === 'series' && x.mediaKey === file.mediaKey && !skipPath(x.path));
      targets = earlierUnwatched(group, file, watchState);
      if (!targets.length) return;
      // Backfilling a season must not displace a later resume point or revive a dismissed card.
      const choice = continueChoice(group, watchState, meta[file.mediaKey]?.seasonEnds);
      if (choice && !targets.includes(choice.target) && Number.isFinite(choice.updatedAt))
        updatedAt = Math.min(updatedAt, choice.updatedAt - 1);
    } else {
      if (!['watched', 'unwatched', 'clear'].includes(action)) return;
      if (season !== undefined) {
        if (file.kind !== 'series' || !['watched', 'unwatched'].includes(action) ||
            season !== (episodeParts(file).season ?? 'unknown')) return;
        targets = items.filter((x) => x.kind === 'series' && x.mediaKey === file.mediaKey &&
          (episodeParts(x).season ?? 'unknown') === season && !skipPath(x.path));
      }
    }
    for (const { path: key } of targets) {
      stopTracking(key);
      if (action === 'watched' || action === 'watched-before') {
        const duration = watchState[key]?.duration || 0;
        watchState[key] = { duration, position: duration, completed: true, updatedAt };
      } else delete watchState[key];
    }
  }
  saveWatch();
  sendWatch(targets);
}
