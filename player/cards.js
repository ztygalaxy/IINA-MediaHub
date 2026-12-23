const cinemaCard = (function setupCinemaCard() {
  const overlay = iina.overlay,
    events = iina.event;
  function localPoster(path) {
    if (
      !/^@data\/(?:cinema-poster-(?:en-)?(tv|movie)-\d+|cinema-frame-[a-z0-9]+-[a-z0-9]+)\.jpg$/.test(
        path || '',
      )
    )
      return '';
    try {
      return jpgFrom(path, 'poster')?.src || '';
    } catch (_) {
      return '';
    }
  }
  let snapshot = '',
    lastValue = '',
    poll = null;
  let request = 0,
    source = '',
    card = null,
    pausedAt = 0,
    windowReady = false,
    shown = false;
  let prefs = { on: true, external: true, delay: 1 },
    timer = null,
    fade = null,
    latestQuery = 0;
  function paused() {
    try {
      return !!iina.core.status.paused;
    } catch (_) {
      return false;
    }
  }
  function duration() {
    try {
      return Number(iina.mpv.getNumber('duration')) || 0;
    } catch (_) {
      return 0;
    }
  }
  function cancel() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }
  function hide(immediate) {
    cancel();
    if (!windowReady) return;
    if (fade !== null) {
      clearTimeout(fade);
      fade = null;
    }
    if (shown) overlay.postMessage('dismiss', {});
    if (immediate || !shown) overlay.hide();
    else
      fade = setTimeout(() => {
        fade = null;
        if (!shown) overlay.hide();
      }, 265);
    shown = false;
  }
  function show() {
    cancel();
    if (!card || !windowReady || !prefs.on || !source || !paused() || source !== getPath()) return;
    if (fade !== null) {
      clearTimeout(fade);
      fade = null;
    }
    const remaining = prefs.delay * 1000 - (Date.now() - pausedAt);
    if (remaining > 5) {
      timer = setTimeout(show, remaining);
      return;
    }
    const p = JSON.stringify({
      ...card,
      quarkTranscoded: quarkRelay && source === quarkRelay[1] ? quarkRelay[2] : undefined,
      poster: card.poster || localPoster(card.posterFile),
      duration: duration(),
    }).replace(/[\x60$]/g, (c) => (c === '$' ? '\\u0024' : '\\u0060'));
    overlay.postMessage('card', { p });
    overlay.show();
    shown = true;
  }
  function ask() {
    if (!source) return;
    let path = source;
    if (!path.startsWith('/') && path !== quarkRelay?.[1]) {
      // A streaming path may contain a password or signed query. Drop the entire origin and query here.
      if (!/^(?:https?|smb|webdavs?):\/\//i.test(path)) return;
      let leaf = path.split(/[?#]/)[0].split('/').pop();
      try {
        leaf = decodeURIComponent(leaf);
      } catch (_) {}
      if (!leaf || /[\/\\?#=&]/.test(leaf)) return;
      path = 'stream:' + leaf;
    }
    latestQuery = Date.now();
    const id = ++request;
    if (!snapshot)
      snapshot = Date.now().toString(36) + Math.random().toString(36).slice(2).padEnd(10, '0');
    // Wait for the native file-loaded callback to unwind before asking the
    // global controller, particularly on rapid playlist changes.
    setTimeout(() => {
      if (id === request && source && source === getPath()) {
        iina.global.postMessage('cinema-lookup', { id: snapshot, path, duration: duration() });
      }
    }, 65);
  }
  function load() {
    ensureOverlay();
    const current = getPath();
    if (!current) return;
    if (current === source && latestQuery) return;
    discard();
    hide(true);
    card = null;
    source = current;
    pausedAt = paused() ? Date.now() : 0;
    ask();
    if (pausedAt) refresh();
  }
  function stopPoll() {
    if (poll !== null) clearTimeout(poll);
    poll = null;
  }
  function discard() {
    stopPoll();
    if (snapshot) iina.global.postMessage('cinema-clear', { id: snapshot });
    snapshot = '';
    lastValue = '';
    request++;
  }
  function refresh() {
    stopPoll();
    if (!snapshot || !source || !pausedAt || !paused()) return;
    const file = '@tmp/cinema-card-' + snapshot + '.json';
    try {
      const raw = iina.file.exists(file) ? iina.file.read(file, {}) : '';
      if (raw && raw !== lastValue) {
        const data = JSON.parse(raw);
        lastValue = raw;
        prefs = data.prefs || prefs;
        card = !prefs.on || data.blocked ? null : data.card;
        if (card) {
          card.poster = '';
          if (card.coverRevision) {
            try {
              const cover = iina.file.read(file + '.cover', {});
              if (/^data:image\/(?:jpeg|png);base64,/.test(cover)) card.poster = cover;
            } catch (_) {}
          }
          show();
        } else hide(true);
      } else if (card && !shown && timer === null) show();
    } catch (_) {}
    // While playing, no file reads or timers are needed. A paused window
    // can receive delayed credits, manual edits and privacy switch changes.
    poll = setTimeout(refresh, Date.now() - pausedAt < 3200 ? 220 : 1500);
  }
  let overlayStarted = false;
  let nextId = null, chooseNext = null;
  function showNext(id, info, seconds) {
    if (!windowReady || paused() || !chooseNext) return false;
    if (nextId !== id) {
      hide(true);
      nextId = id;
      const p = JSON.stringify({ ...info, id, seconds })
        .replace(/[\x60$]/g, (c) => (c === '$' ? '\\u0024' : '\\u0060'));
      overlay.postMessage('up-next', { p });
      overlay.setClickable(true);
      overlay.show();
    } else overlay.postMessage('countdown', { id, seconds });
    return true;
  }
  function hideNext() {
    if (nextId === null) return;
    nextId = null;
    overlay.postMessage('end-countdown', {});
    overlay.setClickable(false);
    overlay.hide();
  }
  function ensureOverlay() {
    if (overlayStarted) return;
    try {
      overlay.loadFile('pause.html');
    } catch (_) {
      return;
    }
    overlayStarted = true;
    windowReady = false;
    // loadFile clears the listener table; the document sends a ready handshake after registering.
    const install = () => {
      overlay.onMessage('next-action', (data) => chooseNext?.(data));
      overlay.onMessage('cinema-ready', () => {
        windowReady = true;
        show();
      });
    };
    setTimeout(install, 60);
    setTimeout(() => {
      if (!windowReady) {
        install();
        windowReady = true;
        show();
      }
    }, 470);
  }
  events.on('iina.window-loaded', ensureOverlay);
  function pauseChanged() {
    if (!paused()) {
      stopPoll();
      pausedAt = 0;
      if (nextId === null) hide(false);
      return;
    }
    pausedAt = Date.now();
    if (source !== getPath()) load();
    else if (!snapshot) ask();
    ensureOverlay();
    refresh();
  }
  function clear() {
    discard();
    source = '';
    latestQuery = 0;
    card = null;
    pausedAt = 0;
    hide(true);
  }
  function close() {
    discard();
    cancel();
    if (fade !== null) clearTimeout(fade);
    fade = null;
    source = '';
    card = null;
    windowReady = shown = overlayStarted = false;
  }
  return { load, pauseChanged, clear, close, showNext, hideNext, onNext(fn) { chooseNext = fn; } };
})();
