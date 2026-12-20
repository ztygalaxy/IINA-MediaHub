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
  moveFrame = 0;
function flushMovement() {
  moveFrame = 0;
  if (frameToSend) send('move-window', frameToSend);
  frameToSend = null;
}
document.addEventListener(
  'pointerdown',
  (e) => {
    if (
      e.button !== 0 ||
      !e.isPrimary ||
      e.target.closest(
        'button,input,select,label,textarea,nav,a,summary,#identity,.cinema-thumb,[contenteditable=true]',
      )
    )
      return;
    if (
      !e.target.closest('#toolbar,.settings-top') &&
      !(e.target.closest('.modal-head') && e.clientY < 110)
    )
      return;
    if (document.fullscreenElement || (innerWidth >= screen.width && innerHeight >= screen.height))
      return;
    e.preventDefault();
    e.target.setPointerCapture(e.pointerId);
    moveAnchor = {
      id: e.pointerId,
      x: e.screenX,
      y: e.screenY,
      left: e.clientX,
      bottom: innerHeight - e.clientY,
      height: screen.height,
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
    a.moving = true;
    document.documentElement.classList.add('window-moving');
    frameToSend = { x: Math.round(e.screenX - a.left), y: Math.round(a.height - e.screenY - a.bottom) };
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
  likes = new Set(p.favorites || []);
  $('use-frames').checked = frames;
  $('frame-warning').hidden = !p.framesUnavailable;
  $('auto-next').checked = p.autoNext !== false;
}
