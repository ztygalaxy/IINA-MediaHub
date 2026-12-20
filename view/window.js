// Never start a selection or drag an image when the user moves the window.
// Keyboard editing, plain-text paste, and copy in actual text controls stay native.
function editableArea(target) {
  return (
    target &&
    target.closest &&
    target.closest('input:not([type=checkbox]),textarea,[contenteditable=true]')
  );
}
for (const type of ['selectstart', 'dragstart', 'copy']) {
  document.addEventListener(
    type,
    (e) => {
      if (!editableArea(e.target) && !editableArea(document.activeElement)) e.preventDefault();
    },
    true,
  );
}
function renderPausePrefs(v) {
  const p = v || {};
  $('pause-on').checked = p.on !== false;
  $('pause-external').checked = p.external !== false;
  $('pause-delay').value = String(p.delay ?? 1);
  $('pause-external').disabled = $('pause-delay').disabled = !$('pause-on').checked;
}
for (const id of ['pause-on', 'pause-external', 'pause-delay']) {
  $(id).onchange = () => {
    const p = {
      on: $('pause-on').checked,
      external: $('pause-external').checked,
      delay: Number($('pause-delay').value),
    };
    renderPausePrefs(p);
    send('pause-prefs', p);
  };
}
$('exclude-folder').onclick = () => send('exclude-folder');
$('auto-next').onchange = (e) => send('auto-next', { on: e.target.checked });
function renderExcluded(paths) {
  const list = $('excluded-list');
  list.replaceChildren();
  for (const path of paths || []) {
    const row = el('div', 'excluded-path'),
      text = el('span', '', path),
      undo = el('button', 'secondary sm', tr('取消排除'));
    text.title = path;
    undo.onclick = () => send('restore-folder', { path });
    row.append(text, undo);
    list.append(row);
  }
  $('exclude-count').textContent = paths?.length
    ? english()
      ? countLabel(paths.length, 'folder', '') + ' excluded'
      : '已排除 ' + paths.length + ' 个文件夹'
    : tr('尚未排除文件夹');
}

// A fixed-position thumb has no layout width and leaves native scrolling
// (including keyboard and momentum) on the original element.
const scrollViews = new Map();
function showThumb(view) {
  const root = view === document.documentElement,
    extent = view.scrollHeight - view.clientHeight;
  if (extent <= 0) return;
  let state = scrollViews.get(view);
  if (!state) {
    const bar = el('div', 'cinema-thumb');
    bar.setAttribute('aria-hidden', 'true');
    (view.closest('dialog,.overlay') || document.body).append(bar);
    state = { bar, drag: null };
    scrollViews.set(view, state);
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      e.stopPropagation();
      bar.setPointerCapture(e.pointerId);
      state.drag = { top: view.scrollTop, y: e.clientY, id: e.pointerId };
      clearTimeout(state.timer);
      bar.classList.add('dragging');
    });
    bar.addEventListener('pointermove', (e) => {
      const drag = state.drag;
      if (drag?.id !== e.pointerId) return;
      view.scrollTop = drag.top + (e.clientY - drag.y) * state.ratio;
    });
    bar.addEventListener('lostpointercapture', () => {
      state.drag = null;
      bar.classList.remove('dragging');
      showThumb(view);
    });
    bar.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        view.scrollTop +=
          e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.clientHeight : 1);
      },
      { passive: false },
    );
  }
  const r = root ? { top: 0, right: innerWidth } : view.getBoundingClientRect();
  const inset = root ? 6 : 15,
    h = view.clientHeight - 2 * inset;
  const size = Math.min(h - 1, Math.max(32, (h * view.clientHeight) / view.scrollHeight));
  state.ratio = extent / (h - size);
  const y = r.top + inset + Math.max(0, Math.min(extent, view.scrollTop)) / state.ratio;
  state.bar.style.cssText =
    'height:' + size + 'px;transform:translate3d(' + (r.right - 16) + 'px,' + y + 'px,0)';
  state.bar.classList.add('visible');
  clearTimeout(state.timer);
  clearTimeout(state.cleanup);
  if (!state.drag)
    state.timer = setTimeout(() => {
      state.bar.classList.remove('visible');
      state.cleanup = setTimeout(() => {
        state.bar.remove();
        scrollViews.delete(view);
      }, 235);
    }, 1000);
}
document.addEventListener(
  'scroll',
  (e) => {
    const view = e.target === document ? document.documentElement : e.target;
    if (view.matches?.('html,.modal,#settings-window,.report')) showThumb(view);
  },
  { capture: true, passive: true },
);
window.addEventListener('resize', () => {
  for (const [view, state] of scrollViews) {
    if (!state.drag) {
      clearTimeout(state.timer);
      clearTimeout(state.cleanup);
      state.bar.remove();
      scrollViews.delete(view);
    }
  }
});

// WKWebView doesn't implement Electron's app-region. Convert the top-left
// screen coordinates of the pointer to NSWindow's lower-left frame origin.
let moveAnchor = null,
  frameToSend = null,
  moveFrame = 0,
  dragged = false,
  fillAnimation = null,
  restoreFrame = null;
function isWindowGrip(e) {
  if (e.button !== 0 || document.fullscreenElement) return false;
  const control = e.target.closest(
    'button,input,select,label,textarea,nav,a,summary,#identity,.cinema-thumb,.detail-description,[contenteditable=true]',
  );
  if (control) return false;
  return !!e.target.closest('#toolbar,.settings-top') || (e.clientY < 110 && !!e.target.closest('.modal-head'));
}
function windowOrigin(e, left, bottom, screenHeight) {
  return { x: Math.round(e.screenX - left), y: Math.round(screenHeight - e.screenY - bottom) };
}
function stopWindowAnimation() {
  if (!fillAnimation) return;
  cancelAnimationFrame(fillAnimation.id);
  fillAnimation = null;
}
function animateWindowFrame(from, to, filling) {
  stopWindowAnimation();
  let last = from;
  function apply(frame) {
    if (last.x === frame.x && last.y === frame.y && last.width === frame.width && last.height === frame.height)
      return;
    last = frame;
    send('move-window', frame);
  }
  const finish = () => {
    fillAnimation = null;
    if (!filling) restoreFrame = null;
    apply(to);
  };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return finish();

  // IINA's setFrame is instantaneous. Use elapsed time so a slow layout
  // skips intermediate frames without extending the transition.
  const start = performance.now();
  function step(now) {
    const t = Math.max(0, now - start) / 250;
    if (t >= 1) return finish();
    const eased = 1 - (1 - t) ** 3 * (1 + 3 * t);
    const mix = (a, b) => Math.round(a + (b - a) * eased);
    // Round the four edges independently to keep aligned edges stationary.
    const x = mix(from.x, to.x), y = mix(from.y, to.y);
    apply({
      x, y,
      width: mix(from.x + from.width, to.x + to.width) - x,
      height: mix(from.y + from.height, to.y + to.height) - y,
    });
    fillAnimation.id = requestAnimationFrame(step);
  }
  fillAnimation = { filling, id: requestAnimationFrame(step) };
}
function toggleWindowFill(e) {
  if (dragged || !isWindowGrip(e)) return;
  const area = {
    x: screen.availLeft,
    y: screen.height - screen.availTop - screen.availHeight,
    width: screen.availWidth,
    height: screen.availHeight,
  };
  if (!Object.values(area).every(Number.isFinite) || area.width <= 0 || area.height <= 0) return;
  // WKWebView can report zero outer dimensions even for a visible window.
  // Our full-size content view spans the whole frame, including the title bar.
  const frame = {
    ...windowOrigin(e, e.clientX, innerHeight - e.clientY, screen.height),
    width: innerWidth,
    height: innerHeight,
  };
  const filled = Object.keys(area).every((key) => Math.abs(frame[key] - area[key]) <= 1);
  if (innerWidth >= screen.width && innerHeight >= screen.height && !(filled && restoreFrame)) return;
  e.preventDefault();
  // A second double-click reverses from the current size, keeping the original bounds.
  if (!(fillAnimation?.filling ?? filled)) {
    if (!fillAnimation) restoreFrame = frame;
    animateWindowFrame(frame, area, true);
    return;
  }
  // A window opened at the available size has no earlier bounds to restore.
  const width = Math.min(area.width, restoreFrame?.width ?? Math.round(area.width * 0.8));
  const height = Math.min(area.height, restoreFrame?.height ?? Math.round(area.height * 0.8));
  const fit = (value, start, space) =>
    Math.max(start, Math.min(start + space, value ?? start + Math.round(space / 2)));
  const target = {
    width,
    height,
    x: fit(restoreFrame?.x, area.x, area.width - width),
    y: fit(restoreFrame?.y, area.y, area.height - height),
  };
  animateWindowFrame(frame, target, false);
}
document.addEventListener('dblclick', toggleWindowFill, true);
function flushMovement() {
  moveFrame = 0;
  if (frameToSend) send('move-window', frameToSend);
  frameToSend = null;
}
document.addEventListener(
  'pointerdown',
  (e) => {
    if (!e.isPrimary || !isWindowGrip(e)) return;
    if (e.detail !== 2) dragged = false;
    if (innerWidth >= screen.width && innerHeight >= screen.height) return;
    e.preventDefault();
    e.target.setPointerCapture(e.pointerId);
    moveAnchor = {
      id: e.pointerId,
      x: e.screenX,
      y: e.screenY,
      left: e.clientX,
      bottom: innerHeight - e.clientY,
      height: screen.height,
      resizing: !!fillAnimation,
    };
  },
  true,
);
document.addEventListener(
  'pointermove',
  (e) => {
    const a = moveAnchor;
    if (!a || e.pointerId !== a.id) return;
    if (!a.moving && Math.abs(e.screenX - a.x) + Math.abs(e.screenY - a.y) < 3) return;
    if (!a.moving && a.resizing) {
      // The window may have moved between pointerdown and the first drag.
      stopWindowAnimation();
      a.left = e.clientX - (e.screenX - a.x);
      a.bottom = innerHeight - e.clientY + (e.screenY - a.y);
    }
    a.moving = true;
    dragged = true;
    document.documentElement.classList.add('window-moving');
    frameToSend = windowOrigin(e, a.left, a.bottom, a.height);
    if (!moveFrame) moveFrame = requestAnimationFrame(flushMovement);
  },
  true,
);
function endMovement(e) {
  if (!moveAnchor || (e.pointerId != null && moveAnchor.id !== e.pointerId)) return;
  if (moveFrame) {
    cancelAnimationFrame(moveFrame);
    flushMovement();
  }
  moveAnchor = null;
  document.documentElement.classList.remove('window-moving');
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
  document.addEventListener(event, endMovement, true);
window.addEventListener('blur', endMovement);

function applyPrefs(p) {
  if (!p) return;
  renderPausePrefs(p.pause);
  frames = p.frames !== false;
  framesUnavailable = !!p.framesUnavailable;
  likes = new Set(p.favorites || []);
  $('use-frames').checked = frames;
  $('frame-warning').hidden = !framesUnavailable;
  $('auto-next').checked = p.autoNext !== false;
}
