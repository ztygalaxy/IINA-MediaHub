let uiLocale = 'zh-CN';
function countLabel(n, unit, zh) {
  return english() ? n + ' ' + unit + (n === 1 ? '' : 's') : n + zh;
}
function episodesLabel(n) {
  return countLabel(n, 'episode', ' 集');
}
function resumeLabel(w, episode = '') {
  const time = niceTime(w.duration - w.position);
  return [episode, english() ? time + ' left' : '剩余 ' + time].filter(Boolean).join(' · ');
}
// Capture authored labels once, before loading any user data. Never translate
// the contents of edit fields, paths, custom categories or TMDB responses.
function collectLabels() {
  const labels = [],
    known = (s) => Object.prototype.hasOwnProperty.call(EN, s);
  const text = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    const original = node.data;
    if (node.parentElement?.tagName === 'SCRIPT') continue;
    const s = known(original) ? original : original.trim().replace(/\s+/g, ' ');
    if (known(s))
      labels.push(() => {
        node.data = english() ? tr(s) : original;
      });
  }
  for (const el of document.querySelectorAll('[title],[aria-label],[placeholder]')) {
    for (const key of ['title', 'aria-label', 'placeholder']) {
      const s = el.getAttribute(key);
      if (s && known(s)) labels.push(() => el.setAttribute(key, tr(s)));
    }
  }
  return labels;
}
// The web view only knows whether a key exists. Never use the mask as input.
const savedKeyMask = '*'.repeat(20);
function syncKeyField() {
  const input = $('token'),
    draft = input.value.trim();
  input.placeholder = hasKey ? savedKeyMask : tr('TMDB API 密钥');
  input.classList.toggle('has-saved-key', hasKey);
  input.setAttribute('aria-describedby', 'key-state');
  $('save-token').disabled = !draft || /^\*+$/.test(draft) || draft.length > 512;
  $('erase-token').disabled = !hasKey;
}
function setUILanguage(p) {
  if (!p || !p.locale) return;
  $('language-mode').value = p.languageMode || 'auto';
  if (p.locale === uiLocale) return;
  uiLocale = p.locale;
  document.documentElement.lang = uiLocale;
  document.title = 'IINA-MediaHub';
  for (const update of uiLabels) update();
  syncKeyField();
  renderQuark();
  $('toggle-report').textContent = tr($('report').hidden ? '查看日志' : '隐藏日志');
  $('frame-note').textContent = '';
  $('clear-frames').cancelConfirm();
  seasonDetails = {};
  currentSeasonRequest = '';
  refreshDetailOnNextLibrary = !!openedPath;
  pendingArt.clear();
  waitingArt.clear();
  artCache.clear();
}
