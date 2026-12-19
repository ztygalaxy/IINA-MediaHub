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
iina.onMessage('card', display);
iina.onMessage('dismiss', () => node('wrap').classList.remove('in'));
const ready = () => iina.postMessage('cinema-ready', {});
ready();
setTimeout(ready, 130);
