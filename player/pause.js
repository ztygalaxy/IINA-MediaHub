const node = (id) => document.getElementById(id);
function portrait(parent, { photo, name, role }) {
  const person = document.createElement('div'),
    face = document.createElement('span'),
    label = document.createElement('div');
  person.className = 'person';
  face.className = 'face';
  face.textContent = Array.from(name || '?')[0];
  if (
    /^(?:data:image\/(?:jpeg|png);base64,|https:\/\/image\.tmdb\.org\/t\/p\/w185\/[\w-]+\.(?:png|jpe?g)$)/i.test(
      photo,
    )
  ) {
    const img = new Image();
    img.alt = '';
    img.onload = () => face.replaceWith(img);
    img.src = photo;
  }
  const who = document.createElement('b');
  who.textContent = name;
  label.append(who);
  if (role) {
    const part = document.createElement('small');
    part.textContent = role;
    label.append(part);
  }
  person.append(face, label);
  parent.append(person);
}
function display(data) {
  const d = typeof data.p === 'string' ? JSON.parse(data.p) : data;
  const en = d.locale === 'en-US';
  document.documentElement.lang = d.locale || 'zh-CN';
  const poster = node('poster');
  poster.hidden = !d.poster;
  if (d.poster) poster.src = d.poster;
  else poster.removeAttribute('src');
  node('eyebrow').textContent = en ? 'NOW WATCHING' : '正在观看';
  node('title').textContent = d.title || '';
  const code = d.episode != null ? 'S' + (d.season ?? 1) + ':E' + d.episode : '';
  node('episode').textContent = [code, d.episodeTitle ? '“' + d.episodeTitle + '”' : '']
    .filter(Boolean)
    .join('  ');
  const line = node('meta');
  line.replaceChildren();
  function add(value, cls = '') {
    if (!value) return;
    const span = document.createElement('span');
    span.textContent = value;
    span.className = cls;
    line.append(span);
  }
  add(d.year);
  if (typeof d.quarkTranscoded === 'boolean') {
    const mode = d.quarkTranscoded ? (en ? 'Transcoded' : '在线转码') : (en ? 'Original' : '原画');
    add((en ? 'Quark · ' : '夸克 · ') + mode);
  }
  if (Number(d.rating) > 0) add('★ ' + Number(d.rating).toFixed(1), 'rating');
  if (d.duration > 0) {
    const mins = Math.round(d.duration / 60),
      h = Math.floor(mins / 60);
    add(
      [h ? h + (en ? ' hr' : ' 小时') : '', mins % 60 ? (mins % 60) + (en ? ' min' : ' 分钟') : '']
        .filter(Boolean)
        .join(' '),
    );
  }
  node('overview').textContent = d.overview || '';
  const cast = node('cast');
  cast.replaceChildren();
  for (const person of d.cast || []) portrait(cast, person);
  node('wrap').classList.add('in');
}
let nextId = null;
function countdown({ id, seconds }) {
  if (id !== nextId) return;
  node('seconds').textContent = seconds;
  node('arc').style.strokeDashoffset = (10 - seconds) * 10;
}
function endCountdown() {
  nextId = null;
  node('up-next').hidden = true;
  node('next-shot').removeAttribute('src');
}
iina.onMessage('up-next', ({ p }) => {
  const data = JSON.parse(p), en = data.locale === 'en-US';
  document.documentElement.lang = data.locale;
  node('wrap').classList.remove('in');
  nextId = data.id;
  node('next-label').textContent = en ? 'Up Next' : '下一集';
  node('next-show').textContent = data.title;
  node('next-code').textContent = data.code;
  node('next-title').textContent = data.episode;
  const shot = node('next-shot');
  shot.hidden = !/^data:image\/(jpeg|png);base64,/.test(data.image);
  if (!shot.hidden) shot.src = data.image;
  for (const [action, label] of [['play', en ? 'Play Now' : '立即播放'], ['cancel', en ? 'Cancel' : '取消']]) {
    const b = node('next-' + action);
    b.querySelector('span').textContent = label;
    b.setAttribute('aria-label', label);
    b.onclick = () => iina.postMessage('next-action', { id: data.id, action });
  }
  countdown(data);
  node('up-next').hidden = false;
});
iina.onMessage('countdown', countdown);
iina.onMessage('end-countdown', endCountdown);
iina.onMessage('card', (data) => {
  endCountdown();
  display(data);
});
iina.onMessage('dismiss', () => node('wrap').classList.remove('in'));
const ready = () => iina.postMessage('cinema-ready', {});
ready();
setTimeout(ready, 130);
