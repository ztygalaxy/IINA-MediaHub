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
    ended = false,
    lastSent = 0;
  try {
    const hint = /^hub:(\d+)$/.exec(iina.global.getLabel() || '');
    if (hint) offset = Number(hint[1]);
  } catch (_) {}
  const next = offset === null ? null : nextController();
  if (next) cinemaCard.onNext(next.choose);
  function emit(event) {
    if (!current?.path.startsWith('/') || current.duration < 90) return;
    lastSent = Date.now();
    iina.global.postMessage('watch-progress', { session, event, ...current });
  }
  function sample(event) {
    if (ended && event !== 'loaded') return;
    ended = false;
    const path = getPath();
    if (!path) return;
    if (current?.path !== path) {
      if (current) {
        emit('switch');
        offset = null;
      }
      // Hosts without the pre-load hook use the existing one-shot seek.
      if (next?.takeRestart(path)) offset = 0;
      current = { path, duration: 0, position: 0 };
      event = 'loaded';
    }
    const seconds = Number(iina.mpv.getNumber('duration'));
    const time = iina.mpv.getNumber('time-pos');
    if (seconds > 0) current.duration = seconds;
    if (Number.isFinite(time) && time >= 0 && (time > 0 || current.position < 3))
      current.position = time;
    if (offset !== null && seconds > 0) {
      const target = offset;
      offset = null;
      if (target < seconds) {
        try {
          iina.core.seekTo(target);
        } catch (_) {
          iina.mpv.set('time-pos', target);
        }
        current.position = target;
      }
    }
    if (event !== 'tick' || Date.now() - lastSent >= 6000) emit(event);
    next?.tick(current);
  }
  const loaded = () => {
    sample('loaded');
    cinemaCard.load();
  };
  const on = (name, cb) => iina.event.on(name, cb);
  on('iina.file-loaded', loaded);
  on('mpv.file-loaded', loaded);
  on('mpv.time-pos.changed', () => sample('tick'));
  on('mpv.pause.changed', () => {
    sample(iina.core.status.paused ? 'paused' : 'playing');
    cinemaCard.pauseChanged();
  });
  on('mpv.end-file', () => {
    ended = true;
    next?.reset();
    emit('ended');
    current = null;
    offset = null;
    cinemaCard.clear();
  });
  on('iina.window-will-close', () => {
    ended = true;
    next?.reset();
    emit('closed');
    current = null;
    cinemaCard.close();
  });
}
monitorPlayback();
