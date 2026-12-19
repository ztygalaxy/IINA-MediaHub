const owners = new Map();
function updateWatch(sample) {
  const { path, session, event } = sample || {};
  const f = indexed(path);
  if (!f || f.icloud || !session) return;
  const end = ['ended', 'closed', 'switch'].includes(event),
    owner = owners.get(path);
  if (end && owner !== session) return;
  const old = watchState[path];
  if (old?.dismissed && event !== 'loaded' && event !== 'playing') return;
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
    owners.delete(path);
    if (old?.position > position + 6) return;
  } else owners.set(path, session);
  if (position < 3 && old?.position >= 45) return;
  const completed = position >= 60 && (position >= duration * 0.92 || duration - position <= 75);
  const capture = end || event === 'paused';
  watchState[path] = {
    duration,
    position: completed ? duration : position,
    completed,
    preview: capture ? position : (old?.preview ?? old?.position ?? 0),
    updatedAt: Date.now(),
    dismissed: false,
  };
  saveWatch();
  sendWatch();
  if (capture && allowFrames && previewKey(f)) frameFor(f, previewKey(f))?.catch(() => {});
}
function playMedia({ path, restart }) {
  const f = indexed(path);
  if (!f) return;
  if (f.icloud) {
    fail(tr('请先在访达中下载再播放'));
    sendProgress();
    return;
  }
  const w = watchState[path];
  const resume =
    !restart && w && !w.completed && !w.dismissed && w.position >= 45 && w.position < w.duration * 0.92;
  const offset = resume ? Math.max(0, Math.round(w.position) - 3) : 0;
  iina.global.createPlayerInstance({ url: path, enablePlugins: true, label: 'hub:' + offset });
}
function watchAction({ path, action }) {
  if (!indexed(path)) return;
  if (action === 'restart' || action === 'clear') delete watchState[path];
  else if (action === 'watched') {
    const old = watchState[path] || {};
    watchState[path] = {
      ...old,
      dismissed: true,
      completed: true,
      position: old.duration || 0,
      preview: 0,
      updatedAt: Date.now(),
    };
  } else return;
  owners.delete(path);
  saveWatch();
  sendWatch();
  if (action === 'restart') playMedia({ path, restart: true });
}
