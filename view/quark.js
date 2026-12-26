// The mount URL stays out of library events, folder rows and status messages.
// A successful browse leaves a temporary connection in the host until save or cancel.
const quarkPanel = {
  source: {}, editing: false, fromLogin: false, confirmAccount: false, path: null, request: null, pending: '', error: '',
  folders: new Set(), files: new Set(), entries: [],
};
const quarkLogin = { sequence: 0, attempt: 0, state: '', error: '' };
let quarkConnected = false;
let quarkOpening, quarkOpeningTimer;
function openingDetail(file, offset) {
  const parts = [seasonEpisodeLabel(file) || releaseYear(file)];
  if (offset > 0) {
    const hours = Math.floor(offset / 3600);
    const two = n => String(n).padStart(2, '0');
    const time = (hours ? hours + ':' : '') + two(Math.floor(offset / 60) % 60) + ':' + two(offset % 60);
    parts.push(english() ? 'Resume at ' + time : '从 ' + time + ' 继续');
  }
  return parts.filter(Boolean).join(' · ') || tr('夸克网盘');
}
function openingArt(file) {
  const box = $('quark-wait-art');
  box.replaceChildren(icon('play'));
  const cover = isSeries(file) ? firstPlayable(groupFor(file)) || file : file;
  // Reuse an already decoded cover or backdrop. Starting a stream must
  // never wait for artwork or cause an additional network request.
  const cached = artCache.get(artKey(cover, 'cover'))?.src ||
    artCache.get(artKey(file, 'still'))?.src || artCache.get(artKey(file, 'wide'))?.src ||
    [...artCache.values()].find(a => a.mediaKey === file.mediaKey && a.src && !a.preview)?.src;
  if (!cached) return;
  const img = el('img');
  img.alt = '';
  img.onerror = () => img.remove();
  img.src = cached;
  box.append(img);
}
function showQuarkOpening(data) {
  const dialog = $('quark-wait');
  const fresh = data && data.id !== quarkOpening?.id;
  if (fresh && data.opening) return; // Already dismissed while the player was opening.
  if (!data || fresh) {
    clearTimeout(quarkOpeningTimer);
    if (dialog.open) dialog.close();
    $('quark-wait-art').replaceChildren();
    $('quark-wait-title').textContent = $('quark-wait-detail').textContent = '';
  }
  quarkOpening = data;
  if (!data) return;
  const close = $('quark-wait-close');
  close.title = tr(data.opening ? '隐藏提示' : '取消打开');
  close.setAttribute('aria-label', close.title);
  $('quark-wait-status').textContent = tr(data.opening ? '正在用 IINA 打开…' : '正在连接夸克网盘…');
  if (!fresh) return;
  // Never flash a dialog for a fast handoff or delay player creation.
  quarkOpeningTimer = setTimeout(() => {
    const file = filesByPath.get(data.path);
    if (!file || data.id !== quarkOpening?.id) return;
    $('quark-wait-title').textContent = pretty(file);
    $('quark-wait-detail').textContent = openingDetail(file, data.offset);
    openingArt(file);
    dialog.showModal();
  }, 180);
}

function mediaLocation(path) {
  return path.replace(/^quark:\/\/[a-f0-9]{24}\//, tr('夸克网盘') + ' / ');
}
function quarkSourceSelection(source) {
  if (!source.connected) return { folders: [], files: [] };
  const files = Array.isArray(source.files) ? source.files : [];
  // A files-only mount may have an empty legacy folder field. It is not a root selection.
  const folders = Array.isArray(source.folders) ? source.folders :
    !files.length && typeof source.folder === 'string' ? [source.folder] : [];
  return { folders, files };
}
function quarkParent(path) {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')));
}
function quarkCovered(path) {
  while (path) {
    path = quarkParent(path);
    if (quarkPanel.folders.has(path)) return true;
  }
  return false;
}
// Keep explicit child selections in the draft so unchecking their parent
// restores them. Only the topmost selected paths are displayed and saved.
function quarkSelection() {
  const visible = paths => [...paths].filter(path => !quarkCovered(path));
  return { folders: visible(quarkPanel.folders), files: visible(quarkPanel.files) };
}
function removeQuarkItem(kind, path) {
  if (quarkPanel.pending || quarkPanel.editing || !quarkConnected) return;
  quarkPanel.error = '';
  quarkPanel.pending = '正在从片库移除…';
  syncQuarkControls();
  send('quark-remove', { kind, path });
}
function quarkChips(container, selection, editing) {
  const scrollTop = container.scrollTop;
  container.replaceChildren();
  for (const kind of ['folders', 'files']) {
    const video = kind === 'files';
    for (const path of selection[kind]) {
      const name = path || tr('根目录');
      const chip = el('span', video ? 'quark-chip quark-video' : 'quark-chip');
      chip.title = tr(video ? '视频文件' : '文件夹') + ' · ' + name;
      chip.append(icon(video ? 'movie' : 'folder'), el('bdi', '', name));
      const label = editing ? tr('移除') + ' ' + name : tr('从片库移除「{name}」').replace('{name}', () => name);
      chip.append(action(label, () => {
        if (editing) selectQuarkItem(kind, path, false);
        else removeQuarkItem(kind, path);
      }, '', 'close'));
      container.append(chip);
    }
  }
  container.scrollTop = scrollTop;
}
function renderQuarkSelection() {
  const { path } = quarkPanel;
  const selection = quarkSelection();
  const { folders, files } = selection;
  const partial = new Set();
  for (let folder of [...folders, ...files]) {
    while (folder) {
      folder = quarkParent(folder);
      partial.add(folder);
    }
  }
  const current = $('quark-current');
  current.value = path;
  const more = $('quark-list').lastElementChild;
  if (more?.classList.contains('quark-more')) more.textContent = tr('显示更多');
  for (const input of $('quark-tree').querySelectorAll('input[type="checkbox"]')) {
    input.disabled = quarkCovered(input.value);
    input.checked = input.disabled || quarkPanel[input.dataset.kind].has(input.value);
    input.indeterminate = input.dataset.kind === 'folders' && partial.has(input.value);
    input.title = input.disabled ? tr('已包含在所选文件夹中') : '';
  }
  $('quark-current-label').textContent = current.title || tr(path ? '选择当前文件夹' : '选择整个网盘');
  const counts = [];
  if (folders.length) counts.push(countLabel(folders.length, 'folder', ' 个文件夹'));
  if (files.length) counts.push(countLabel(files.length, 'video', ' 个视频'));
  $('quark-selection-count').textContent = counts.length ?
    tr('已选 {count}').replace('{count}', counts.join(' · ')) : tr('请选择文件夹或视频');
  $('quark-merged').hidden = quarkPanel.folders.size + quarkPanel.files.size === folders.length + files.length;
  quarkChips($('quark-selected'), selection, true);
}
function selectQuarkItem(kind, path, checked) {
  if (checked) quarkPanel[kind].add(path);
  else quarkPanel[kind].delete(path);
  quarkPanel.error = '';
  renderQuarkSelection();
  syncQuarkControls();
}
function syncQuarkControls() {
  const { pending, error, path, editing } = quarkPanel;
  const scanning = busy || loadingMeta || !!refreshBase || matchingSource;
  const locked = !!pending || scanning || !!quarkPanel.source.restoring;
  for (const id of ['add', 'switch', 'relogin', 'change', 'refresh', 'forget', 'disconnect', 'retry'])
    $('quark-' + id).disabled = locked;
  $('quark-folder').inert = locked;
  $('quark-choose').disabled = locked || path === null || !(quarkPanel.folders.size || quarkPanel.files.size);
  $('quark-cancel').disabled = !!pending && quarkPanel.request === null;
  $('quark-up').disabled = !path || locked;
  $('quark-tree').inert = locked;
  const action = pending || (quarkConnected && !editing && busy ? '正在扫描文件夹…  ' : '');
  $('quark-note').textContent = error || tr(action).trim();
  $('quark-note').classList.toggle('notice', !!error);
  $('quark-retry').hidden = !(editing && quarkPanel.fromLogin && path === null && error && !pending);
  $('quark-meter').hidden = !action || !!error;
}
function renderQuark(source = quarkPanel.source) {
  if (!source) source = {};
  quarkPanel.source = source;
  quarkConnected = !!source.connected;
  const { editing, path, fromLogin } = quarkPanel;
  const needsLogin = !!(source.builtin && source.needsLogin);
  $('quark-add').hidden = $('quark-intro').hidden = editing || quarkConnected;
  $('quark-switch').hidden = editing || !quarkConnected || !source.local || !!source.builtin;
  $('quark-relogin').hidden = editing || !quarkConnected || !needsLogin || !!source.restoring;
  $('quark-forget').hidden = !source.remembered;
  const note = $('quark-session-note');
  note.hidden = !source.builtin || !!source.restoring;
  note.classList.toggle('notice', !!source.saveFailed || !!source.restoreError);
  note.textContent = source.restoreError || tr(source.saveFailed ? '未能保存到钥匙串，本次登录仅在退出 IINA 前有效。' :
    source.remembered ? (needsLogin ? '钥匙串中的登录信息已失效，请重新扫码。' :
      '登录信息已保存到本机钥匙串，重启 IINA 时会自动连接。') :
      '退出 IINA 后需重新扫码。使用同一账号登录可恢复已选文件夹和视频。');
  $('quark-confirm-account').hidden = !fromLogin || !quarkPanel.confirmAccount;
  $('quark-switch-note').hidden = !fromLogin || !!quarkPanel.confirmAccount || !quarkConnected || !!source.builtin;
  $('quark-change').hidden = needsLogin;
  $('quark-refresh').hidden = needsLogin && !source.restoreError;
  $('quark-editor').hidden = $('quark-cancel').hidden = !editing;
  $('quark-connected').hidden = editing || !quarkConnected;
  $('quark-picker').hidden = path === null;
  $('quark-path').textContent = path || tr('根目录');
  quarkChips($('quark-folder'), quarkSourceSelection(source), false);
  if (path !== null) renderQuarkSelection();
  $('quark-count').textContent = countLabel(source.count || 0, 'video', ' 个视频');
  $('quark-status').textContent = tr(source.restoring ? '正在恢复登录…' :
    needsLogin && !source.restoreError ? '等待重新扫码 · 已保留片库' :
    source.offline ? '离线 · 保留上次记录' : source.builtin ? '扫码已连接 · 只读' : '已接入 · 只读');
  $('quark-status').classList.toggle('notice', !source.restoring && (needsLogin || !!source.offline));
  if (quarkLogin.attempt) renderQuarkLogin();
  syncQuarkControls();
}
function clearQuarkEditor() {
  Object.assign(quarkPanel, { editing: false, fromLogin: false, confirmAccount: false, path: null, pending: '', error: '', request: null });
  quarkPanel.folders.clear();
  quarkPanel.files.clear();
  quarkPanel.entries = [];
  $('quark-filter').value = '';
  $('quark-list').replaceChildren();
  $('quark-selected').replaceChildren();
}
function updateQuark(source) {
  clearQuarkEditor();
  renderQuark(source);
}
function quarkError(message) {
  if (!quarkPanel.pending) return;
  if (quarkConnected && !quarkPanel.fromLogin && quarkPanel.path === null) quarkPanel.editing = false;
  quarkPanel.error = message;
  quarkPanel.request = null;
  quarkPanel.pending = '';
  renderQuark();
}
function browseQuark(path) {
  if (quarkPanel.pending || !quarkPanel.editing) return;
  quarkPanel.request = path;
  quarkPanel.pending = '正在读取网盘目录…';
  quarkPanel.error = '';
  renderQuark();
  send('quark-browse', { path });
}
function quarkEntry({ name, kind }) {
  const child = quarkPanel.path ? quarkPanel.path + '/' + name : name;
  const check = el('input');
  check.type = 'checkbox';
  check.value = child;
  check.dataset.kind = kind;
  check.setAttribute('aria-label', name);
  if (kind === 'files') {
    const row = el('label', 'quark-entry quark-video');
    row.title = name;
    row.append(check, icon('movie'), el('bdi', '', name));
    return row;
  }
  const row = el('div', 'quark-entry');
  const label = el('label');
  label.append(check);
  const open = textButton('', () => browseQuark(child));
  open.title = name;
  open.append(icon('folder'), el('bdi', '', name), icon('next'));
  row.append(label, open);
  return row;
}
function filterQuarkEntries() {
  const query = $('quark-filter').value.trim().normalize('NFKC').toLowerCase();
  const entries = quarkPanel.entries.filter(item => item.search.includes(query));
  const list = $('quark-list');
  list.replaceChildren();
  // Filtering always searches the whole directory, including unrendered rows.
  let offset = 0;
  function more() {
    list.append(...entries.slice(offset, offset + 100).map(quarkEntry));
    offset += 100;
    if (offset < entries.length) {
      const next = textButton(tr('显示更多'), () => {
        next.remove();
        more();
        renderQuarkSelection();
      }, 'quark-more');
      list.append(next);
    }
  }
  more();
  list.scrollTop = 0;
  $('quark-empty').hidden = !!quarkPanel.entries.length;
  $('quark-no-match').hidden = !!entries.length || !query;
}
function showQuarkFolders({ path, folders, files = [] }) {
  if (!quarkPanel.editing || quarkPanel.request !== path) return;
  quarkPanel.path = path;
  quarkPanel.request = null;
  quarkPanel.pending = '';
  quarkPanel.entries = [];
  for (const [kind, names] of [['folders', folders], ['files', files]])
    for (const name of names) quarkPanel.entries.push({ name, kind, search: name.normalize('NFKC').toLowerCase() });
  $('quark-filter').value = '';
  $('quark-filter').hidden = quarkPanel.entries.length < 8;
  filterQuarkEntries();
  renderQuark();
  $('quark-picker').scrollIntoView({ block: 'nearest' });
}
function editQuarkFolders(fromLogin) {
  quarkPanel.editing = true;
  quarkPanel.fromLogin = fromLogin;
  const { folders, files } = quarkSourceSelection(quarkPanel.source);
  quarkPanel.folders = new Set(folders);
  quarkPanel.files = new Set(files);
  browseQuark('');
}
function renderQuarkLogin() {
  const { state, error } = quarkLogin;
  const text = {
    loading: '正在获取二维码…', qr: '等待扫码', scanned: '已扫码，请在手机上确认登录。',
    expired: '二维码已过期，请刷新。', error: '暂时无法连接夸克网盘，请稍后重试。',
  };
  $('quark-login-migration').hidden = !quarkPanel.source.local || !!quarkPanel.source.builtin;
  $('quark-login-privacy').textContent = tr($('quark-remember').checked ?
    '下次启动 IINA 会自动连接，登录失效后需重新扫码。' :
    '仅本次登录，退出 IINA 后需重新扫码。');
  $('quark-login-status').textContent = error || tr(text[state]);
  $('quark-login-status').classList.toggle('notice', state === 'error');
  $('quark-login-refresh').disabled = state === 'loading';
  $('quark-code').dataset.state = state;
  $('quark-login-symbol').hidden = state === 'qr';
  $('quark-login-symbol').replaceChildren(icon(state === 'scanned' ? 'check' : 'refresh'));
  $('quark-qr').hidden = state !== 'qr';
  if (state !== 'qr') $('quark-qr').removeAttribute('src');
}
function startQuarkLogin() {
  const dialog = $('quark-login');
  if (!dialog.open) $('quark-remember').checked = false;
  quarkPanel.error = '';
  syncQuarkControls();
  Object.assign(quarkLogin, { attempt: ++quarkLogin.sequence, state: 'loading', error: '' });
  renderQuarkLogin();
  if (!dialog.open) dialog.showModal();
  send('quark-login', { attempt: quarkLogin.attempt, remember: $('quark-remember').checked });
}
function requestQuarkLogin() {
  if (!quarkLogin.attempt && !quarkPanel.editing && !quarkPanel.pending && !quarkPanel.source.restoring) startQuarkLogin();
}
function closeQuarkLogin(cancel) {
  if (!quarkLogin.attempt) return;
  Object.assign(quarkLogin, { attempt: 0, state: '', error: '' });
  $('quark-qr').removeAttribute('src');
  $('quark-login-status').textContent = '';
  if ($('quark-login').open) $('quark-login').close();
  if (cancel) send('quark-cancel');
}
function quarkLoginStatus({ attempt, state, image, message, confirmAccount }) {
  if (!quarkLogin.attempt || attempt !== quarkLogin.attempt || !$('quark-login').open) return;
  if (state === 'select' || state === 'connected') {
    closeQuarkLogin(false);
    if (state === 'select') {
      if (!$('settings-window').open) openSettings();
      quarkPanel.confirmAccount = !!confirmAccount;
      editQuarkFolders(true);
      $('quark-settings').scrollIntoView({ block: 'nearest' });
    }
    return;
  }
  if (state === 'qr') {
    // Keep the QR local and discard it as soon as the phone scans it.
    if (typeof image === 'string' && image.length <= 1024 * 1024 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image))
      $('quark-qr').src = image;
    else state = 'error';
  }
  if (!['qr', 'scanned', 'expired', 'error'].includes(state)) return;
  quarkLogin.state = state;
  quarkLogin.error = state === 'error' && typeof message === 'string' ? message : '';
  renderQuarkLogin();
}
function bindQuark() {
  paths.folder = 'M3 19V5h7l2 3h9v11z';
  const wait = $('quark-wait');
  $('quark-wait-close').append(icon('close'));
  wait.onkeydown = e => e.stopPropagation();
  wait.oncancel = $('quark-wait-close').onclick = e => {
    e.preventDefault();
    if (!quarkOpening) return;
    send('quark-dismiss-opening', { id: quarkOpening.id });
    showQuarkOpening(false);
  };
  const dialog = $('quark-login');
  $('quark-add').onclick = $('quark-switch').onclick = $('quark-relogin').onclick = requestQuarkLogin;
  $('quark-login-refresh').onclick = startQuarkLogin;
  $('quark-remember').onchange = ({ target }) => {
    renderQuarkLogin();
    send('quark-remember', { attempt: quarkLogin.attempt, remember: target.checked });
  };
  $('quark-qr').onerror = () => {
    if (quarkLogin.state === 'qr') quarkLoginStatus({ attempt: quarkLogin.attempt, state: 'error' });
  };
  $('quark-login-close').append(icon('close'));
  $('quark-login-close').onclick = () => closeQuarkLogin(true);
  dialog.onkeydown = e => e.stopPropagation();
  dialog.oncancel = e => {
    e.preventDefault();
    closeQuarkLogin(true);
  };
  dialog.onclose = () => {
    if (!dialog.open) closeQuarkLogin(true);
  };
  dialog.onclick = e => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      closeQuarkLogin(true);
  };
  $('quark-change').onclick = () => editQuarkFolders(false);
  $('quark-retry').onclick = () => browseQuark('');
  $('quark-filter').oninput = () => {
    filterQuarkEntries();
    renderQuarkSelection();
  };
  $('quark-tree').onchange = ({ target }) => {
    if (target.type === 'checkbox') selectQuarkItem(target.dataset.kind, target.value, target.checked);
  };
  $('quark-up').onclick = () => browseQuark(quarkParent(quarkPanel.path));
  $('quark-choose').onclick = () => {
    quarkPanel.error = '';
    quarkPanel.pending = '正在接入网盘内容…';
    syncQuarkControls();
    send('quark-connect', quarkSelection());
  };
  $('quark-refresh').onclick = () => {
    quarkPanel.error = '';
    $('quark-refresh').disabled = true;
    send('scan');
  };
  $('quark-forget').onclick = () => {
    quarkPanel.error = '';
    quarkPanel.pending = '正在从钥匙串移除…';
    syncQuarkControls();
    send('quark-forget');
  };
  $('quark-disconnect').onclick = () => {
    if (!confirm(tr(!quarkPanel.source.builtin ?
      '断开旧版挂载？片库会移除网盘视频，网盘文件会保留。断开后只能扫码重新连接。' :
      quarkPanel.source.remembered ?
      '断开夸克网盘？将移除钥匙串中的登录信息和片库中的夸克视频，网盘文件会保留。' :
      '断开夸克网盘？片库将移除所有已接入的夸克视频，网盘中的文件会保留。'))) return;
    quarkPanel.error = '';
    quarkPanel.pending = '正在断开连接…';
    syncQuarkControls();
    send('quark-disconnect');
  };
  function cancel() {
    closeQuarkLogin(true);
    if (quarkPanel.editing) send('quark-cancel');
    updateQuark(quarkPanel.source);
  }
  $('quark-cancel').onclick = cancel;
  $('settings-window').addEventListener('close', cancel);
  renderQuark();
}
