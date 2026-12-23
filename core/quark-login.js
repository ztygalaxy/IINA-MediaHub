// A login belongs to the global IINA controller, not the lifetime of the
// settings view. Neither the Unix socket handle nor a cookie is a mount setting.
let quarkLoginTask = null, quarkResume = null;
const quarkSession = value => typeof value === 'string' && /^[a-f0-9]{48}$/.test(value);
const quarkAccount = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const quarkLocal = mount => /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/dav\//i.test(mount?.url || '');

function stopQuarkSession(session) {
  if (quarkSession(session)) return quarkCall({ action: 'close', session }).catch(() => {});
}
// One restore per controller. Scans and early playback requests share the
// same check. Only an explicit retry should prompt a locked Keychain again.
function restoreQuark(mount, retry = false) {
  if (!mount?.remembered || mount.session || mount !== quarkMount || quarkWriting || quarkLoginTask) return;
  if (mount.restoring) return mount.restoring;
  if (mount.restoreError && (!retry || mount.restoreError === 'auth')) return;
  delete mount.restoreError;
  mount.restoring = restoreQuarkSession(mount).finally(() => {
    delete mount.restoring;
    if (mount === quarkMount) post('progress', { ...progressInfo(), quark: quarkState() });
  });
  return mount.restoring;
}
async function restoreQuarkSession(mount) {
  let session;
  const current = () => mount === quarkMount && isCurrentController();
  try {
    if (!current()) return;
    const result = await quarkCall({ action: 'restore', controller: controllerId, account: mount.account });
    if (!quarkSession(result.session)) throw Error('runtime');
    session = result.session;
    const deadline = Date.now() + 45000;
    while (current()) {
      const status = await quarkCall({ action: 'status', session });
      if (status.state === 'ready') {
        if (status.account !== mount.account || status.identified !== !mount.unverified) throw Error('auth');
        await quarkCall({ action: 'activate', session });
        if (!current()) return;
        mount.session = session;
        quarkInventory = null;
        return;
      }
      if (status.state !== 'pending' || Date.now() >= deadline) throw Error('network');
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  } catch (error) {
    mount.restoreError = error.message;
  } finally {
    if (session && session !== mount.session) stopQuarkSession(session);
  }
}

// A new QR session is only saved after account checks and, for a new or
// unverified profile, after the user commits their folder selection.
async function saveQuarkLogin(next) {
  const old = quarkMount;
  const sameItem = old?.remembered && old.account === next.account;
  if (next.remembered) {
    try {
      await quarkCall({ action: 'remember', session: next.session });
    } catch (error) {
      if (sameItem || error.message !== 'keychain') throw error;
      // Keychain access is optional. A failed write must not prevent
      // this sign-in from working for the rest of the IINA session.
      delete next.remembered;
      next.saveFailed = true;
    }
  }
  try {
    await saveQuarkSelection(next);
    // Keep the old sign-in until the replacement selection is on disk.
    if (old?.remembered && !(sameItem && next.remembered)) {
      try {
        await quarkCall({ action: 'forget', account: old.account });
      } catch (error) {
        await saveQuarkSelection(old);
        throw error;
      }
    }
  } catch (error) {
    if (next.remembered && !sameItem) await quarkCall({ action: 'forget', account: next.account });
    throw error;
  }
}
async function forgetQuarkLogin() {
  const mount = quarkMount;
  if (!mount?.remembered || mount.restoring || quarkWriting || quarkLoginTask || quarkDraft ||
      lockedStores.has(quarkFile) || !isCurrentController()) return post('quark-error', quarkMessage('save'));
  quarkWriting = true;
  try {
    await saveQuarkLogin({ ...mount, remembered: false });
    delete mount.remembered;
    delete mount.restoreError;
    post('quark-updated', quarkState());
  } catch (error) {
    post('quark-error', quarkMessage(error.message));
  } finally {
    quarkWriting = false;
  }
}
function discardQuarkLogin() {
  const task = quarkLoginTask;
  if (task?.committing) return;
  quarkLoginTask = null;
  if (task) {
    if (task.timer) clearTimeout(task.timer);
    stopQuarkSession(task.session);
  }
  if (quarkDraft?.session && !quarkDraft.committing && quarkDraft.session !== quarkMount?.session)
    stopQuarkSession(quarkDraft.session);
  quarkGeneration++;
  quarkDraft = null;
}
function cancelQuark() {
  quarkResume = null;
  discardQuarkLogin();
}
function loginFailure(task, error) {
  if (task !== quarkLoginTask) return;
  discardQuarkLogin();
  const state = error.message === 'expired' ? 'expired' : 'error';
  const code = error.message === 'auth' ? 'runtime' : error.message;
  post('quark-login-status', { attempt: task.attempt, state, message: quarkMessage(code, true) });
}
function setQuarkRemember({ attempt, remember }) {
  if (quarkLoginTask && quarkLoginTask.attempt === attempt && !quarkLoginTask.committing)
    quarkLoginTask.remembered = remember === true;
}
async function startQuarkLogin({ attempt, remember }) {
  if (!Number.isSafeInteger(attempt) || attempt < 1) return;
  if (!isCurrentController() || quarkWriting || quarkMount?.restoring ||
      (quarkMount && !quarkMount.account && !quarkLocal(quarkMount))) {
    return post('quark-login-status', { attempt, state: 'error', message: quarkMessage('runtime') });
  }
  discardQuarkLogin();
  const task = quarkLoginTask = { attempt, started: Date.now(), remembered: remember === true };
  try {
    const { session } = await quarkCall({ action: 'login', controller: controllerId });
    if (!quarkSession(session)) throw Error('runtime');
    if (task !== quarkLoginTask) return stopQuarkSession(session);
    task.session = session;
    await pollQuarkLogin(task);
  } catch (error) {
    loginFailure(task, error);
  }
}
async function pollQuarkLogin(task) {
  if (task !== quarkLoginTask) return;
  const { session, attempt } = task;
  try {
    if (!isCurrentController()) throw Error('runtime');
    if (Date.now() - task.started > 155000) throw Error('expired');
    const { state, image, account, identified } = await quarkCall({ action: 'status', session });
    if (task !== quarkLoginTask) return;
    if (state === 'ready') {
      if (!quarkAccount(account)) throw Error('runtime');
      const mount = quarkMount;
      const unverified = identified !== true;
      const confirmAccount = !!mount && (unverified || !!mount.unverified);
      if (mount?.account && !confirmAccount && mount.account !== account) throw Error('account');
      if (!mount?.account || confirmAccount) {
        // Successful directory access permits browsing. Only a verified
        // account match may auto-resume a video or silently reuse a selection.
        quarkDraft = { session, account, unverified, remembered: task.remembered, id: mount?.id || account.slice(0, 24),
          allowed: new Set(mount?.folders || []), allowedFiles: new Set(mount?.files || []) };
        quarkLoginTask = quarkResume = null;
        post('quark-login-status', { attempt, state: 'select', ...(confirmAccount ? { confirmAccount } : {}) });
        return;
      }
      await quarkCall({ action: 'activate', session });
      if (task !== quarkLoginTask) return;
      const next = { ...mount, session, remembered: task.remembered };
      delete next.restoreError;
      delete next.saveFailed;
      if (mount.remembered || next.remembered) {
        if (lockedStores.has(quarkFile) || quarkWriting || !isCurrentController()) throw Error('save');
        task.committing = quarkWriting = true;
        try {
          await saveQuarkLogin(next);
        } finally {
          task.committing = quarkWriting = false;
        }
      }
      const resume = quarkResume;
      quarkResume = quarkLoginTask = null;
      stopQuarkSession(mount.session);
      quarkMount = next;
      quarkInventory = null;
      post('quark-login-status', { attempt, state: 'connected' });
      post('quark-updated', quarkState());
      // A cached movie can start immediately without a full drive rescan.
      const file = resume && indexed(resume.path);
      if (file) await playQuark(file, resume.label, false);
      await scan();
      return;
    }
    if (!['pending', 'qr', 'scanned'].includes(state)) throw Error('network');
    if (state !== 'pending' && state !== task.state) {
      if (state === 'qr' && (typeof image !== 'string' || image.length > 100000 ||
          !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image))) throw Error('runtime');
      post('quark-login-status', { attempt, state, image: state === 'qr' ? image : undefined });
      task.state = state;
    }
    task.timer = setTimeout(() => pollQuarkLogin(task), state === 'pending' ? 420 : 1200);
  } catch (error) {
    loginFailure(task, error);
  }
}
