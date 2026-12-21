let castSequence = 0,
  castObserver,
  castSize;
function releaseCast() {
  castObserver?.disconnect();
  castSize?.disconnect();
  castObserver = castSize = null;
}
function requestDetailCast(f, dialog, season = null) {
  const row = dialog?.querySelector('.detail-cast'),
    m = meta[f.mediaKey];
  if (!row) return;
  const key = JSON.stringify([f.path, m?.type, m?.id, season, uiLocale]);
  if (row._key === key) return;
  releaseCast();
  row._key = key;
  row._request = ++castSequence;
  row._season = season;
  row.hidden = true;
  row.replaceChildren();
  if (m?.type === 'source') return renderCastPeople(row, { people: m.cast || [] });
  if (!m?.id || !['tv', 'movie'].includes(m.type)) return;
  send('detail-cast', { request: row._request, path: f.path, season });
}
function renderCastPeople(row, d) {
  releaseCast();
  row.hidden = !d.people.length;
  row.replaceChildren();
  if (row.hidden) return;
  const list = el('ul', 'cast-track');
  list.setAttribute('aria-label', tr('主演'));
  const step = (dir) =>
    list.scrollBy({
      left: dir * list.clientWidth * 0.78,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  const left = action(tr('向左浏览主演'), () => step(-1), 'cast-prev', 'prev');
  const right = action(tr('向右浏览主演'), () => step(1), 'cast-next', 'next');
  left.hidden = right.hidden = true;
  const edges = () => {
    left.hidden = list.scrollLeft < 2;
    right.hidden = list.scrollLeft + list.clientWidth >= list.scrollWidth - 2;
    list.tabIndex = left.hidden && right.hidden ? -1 : 0;
  };
  list.addEventListener('scroll', edges, { passive: true });
  list.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    step(e.key === 'ArrowLeft' ? -1 : 1);
  });
  row.append(list, left, right);
  const photo = (index) =>
    send('detail-cast', { request: d.request, path: d.path, season: d.season, index });
  if (typeof IntersectionObserver !== 'undefined')
    castObserver = new IntersectionObserver(
      (entries, observer) => {
        for (const e of entries)
          if (e.isIntersecting && e.target.isConnected) {
            observer.unobserve(e.target);
            photo(e.target._index);
          }
      },
      { root: list, rootMargin: '0px 80px' },
    );
  d.people.forEach(({ name, role, portrait }, index) => {
    const person = el('li', 'cast-person'),
      face = el('span', 'cast-portrait', Array.from(name)[0] || '');
    face.setAttribute('aria-hidden', 'true');
    const copy = el('span', 'cast-caption');
    copy.append(el('b', '', name));
    if (role) copy.append(el('span', '', role));
    person.title = role ? name + ' · ' + role : name;
    person.append(face, copy);
    list.append(person);
    if (portrait) {
      face._index = index;
      if (castObserver) castObserver.observe(face);
      else photo(index);
    }
  });
  if (typeof ResizeObserver !== 'undefined') {
    castSize = new ResizeObserver(edges);
    castSize.observe(list);
  }
  requestAnimationFrame(edges);
}
function showDetailCast(d) {
  const row = $('overlay').querySelector('.detail-cast');
  if (
    !row ||
    !d ||
    row._request !== d.request ||
    openedPath !== d.path ||
    d.locale !== uiLocale ||
    row._season !== d.season
  )
    return;
  const f = items.find((x) => x.path === openedPath);
  if (!f || meta[f.mediaKey]?.id !== d.id) return;
  if (Array.isArray(d.people)) return renderCastPeople(row, d);
  if (!Number.isInteger(d.index) || !/^data:image\/(?:png|jpeg);base64,/.test(d.src || '')) return;
  const slot = row.querySelector('.cast-track')?.children[d.index]?.querySelector('.cast-portrait');
  if (!slot) return;
  const img = new Image();
  img.alt = '';
  img.draggable = false;
  img.onload = () => {
    if (slot.isConnected) slot.replaceChildren(img);
  };
  img.src = d.src;
}
