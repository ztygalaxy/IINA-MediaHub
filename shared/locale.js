function localeFor(mode, system) {
  if (mode === 'zh' || mode === 'en') return mode === 'zh' ? 'zh-CN' : 'en-US';
  return /^zh(?:[-_]|$)/i.test(String(system || '')) ? 'zh-CN' : 'en-US';
}
const english = () => uiLocale === 'en-US';
const tr = (s) => (english() && Object.prototype.hasOwnProperty.call(EN, s) ? EN[s] : s);
function episodeLabel(n) {
  return english() ? 'Episode ' + n : '第 ' + n + ' 集';
}
