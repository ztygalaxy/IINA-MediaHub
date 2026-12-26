let quarkRelay;
function getPath() {
  let source = '';
  try {
    source = String(iina.core.status.url || '');
  } catch (_) {}
  if (!source)
    try {
      source = iina.mpv.getString('path') || '';
    } catch (_) {}
  return localPath(source);
}
function localPath(source) {
  if (quarkRelay && source === quarkRelay[0]) return quarkRelay[1];
  if (!/^file:\/\//i.test(source)) return source;
  try {
    return decodeURIComponent(source.replace(/^file:\/\/(?:localhost)?/i, '').split(/[?#]/)[0]);
  } catch (_) {
    return '';
  }
}
function monitorPlayback() {
  const session = Date.now().toString(36) + Math.random().toString(36).slice(2);
  let current = null,
    offset = null,
    restartKey = '',
    lastSent = 0;
  try {
    const hint = /^hub:(\d+)(?::restart:([a-z0-9-]+))?(?::quark:(\[.*\]))?$/.exec(iina.global.getLabel() || '');
    if (hint) {
      offset = Number(hint[1]);
      restartKey = hint[2] || '';
      if (hint[3]) {
        const binding = JSON.parse(hint[3]);
        if (/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{32}\/video\.[a-z0-9]+$/.test(binding[0]) &&
            /^quark:\/\/[a-f0-9]{24}\//.test(binding[1])) {
          // A controller opened before the helper update sent only the two paths.
          if (binding[0].endsWith('/video.m3u8')) binding[2] = true;
          quarkRelay = binding;
        }
      }
    }
  } catch (_) {}
  let quarkFileSet = false;
  function setQuarkFileOptions(path) {
    if (quarkFileSet || !quarkRelay || path !== quarkRelay[0]) return;
    // The relay intentionally hides the real name. The virtual path already
    // contains the original text, including any literal percent escapes.
    const name = quarkRelay[1].split('/').pop();
    if (!name || /[\x00-\x1f\x7f]/.test(name)) return;
    try {
      iina.mpv.set('file-local-options/force-media-title', name);
      quarkFileSet = true;
      // Start decoding before the target to avoid skipping to the next HLS keyframe.
      if (path.endsWith('/video.m3u8')) iina.mpv.set('file-local-options/hr-seek-demuxer-offset', '4');
    } catch (_) {}
  }
  // Paused or fully buffered players can go longer than either relay's idle
  // limit without a GET. Keep only this player's local route alive. Never
  // request the video itself or generate watch progress from the timer.
  let quarkTimer = null;
  function stopQuarkTimer() {
    if (quarkTimer !== null) clearInterval(quarkTimer);
    quarkTimer = null;
  }
  function trackQuarkRoute() {
    if (!quarkRelay || current?.path !== quarkRelay[1]) return stopQuarkTimer();
    if (quarkTimer !== null) return;
    const url = quarkRelay[0] + '/keepalive';
    const timer = quarkTimer = setInterval(async () => {
      if (timer !== quarkTimer) return;
      if (getPath() !== quarkRelay[1]) return stopQuarkTimer();
      try {
        await iina.http.get(url, { headers: { 'Cache-Control': 'no-store' } });
      } catch (_) {
        // A local request can fail during a seek or shutdown. The next tick retries.
      }
    }, 4 * 60 * 1000);
  }
  const next = offset === null ? null : nextController();
  if (next) {
    cinemaCard.onNext(next.choose);
    // Override mpv's watch-later position before the first frame, for this file only.
    iina.mpv.addHook?.('on_preloaded', 50, () => {
      const path = iina.mpv.getString('path') || '';
      setQuarkFileOptions(path);
      if (offset === 0 || next.takeRestart(localPath(path))) {
        offset = null;
        iina.mpv.set('file-local-options/start', '0');
      }
    });
  }
  function emit(event) {
    if (!current || (!current.path.startsWith('/') && current.path !== quarkRelay?.[1]) || current.duration < 90) return;
    lastSent = Date.now();
    const sample = { session, event, ...current };
    if (restartKey && event === 'loaded') {
      sample.restartKey = restartKey;
      restartKey = '';
    }
    iina.global.postMessage('watch-progress', sample);
  }
  function sample(event) {
    if (!current && event !== 'loaded') return;
    const path = getPath();
    if (!path) return;
    if (current?.path !== path) {
      // Pause and time notifications can arrive while mpv is still opening a file.
      if (event !== 'loaded') return;
      if (current) {
        emit('switch');
        offset = null;
        restartKey = '';
      }
      // Hosts without the pre-load hook use the existing one-shot seek.
      if (next?.takeRestart(path)) offset = 0;
      current = { path, duration: 0, position: 0 };
    }
    const seconds = Number(iina.mpv.getNumber('duration'));
    const time = iina.mpv.getNumber('time-pos');
    if (!Number.isFinite(time) || time < 0) return;
    if (offset !== null) {
      if (!Number.isFinite(seconds) || seconds <= 0) return;
      const target = offset;
      offset = null;
      if (target < seconds && target !== time && iina.mpv.getString?.('seekable') !== 'no') {
        // IINA 1.5.2 treats a rejected core.seekTo as fatal. mpv.command
        // keeps a file closing during the seek from taking down the host.
        try {
          if (iina.mpv.command) iina.mpv.command('seek', [String(target), 'absolute+exact']);
          else iina.mpv.set('time-pos', target);
        } catch (_) {}
        return;
      }
    }
    // A second load event can still carry the position from before the seek.
    if (!current.duration && iina.mpv.getFlag?.('seeking')) return;
    if (openingId && path === quarkRelay[1] && (event === 'tick' || iina.core.status.paused))
      endOpening();
    if (!current.duration && (event === 'tick' || restartKey)) event = 'loaded';
    if (Number.isFinite(seconds) && seconds > 0) current.duration = seconds;
    if (time > 0 || current.position < 3) current.position = time;
    if (event !== 'tick' || Date.now() - lastSent >= 6000) emit(event);
    next?.tick(current);
  }
  // Window creation precedes demuxing and buffering. Acknowledge this
  // specific opening once, independently of duration and watch progress.
  let openingId = quarkRelay?.[3];
  function endOpening() {
    if (!openingId) return;
    const id = openingId;
    openingId = null;
    iina.global.postMessage('quark-opened', { id });
  }
  const loaded = () => {
    if (quarkRelay && !quarkFileSet) setQuarkFileOptions(iina.mpv.getString('path') || '');
    sample('loaded');
    trackQuarkRoute();
    cinemaCard.load();
  };
  const on = (name, cb) => iina.event.on(name, cb);
  if (openingId) on('mpv.playback-restart', endOpening);
  on('iina.file-loaded', loaded);
  on('mpv.file-loaded', loaded);
  on('mpv.time-pos.changed', () => sample('tick'));
  on('mpv.pause.changed', () => {
    sample(iina.core.status.paused ? 'paused' : 'playing');
    cinemaCard.pauseChanged();
  });
  function finish(event) {
    endOpening();
    stopQuarkTimer();
    quarkFileSet = false;
    next?.reset();
    emit(event);
    current = null;
    offset = null;
    restartKey = '';
  }
  on('mpv.end-file', () => {
    finish('ended');
    cinemaCard.clear();
  });
  on('iina.window-will-close', () => {
    finish('closed');
    cinemaCard.close();
  });
}
monitorPlayback();
