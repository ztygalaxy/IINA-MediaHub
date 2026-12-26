// Executed inside the built library.html by tests/carousel.swift.
const assert = (ok, message) => {
  if (!ok || problems.length) throw Error([message, ...problems].join(' '));
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, message, limit = 1800) {
  const start = performance.now();
  while (!check() && performance.now() - start < limit) await wait(25);
  assert(check(), message);
}
const files = Array.from({length: 20}, (_, i) => ({
  path: '/demo/' + i + '.mp4', name: 'Coast ' + i + '.mp4', title: 'Coast ' + i,
  mediaKey: 'movie:' + i, category: 'films', kind: 'films', addedAt: Date.now() - i * 100,
}));
const load = rows => handlers.library({
  items: rows, roots: ['/demo'], categories: [{id:'films', name:'电影'}],
  cinema: {locale:'zh-CN', languageMode:'zh', favorites:[]},
});
const slot = $('feature');
const hero = () => slot.querySelector('.hero');
const index = () => [...slot.querySelectorAll('.dot')].findIndex(b => b.getAttribute('aria-pressed') === 'true');
const requests = () => outbox.filter(m => m.event === 'cinema-art' && m.data.mode === 'wide').map(m => m.data);
function reply(job, color) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">' +
    '<rect width="100%" height="100%" fill="' + color + '"/></svg>';
  handlers['cinema-art']({id: job.id, src: color ? 'data:image/svg+xml,' + encodeURIComponent(svg) : '', source:'wide'});
}
load(files);
await until(() => requests().length > 0, 'initial request');
const start = performance.now();
reply(requests()[0], '#295683');
await until(() => hero().classList.contains('loaded'), 'initial artwork');
assert(index() === 0 && hero()._tint.b > hero()._tint.r, 'initial blue tint');
await until(() => requests().length === 2, 'real six-second interval', 8500);
assert(performance.now() - start >= 5800 && index() === 0, 'keep the slide until the new cover arrives');
assert(requests()[1].path === focusList[1].path, 'only prepare the next cover');
reply(requests()[1], '#99563d');
await until(() => index() === 1 && hero().querySelectorAll('img').length === 2, 'crossfade');
await until(() => hero().querySelectorAll('img').length === 1, 'fade cleanup');
assert(hero()._img.naturalWidth === 640 && hero()._tint.r > hero()._tint.b && requests().length === 2,
  'reuse the cover and update the tint');

// Advance subsequent six-second intervals deterministically. Decoding and paints stay real.
const later = window.setTimeout, clear = window.clearTimeout, timers = new Map();
let id = -1;
window.setTimeout = (fn, ms, ...args) => {
  if (ms !== 6000) return later(fn, ms, ...args);
  timers.set(--id, fn);
  return id;
};
window.clearTimeout = key => { if (!timers.delete(key)) clear(key); };
async function scheduled(expected, label) {
  await wait(20);
  assert(timers.size === Number(expected), label + ' timers=' + timers.size);
}
async function advance() {
  await scheduled(true, 'exactly one active timer');
  const [key, fn] = timers.entries().next().value;
  timers.delete(key);
  fn();
}
const hover = on => slot.dispatchEvent(new MouseEvent(on ? 'mouseenter' : 'mouseleave'));
hover(true);
hover(false);
await advance();
await until(() => requests().length === 3, 'third cover requested');
hover(true);
reply(requests()[2], '#354736');
await scheduled(false, 'hover pauses a pending advance');
assert(index() === 1, 'ignore stale image callback');
slot.querySelector('.previous').click();
assert(index() === 0, 'previous arrow works while paused');
assert(hero().querySelectorAll('img').length === 2, 'preserve the old cover before the next paint');
slot.querySelector('.next').click();
assert(index() === 1, 'next arrow works while paused');
slot.querySelectorAll('.dot')[2].click();
assert(index() === 2, 'dot works while paused');
await scheduled(false, 'no timer while hovering');
await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
assert(hero().querySelectorAll('img').length <= 2, 'rapid navigation must never stack outgoing covers');
hover(false);
await scheduled(true, 'resume after hover');
window.scrollTo(0, 360);
await scheduled(false, 'browsing below the banner');
window.scrollTo(0, 0);
await scheduled(true, 'back at the top');
Object.defineProperty(document, 'hidden', {value:true, configurable:true});
document.dispatchEvent(new Event('visibilitychange'));
await scheduled(false, 'hidden library');
delete document.hidden;
document.dispatchEvent(new Event('visibilitychange'));
await scheduled(true, 'visible library');
window.dispatchEvent(new Event('blur'));
await scheduled(false, 'inactive window');
window.dispatchEvent(new Event('focus'));
await scheduled(true, 'active window');
$('overlay').hidden = false;
await scheduled(false, 'details open');
$('overlay').hidden = true;
$('settings-window').showModal();
await scheduled(false, 'settings open');
$('settings-window').close();
await scheduled(true, 'return from settings');
const waitCard = $('quark-wait');
const opening = { path: files[0].path, id: 'demo', offset: 1935 };
handlers['quark-wait'](opening);
handlers['quark-wait'](false);
await wait(230);
assert(!waitCard.open, 'no flash for a fast open');
handlers['quark-wait'](opening);
await until(() => waitCard.open, 'Quark connecting card');
await scheduled(false, 'pause slide while opening');
assert($('quark-wait-title').textContent === files[0].title &&
  $('quark-wait-detail').textContent.includes('32:15') &&
  $('quark-wait-status').textContent.includes('夸克') &&
  $('quark-wait-art').querySelector('img')?.naturalWidth, 'cached artwork, title and resume time');
handlers['quark-wait']({ ...opening, opening: true });
assert(waitCard.open && $('quark-wait-status').textContent.includes('IINA'), 'handoff keeps the card');
$('quark-wait-close').click();
assert(!waitCard.open && outbox.at(-1).event === 'quark-dismiss-opening' &&
  outbox.at(-1).data.id === opening.id, 'dismiss just this request');
handlers['quark-wait']({ ...opening, opening: true });
await wait(220);
assert(!waitCard.open, 'late handoff cannot reopen the card');
await scheduled(true, 'resume after Quark');
motion.matches = true;
motion.dispatchEvent(new Event('change'));
await scheduled(false, 'reduced motion');
motion.matches = false;
motion.dispatchEvent(new Event('change'));
await advance();
await until(() => requests().length === 4, 'next after resume');
reply(requests()[3], '');
await until(() => requests().length === 5, 'skip unavailable artwork');
assert(index() === 2, 'retain previous cover');
reply(requests()[4], '#4f3f87');
await until(() => index() === 4, 'advance to available artwork');
slot.querySelector('.dot:last-child').click();
await advance();
await until(() => index() === 0, 'wrap to first');
load(files.slice(0, 1));
await scheduled(false, 'single slide');
load([]);
await scheduled(false, 'empty library');
return 'PASS: Quark handoff, 6s interval, artwork, transitions, hover, controls, focus, dialogs, reduced motion, fallback and wrap';
