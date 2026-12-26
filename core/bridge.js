// IINA 通过 JavaScript 字符串传递消息。转义模板分隔符后再交给 WebKit。
function post(event, payload) {
  const json = JSON.stringify(payload ?? null);
  const p = json.replace(/\x60/g, '\\u0060').replace(/\$/g, '\\u0024');
  win.postMessage(event, { p });
}
function visibleWatch() {
  if (!excluded.length) return watchState;
  const records = {};
  for (const path in watchState) if (!skipPath(path)) records[path] = watchState[path];
  return records;
}
function sendWatch(files) {
  const changes = {};
  for (const { path } of files) {
    if (!skipPath(path)) changes[path] = watchState[path] ?? null;
  }
  post('watch-delta', { changes });
}
let metaStep;
function reportMetadataStep(current, total) {
  metaStep = { current, total };
  sendProgress();
}
function progressInfo() {
  const folderStep = sourceStep?.folder ? sourceStep : null;
  const step = loadingMeta ? metaStep : folderStep ? null : sourceStep;
  return { errors, busy, checkingIndex, refreshing, folderStep, loadingMeta: loadingMeta || !!step,
    metaProgress: step ? tr('正在更新资料 ') + step.current + '/' + step.total : metaProgress,
    // A signed-out drive has its own Scan Again control. Keep the local
    // disk permissions warning specific to roots that really failed.
    metaStep: step, unavailable: quarkMount?.account && !quarkMount.session
      ? [...unavailableRoots].filter(root => !isQuark(root)).length : unavailableRoots.size };
}
function sendProgress() {
  post('progress', progressInfo());
}
function send() {
  post('library', {
    ...progressInfo(),
    items: sourceRules.length ? items.map(({ sidecar, ...file }) => file) : items,
    sources: sourceSettings(),
    quark: quarkState(),
    roots,
    categories,
    movieCollections: movieCollections(),
    excluded,
    report,
    meta: displayMeta(),
    manualMeta,
    hasKey: Boolean(tmdbKey),
    watch: visibleWatch(),
    launch: launchState(),
    cinema: cinemaState(),
  });
}
let refreshScheduled = false;
function sendSoon() {
  if (refreshScheduled) return;
  refreshScheduled = true;
  setTimeout(() => {
    refreshScheduled = false;
    send();
  }, 300);
}
function applyWindowFrame(frame) {
  if (!frame || ![frame.x, frame.y].every((n) => Number.isInteger(n) && Math.abs(n) < 100000)) return;
  const { width = null, height = null, x, y } = frame;
  if ((width !== null || height !== null) &&
      ![width, height].every((n) => Number.isInteger(n) && n > 0 && n < 100000)) return;
  win.setFrame(width, height, x, y);
}
function requestHiddenTitleBar() {
  const chrome = { resizable: true, title: hubTitle(), hideTitleBar: true, fullSizeContentView: true };
  try {
    win.setProperty(chrome);
  } catch (_) {
    log(tr('无法隐藏标题栏　'));
  }
}
