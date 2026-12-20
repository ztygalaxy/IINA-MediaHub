// The media library resolves episodes. Only the player can decide whether
// advancing is still appropriate for its current file and playlist.
function nextController() {
  let path = '', id = 0, requested = false, disabled = false, cancelled = false;
  let suggestion = null, remaining = 0, displayed = 0;
  // Keep the destination across end-file, but only for the very next load.
  let restartPath = '';
  function takeRestart(file) {
    if (!restartPath || !file) return false;
    const matches = file === restartPath;
    restartPath = '';
    return matches;
  }
  // mpv has already read its watch-later entry here. Override it for this
  // episode before the first frame, without changing the player's defaults.
  iina.mpv.addHook?.('on_preloaded', 50, () => {
    if (restartPath && takeRestart(localPath(iina.mpv.getString('path') || '')))
      iina.mpv.set('file-local-options/start', '0');
  });
  function hide() {
    if (displayed) cinemaCard.hideNext();
    displayed = 0;
  }
  function reset(file = '') {
    hide();
    path = file;
    id++;
    cancelled = requested = false;
    suggestion = null;
  }
  function queueState() {
    const mpv = iina.mpv;
    const position = mpv.getNumber('playlist-pos');
    const size = mpv.getNumber('playlist-count');
    if (position < 0 || position >= size || !Number.isInteger(position) || !Number.isInteger(size)) return 'other';
    const repeat = mpv.getString('loop-file');
    if (repeat && !['no', '0'].includes(repeat)) return 'other';
    if (position + 1 === size) return 'empty';
    const file = mpv.getString('playlist/' + (position + 1) + '/filename');
    return localPath(file) === suggestion.path ? 'queued' : 'other';
  }
  function update() {
    if (!suggestion || cancelled || disabled || path !== getPath() ||
        remaining <= 0 || remaining > 10 || iina.core.status.paused ||
        iina.mpv.getFlag('seeking')) return hide();
    const seconds = Math.ceil(remaining);
    if (displayed === seconds && remaining > 0.5) return;
    const queue = queueState();
    if (queue === 'other') return hide();
    if (remaining <= 0.5) {
      // Let mpv finish this file naturally. Stop, close and manual file
      // switches never call this branch via end-file.
      cancelled = true;
      hide();
      if (!iina.file.exists(suggestion.path)) return;
      restartPath = suggestion.path;
      if (queue === 'empty') iina.playlist.add(suggestion.path, -1);
    } else if (cinemaCard.showNext(id, suggestion.info, seconds)) displayed = seconds;
  }
  function tick(file) {
    if (path !== file.path) reset(file.path);
    if (disabled || cancelled || !path.startsWith('/') || file.duration < 90) return;
    remaining = file.duration - file.position;
    if (remaining > 14) {
      if (requested) reset(path);
      return;
    }
    if (!requested && remaining > 0) {
      requested = true;
      iina.global.postMessage('next-query', { id, path });
    }
    update();
  }
  function choose(data) {
    if (!displayed || !suggestion || data?.id !== id || path !== getPath() ||
        iina.core.status.paused || !['cancel', 'play'].includes(data.action)) return;
    const queue = queueState();
    cancelled = true;
    hide();
    if (queue === 'other') return;
    if (data.action === 'cancel') {
      // IINA may have already queued this episode. Keep its playlist intact.
      if (queue === 'queued') iina.mpv.set('file-local-options/keep-open', 'always');
    } else if (iina.file.exists(suggestion.path)) {
      restartPath = suggestion.path;
      if (queue === 'queued') iina.playlist.playNext();
      else iina.core.open(suggestion.path);
    }
  }
  iina.global.onMessage?.('next-result', (data) => {
    if (!requested || data?.id !== id || cancelled || !data.path?.startsWith('/')) return;
    suggestion = data;
    update();
  });
  iina.global.onMessage?.('auto-next', ({ on }) => {
    disabled = !on;
    if (disabled) restartPath = '';
    if (!cancelled) reset(path);
  });
  return { tick, reset, choose, takeRestart };
}
