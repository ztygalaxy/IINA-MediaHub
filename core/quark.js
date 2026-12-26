// Only the controller knows whether a library source uses the built-in
// session or an external DAV URL. Both share stable virtual file paths.
const quarkFile = '@data/quark.json';
const isQuark = path => typeof path === 'string' && path.startsWith('quark://');
function quarkPath(path) {
  return typeof path === 'string' && path.length <= 8192 && (path === '' ||
    path.split('/').every(part => part && part !== '.' && part !== '..' && !/[\\\x00-\x1f\x7f]/.test(part)));
}
function quarkAddress(url) {
  return typeof url === 'string' && url.length <= 4096 &&
    /^(?:https:\/\/[a-z0-9.-]+|http:\/\/(?:localhost|127\.0\.0\.1))(?::\d{1,5})?\/(?:[^/?#\\\s]+\/)*dav\/[^/?#\\\s]+\/?$/i.test(url);
}
function quarkVideo(path) {
  return quarkPath(path) && VIDEO.test(path) && !path.split('/').pop().startsWith('.');
}
// Exact, case-sensitive path segments. A checked folder recursively covers
// all files below it. Individual selections never include neighboring files.
function quarkSelection(folders, files = []) {
  if (!Array.isArray(folders) || !folders.every(quarkPath) ||
      !Array.isArray(files) || !files.every(quarkVideo)) return null;
  const selected = new Set(folders);
  if (files.some(path => selected.has(path))) return null;
  if (selected.has('')) return { folders: [''], files: [] };
  const standalone = path => {
    for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) {
      if (selected.has(path.slice(0, i))) return false;
    }
    return true;
  };
  return { folders: [...selected].filter(standalone), files: [...new Set(files)].filter(standalone) };
}
function loadQuark() {
  let selection;
  const mount = readJSON(quarkFile, null, m => {
    if (!isPlainObject(m) || !/^[a-f0-9]{24}$/.test(m.id) ||
        !(m.account === undefined ? quarkAddress(m.url) : quarkAccount(m.account) && m.url === undefined)) return false;
    selection = quarkSelection(m.folders === undefined ? [m.folder] : m.folders, m.files);
    return !!selection;
  });
  // Keep the existing id so favorites, resume positions and the warm index
  // continue to point to the same files when upgrading a single-folder mount.
  return mount && { id: mount.id, ...selection, ...quarkSettings(mount) };
}
function quarkSettings(source) {
  if (!source.account) return { url: source.url };
  return { account: source.account, ...(source.unverified ? { unverified: true } : {}),
    ...(source.remembered === true ? { remembered: true } : {}) };
}
let quarkMount = null;
let quarkDraft = null, quarkGeneration = 0, quarkInventory = null, quarkWriting = false;
function quarkPrefix(mount) {
  return 'quark://' + mount.id + '/';
}
function quarkRoot(mount, folder) {
  return 'quark://' + mount.id + (folder ? '/' + folder : '');
}
// Each non-recursive parent gets one shallow listing, even for many files.
// Keep the virtual path stable when changing a file selection to a folder.
const quarkGroupCache = new WeakMap();
function quarkGroups(mount) {
  if (quarkGroupCache.has(mount)) return quarkGroupCache.get(mount);
  const groups = new Map(mount.folders.map(folder => [folder, null]));
  for (const path of mount.files) {
    const folder = path.slice(0, Math.max(0, path.lastIndexOf('/')));
    if (!groups.has(folder)) groups.set(folder, new Set());
    groups.get(folder).add(path);
  }
  quarkGroupCache.set(mount, groups);
  return groups;
}
function quarkRoots(mount) {
  return [...quarkGroups(mount).keys()].map(folder => quarkRoot(mount, folder));
}
function quarkAllowed(mount, root, path) {
  if (!mount || !path.startsWith(root + '/') || !path.startsWith(quarkPrefix(mount))) return false;
  const folder = root.slice(quarkPrefix(mount).length);
  if (root !== quarkRoot(mount, folder)) return false;
  const selected = quarkGroups(mount).get(folder);
  return selected === null || !!selected?.has(path.slice(quarkPrefix(mount).length));
}
function libraryRoots() {
  return quarkMount ? roots.concat(quarkRoots(quarkMount)) : roots;
}
function quarkState() {
  if (!quarkMount) return { connected: false };
  const paths = new Set(quarkRoots(quarkMount));
  const builtin = !!quarkMount.account, needsLogin = builtin && !quarkMount.session;
  return { connected: true, folder: quarkMount.folders[0], folders: quarkMount.folders,
    ...(builtin ? { builtin, needsLogin } : quarkLocal(quarkMount) ? { local: true } : {}),
    ...(quarkMount.remembered ? { remembered: true } : {}),
    ...(quarkMount.restoring ? { restoring: true } : {}),
    ...(quarkMount.saveFailed ? { saveFailed: true } : {}),
    ...(quarkMount.restoreError && quarkMount.restoreError !== 'auth'
      ? { restoreError: quarkMessage(quarkMount.restoreError) } : {}),
    ...(quarkMount.files.length ? { files: quarkMount.files } : {}),
    offline: needsLogin || [...paths].some(root => unavailableRoots.has(root)),
    count: items.reduce((n, f) => n + Number(paths.has(f.root)), 0) };
}
function quarkMessage(code, builtin = !!quarkMount?.account) {
  const messages = {
    qr: '无法获取夸克登录二维码，请稍后刷新。',
    confirmation: '夸克未确认本次扫码，请刷新二维码后重试。',
    exchange: '已扫码，夸克未完成网页登录，请重新扫码。',
    access: '已扫码登录，但夸克未允许读取网盘目录。请稍后重试。',
    account: '扫码的账号与原账号不同。请使用原账号，或断开后再连接其他账号。',
    invalid: '请输入有效的 quarkDav 挂载地址，使用 HTTPS 或本机 HTTP。',
    auth: builtin ? '夸克登录已失效，请重新扫码。' : '挂载地址已失效或无权访问。请检查 quarkDav 授权与挂载密钥。',
    missing: '夸克网盘中的文件或目录不存在，请刷新后重试。',
    limit: '目录过大，请选择更小的子文件夹。',
    unsupported: builtin ? '无法读取网盘目录或播放此视频。' : '无法读取目录，或视频不支持原文件分段播放。请检查 quarkDav 服务。',
    save: '无法保存夸克网盘设置，请检查插件数据目录权限。',
    keychain: '无法访问 macOS 钥匙串，请解锁或允许访问后重试。',
    runtime: '无法启动网盘组件，请检查系统 Ruby 和插件安装是否完整。',
    network: builtin ? '暂时无法连接夸克网盘，请稍后重试。' : '暂时无法连接夸克网盘，请检查网络和 quarkDav 服务。',
  };
  return tr(Object.prototype.hasOwnProperty.call(messages, code) ? messages[code] : messages.network);
}
async function withQuarkFile(data, run) {
  const name = '@tmp/mediahub-quark-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.json';
  const file = iina.utils.resolvePath(name);
  if (!file?.startsWith('/') || iina.file.exists(name)) throw Error('runtime');
  try {
    iina.file.write(name, JSON.stringify(data));
    return await run(file, name);
  } finally {
    if (iina.file.exists(name)) iina.file.delete(name);
  }
}
async function quarkCall(data) {
  try {
    return await withQuarkFile(data, async (file, name) => {
      // IINA logs exec arguments. Never pass the URL or the filename in argv.
      const script = iina.utils.resolvePath(quarkScript);
      if (!script || !iina.file.exists(script)) throw Error('runtime');
      const r = await iina.utils.exec('/usr/bin/ruby', ['--disable-gems', '--', script, file]);
      if (r?.status !== 0) throw Error('runtime');
      const result = JSON.parse(iina.file.read(name, {}));
      if (result?.ok !== true) throw Error(result?.error || 'network');
      return result;
    });
  } catch (error) {
    // Propagate only a known code. Helper diagnostics may contain private URLs.
    throw Error(['auth', 'invalid', 'unsupported', 'limit', 'network', 'missing', 'expired',
      'qr', 'confirmation', 'exchange', 'access', 'keychain'].includes(error?.message)
      ? error.message : 'runtime');
  }
}
async function quarkRequest(action, mount, path) {
  if (!quarkPath(path)) throw Error('invalid');
  if (!mount?.account) {
    if (!quarkAddress(mount?.url)) throw Error('invalid');
    return quarkCall({ action, url: mount.url, path });
  }
  if (!mount.session && mount.remembered) {
    await restoreQuark(mount, action === 'play');
    if (action === 'play' && mount.restoreError) throw Error(mount.restoreError);
  }
  const { session } = mount;
  if (!quarkSession(session)) throw Error('auth');
  try {
    return await quarkCall({ action, session, path });
  } catch (error) {
    if (error.message === 'auth' && quarkMount?.session === session) {
      delete quarkMount.session;
      if (quarkMount.remembered) quarkMount.restoreError = 'auth';
      quarkInventory = null;
      stopQuarkSession(session);
      post('progress', { ...progressInfo(), quark: quarkState() });
    }
    throw error;
  }
}
async function browseQuark({ path, url }) {
  const generation = ++quarkGeneration;
  const source = url ? { url } : quarkDraft || quarkMount;
  try {
    if (url && (quarkDraft?.session || quarkMount?.account)) throw Error('invalid');
    const response = await quarkRequest('browse', source, path);
    const { folders, files = [] } = response;
    const id = source.account ? source.id : response.id;
    if (generation !== quarkGeneration) return;
    if (!/^[a-f0-9]{24}$/.test(id) || !Array.isArray(folders) ||
        !folders.every(name => name && quarkPath(name) && !name.includes('/')) ||
        !Array.isArray(files) || !files.every(name => quarkVideo(name) && !name.includes('/'))) throw Error('unsupported');
    const previous = quarkDraft?.id === id && quarkDraft.url === source.url ? quarkDraft : null;
    const allowed = previous?.allowed || new Set(quarkMount?.id === id ? quarkMount.folders : []);
    const allowedFiles = previous?.allowedFiles || new Set(quarkMount?.id === id ? quarkMount.files : []);
    for (const name of files) allowedFiles.add(path ? path + '/' + name : name);
    allowed.add(path);
    for (const name of folders) allowed.add(path ? path + '/' + name : name);
    const connection = quarkSettings(source);
    if (source.account) connection.session = source.session;
    quarkDraft = { ...connection, folder: path, id, allowed, allowedFiles };
    const { compare } = new Intl.Collator(uiLocale, { numeric: true });
    post('quark-folders', { path, folders: folders.sort(compare), files: files.sort(compare) });
  } catch (error) {
    if (generation === quarkGeneration) post('quark-error', quarkMessage(error.message, !!source?.account));
  }
}
async function listQuark(mount, folder, selected, saving = false) {
  const { files } = await quarkRequest(selected ? 'browse' : 'scan', mount, folder);
  if (!Array.isArray(files) || files.length > directoryLimit) throw Error('limit');
  const prefix = quarkPrefix(mount);
  const start = folder && folder + '/';
  if (selected) {
    if (!files.every(p => quarkVideo(p) && !p.includes('/'))) throw Error('unsupported');
    const present = new Set(files.map(name => start + name));
    const kept = [...selected].filter(p => present.has(p));
    if (saving && kept.length !== selected.size) throw Error('missing');
    return kept.map(p => prefix + p);
  }
  if (!files.every(p => quarkVideo(p) && p.startsWith(start))) throw Error('unsupported');
  return files.map(p => prefix + p);
}
async function scanQuark(root) {
  const mount = quarkMount;
  if (quarkInventory?.has(root)) return quarkInventory.get(root);
  const groups = quarkGroups(mount), folder = root.slice(quarkPrefix(mount).length);
  if (!groups.has(folder) || quarkRoot(mount, folder) !== root) throw Error('missing');
  const paths = await listQuark(mount, folder, groups.get(folder));
  if (mount === quarkMount && !scanAgain) {
    if (!quarkInventory) quarkInventory = new Map();
    quarkInventory.set(root, paths);
  }
  return paths;
}
async function saveQuarkSelection(mount) {
  const { id, folders, files } = mount;
  // The live session must never be written to the saved mount.
  await withQuarkFile({ id, folders, files, ...quarkSettings(mount) }, async file => {
    const dest = iina.utils.resolvePath(quarkFile);
    if (!dest?.startsWith('/')) throw Error('save');
    const r = await iina.utils.exec('/usr/bin/install', ['-m', '600', file, dest]);
    if (r?.status !== 0) throw Error('save');
  });
}
async function removeQuarkItem({ kind, path }) {
  const mount = quarkMount;
  if (!mount || !['folders', 'files'].includes(kind) || !mount[kind].includes(path))
    return post('quark-error', quarkMessage('missing'));
  if (quarkWriting || mount.restoring || quarkDraft || quarkLoginTask || busy || !isCurrentController() || lockedStores.has(quarkFile))
    return post('quark-error', quarkMessage('save'));
  quarkWriting = true;
  try {
    // Narrow the local index without listing the drive. Other folders may
    // be offline, and removing the last chip must not stop a playing stream.
    const next = { ...mount, [kind]: mount[kind].filter(value => value !== path) };
    await saveQuarkSelection(next);
    quarkMount = next;
    const kept = new Set(quarkRoots(next));
    for (const root of unavailableRoots)
      if (isQuark(root) && !kept.has(root)) unavailableRoots.delete(root);
    if (quarkInventory) {
      for (const [root, paths] of quarkInventory) {
        if (!kept.has(root)) quarkInventory.delete(root);
        else if (kind === 'files') quarkInventory.set(root, paths.filter(p => p !== quarkPrefix(next) + path));
      }
    }
    items = items.filter(f => !isQuark(f.path) || quarkAllowed(next, f.root, f.path));
    if (quarkPending && !indexed(quarkPending.path)) clearQuarkPlayback();
    if (scanning) scanAgain = true;
    else persistIndex();
    notifyPlayers(true);
    send();
    post('quark-updated', quarkState());
  } catch (_) {
    post('quark-error', quarkMessage('save'));
  } finally {
    quarkWriting = false;
  }
}
async function connectQuark({ path, folders, files }) {
  const draft = quarkDraft, generation = quarkGeneration;
  const selection = quarkSelection(folders === undefined ? [path] : folders, files);
  if (!draft || !selection || !(selection.folders.length || selection.files.length) ||
      (folders === undefined && path !== draft.folder) ||
      !selection.folders.every(p => draft.allowed.has(p)) ||
      !selection.files.every(p => draft.allowedFiles?.has(p))) return post('quark-error', quarkMessage('invalid'));
  const next = { id: draft.id, ...selection, ...quarkSettings(draft) };
  if (draft.account) next.session = draft.session;
  if (quarkWriting || !isCurrentController() || lockedStores.has(quarkFile)) return post('quark-error', quarkMessage('save'));
  quarkWriting = true;
  try {
    // The helper already uses concurrent reads within each folder. Stage the
    // entire selection before publishing it, keeping the old mount on failure.
    const inventory = new Map();
    for (const [folder, selected] of quarkGroups(next)) {
      const paths = await listQuark(next, folder, selected, true);
      if (generation !== quarkGeneration) return;
      inventory.set(quarkRoot(next, folder), paths);
    }
    const newLogin = next.account && next.session !== quarkMount?.session;
    if (newLogin) {
      await quarkCall({ action: 'activate', session: next.session });
      if (generation !== quarkGeneration) return;
    }
    // Closing Settings while install is already committing must not tear
    // down the session that is about to become the active mount.
    draft.committing = true;
    if (newLogin) await saveQuarkLogin(next);
    else await saveQuarkSelection(next);
    const previous = quarkMount;
    quarkMount = next;
    cancelQuark();
    if (previous?.session !== next.session) stopQuarkSession(previous?.session);
    quarkInventory = inventory;
    await scan();
    post('quark-updated', quarkState());
  } catch (error) {
    draft.committing = false;
    if (generation === quarkGeneration) post('quark-error', quarkMessage(error.message, !!draft.account));
    else if (draft.session && draft.session !== quarkMount?.session) stopQuarkSession(draft.session);
  } finally {
    quarkWriting = false;
  }
}
async function disconnectQuark() {
  if (quarkWriting || !isCurrentController() || lockedStores.has(quarkFile)) return post('quark-error', quarkMessage('save'));
  cancelQuark();
  quarkWriting = true;
  try {
    if (quarkMount?.remembered) await quarkCall({ action: 'forget', account: quarkMount.account });
    if (iina.file.exists(quarkFile)) iina.file.delete(quarkFile);
    if (iina.file.exists(quarkFile)) throw Error();
  } catch (error) {
    return post('quark-error', quarkMessage(error.message === 'keychain' ? 'keychain' : 'save'));
  } finally {
    quarkWriting = false;
  }
  const closing = stopQuarkSession(quarkMount?.session);
  quarkMount = quarkInventory = null;
  clearQuarkPlayback();
  items = items.filter(f => !isQuark(f.path));
  notifyPlayers();
  await closing;
  await scan();
  post('quark-updated', quarkState());
}
let quarkPending;
function clearQuarkPlayback() {
  if (!quarkPending) return;
  if (quarkPending.timeout != null) clearTimeout(quarkPending.timeout);
  quarkPending = null;
  post('quark-wait', false);
}
function finishQuarkOpening(data) {
  if (quarkPending?.opening && data?.id === quarkPending.id) clearQuarkPlayback();
}
async function playQuark(f, label, prompt = true) {
  if (quarkPending?.path === f.path && quarkPending.label === label) return false;
  clearQuarkPlayback();
  const mount = quarkMount, id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  const request = { path: f.path, label, id };
  const status = { id, path: f.path, offset: Number(label.split(':')[1]) };
  let started = false;
  quarkPending = request;
  post('quark-wait', status);
  try {
    if (!quarkAllowed(mount, f.root, f.path)) throw Error('missing');
    const { url, transcoded } = await quarkRequest('play', mount, f.path.slice(quarkPrefix(mount).length));
    if (request !== quarkPending || mount !== quarkMount || !indexed(f.path)) return false;
    if (!isCurrentController() || !/^http:\/\/127\.0\.0\.1:\d{1,5}\/[a-f0-9]{32}\/video\.[a-z0-9]+$/.test(url))
      throw Error('runtime');
    // The player maps only this relay URL back to the persistent virtual path.
    const hint = label + ':quark:' + JSON.stringify([url, f.path, transcoded === true, id]);
    request.opening = true;
    post('quark-wait', { ...status, opening: true });
    if (iina.global.createPlayerInstance({ url, label: hint, enablePlugins: true }) === false)
      throw Error('network');
    // Older player helpers may never send a readiness event. Only dismiss
    // the library UI on timeout, never interrupt an ongoing stream.
    if (request === quarkPending) request.timeout = setTimeout(() => finishQuarkOpening({ id }), 15000);
    started = true;
    return true;
  } catch (error) {
    if (request === quarkPending && mount === quarkMount) {
      if (prompt && mount?.account && error.message === 'auth') {
        quarkResume = { path: f.path, label };
        post('quark-request-login');
      } else post('play-error', quarkMessage(error.message));
    }
    return false;
  } finally {
    if (!started && request === quarkPending) clearQuarkPlayback();
  }
}
