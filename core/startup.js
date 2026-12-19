const launchPref = 'libraryOnlyLaunch';
const actionKey = ['com.colliderli.iina', 'actionAfterLaunch'];
const startupPath = storagePaths.startup;
let ownership = readJSON(
  startupPath,
  { managed: false },
  (v) =>
    isPlainObject(v) &&
    typeof v.managed === 'boolean' &&
    (!v.managed || [null, 0, 1, 2].includes(v.previous)),
);
let launchOn = launchRequested(),
  launchQueue = Promise.resolve(),
  pendingLaunch = 0,
  launchError = '';
function launchRequested() {
  try {
    return iina.preferences.get(launchPref) === true;
  } catch (_) {
    return false;
  }
}
function launchState() {
  return {
    on: launchOn,
    managed: ownership.managed,
    busy: pendingLaunch > 0,
    error: launchError,
    notice: '',
  };
}
async function defaultsRun(args) {
  const r = await iina.utils.exec('/usr/bin/defaults', args);
  return { status: r.status, out: String(r.stdout || ''), err: String(r.stderr || '') };
}
async function currentAction() {
  const r = await defaultsRun(['read', ...actionKey]);
  if (!r.status && /^[012]$/.test(r.out.trim())) return Number(r.out);
  if (r.status && /does not exist|not found|不存在/i.test(r.err + r.out)) return null;
  throw Error(tr('无法读取 IINA 启动设置。'));
}
async function setAction(value) {
  const args =
    value === null ? ['delete', ...actionKey] : ['write', ...actionKey, '-int', String(value)];
  if ((await defaultsRun(args)).status) throw Error(tr('无法保存 IINA 启动设置。'));
}
function saveOwnership(next) {
  if (!writeJSON(startupPath, next)) throw Error(tr('无法保存 IINA 启动设置。'));
  ownership = next;
}
function setLaunchPreference(on) {
  iina.preferences.set(launchPref, on);
  iina.preferences.sync();
  launchOn = on;
}
function syncLaunch(on) {
  ++pendingLaunch;
  launchQueue = launchQueue
    .then(async () => {
      launchError = '';
      if (!ownership.managed && !on) return;
      const current = await currentAction();
      if (!on) {
        if (current === 2 && ownership.previous !== 2) await setAction(ownership.previous);
        saveOwnership({ managed: false });
      } else if (ownership.managed && current !== 2) {
        // Respect a subsequent change in IINA's own settings.
        saveOwnership({ managed: false });
        setLaunchPreference(false);
      } else if (!ownership.managed) {
        saveOwnership({ managed: true, previous: current });
        if (current !== 2) await setAction(2);
      }
    })
    .catch((e) => {
      launchError = redact(e.message);
      if (on === launchOn) {
        try {
          setLaunchPreference(!on && ownership.managed);
        } catch (_) {}
      }
    })
    .finally(() => {
      --pendingLaunch;
      post('launch', launchState());
    });
  return launchQueue;
}
function monitorPreferences() {
  if (launchOn || ownership.managed) syncLaunch(launchOn);
  if (typeof setInterval !== 'function') return;
  setInterval(() => {
    const mode = readMode();
    if (mode !== languageMode) setLanguage(mode);
    const setting = launchRequested();
    if (setting !== launchOn) {
      launchOn = setting;
      syncLaunch(setting);
    }
  }, 1500);
}
