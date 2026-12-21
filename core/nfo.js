// Read the movie fields we can display. Never resolve entity declarations,
// linked metadata or remote image URLs from a sidecar.
function nfoText(raw) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return raw.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, (_, key) => {
    if (key[0] !== '#') return entities[key];
    const value = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
  });
}

function parseMovieNFO(xml) {
  if (typeof xml !== 'string' || xml.length > 1048576 || /<!\s*(DOCTYPE|ENTITY)/i.test(xml)) return null;
  const stack = [], fields = {}, genres = [], cast = [];
  let root = false, actor, poster = '';
  const tokens = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<\/?[\w:.-]+(?:\s[^<>]*)?\/?>|[^<]+/gy;
  while (tokens.lastIndex < xml.length) {
    const match = tokens.exec(xml);
    if (!match) return null;
    const part = match[0];
    if (part.startsWith('<?') || part.startsWith('<!--')) continue;
    if (part[0] !== '<' || part.startsWith('<!')) {
      if (!stack.length) {
        if (part.trim()) return null;
      } else {
        const top = stack[stack.length - 1];
        top.text += part[0] === '<' ? part.slice(9, -3) : nfoText(part);
      }
      continue;
    }
    const tag = part.match(/^<\/?([\w:.-]+)/)[1].toLowerCase();
    if (!part.startsWith('</')) {
      if (!stack.length) {
        if (root || tag !== 'movie') return null;
        root = true;
      }
      if (stack.length > 32) return null;
      if (part.endsWith('/>')) continue;
      if (stack.length === 1 && tag === 'actor') actor = {};
      stack.push({ tag, text: '', poster: /\baspect\s*=\s*['"]poster['"]/i.test(part) });
      continue;
    }
    const node = stack.pop();
    if (node?.tag !== tag) return null;
    const text = node.text.trim().slice(0, tag === 'plot' ? 5000 : 300);
    if (stack.length === 2 && stack[1].tag === 'actor' && ['name', 'role'].includes(tag))
      actor[tag] = text;
    if (stack.length !== 1) continue;
    if (tag === 'actor' && actor.name && cast.length < 80) cast.push(actor);
    else if (tag === 'genre' && text && genres.length < 32) genres.push(text);
    else if (tag === 'thumb' && (node.poster || !poster) && safeCoverName(text)) poster = text;
    else if (['title', 'originaltitle', 'plot', 'outline', 'year', 'premiered', 'rating'].includes(tag))
      fields[tag] = text;
  }
  if (!root || stack.length) return null;
  const rating = Number(fields.rating);
  return {
    title: fields.title || fields.originaltitle || '', originalTitle: fields.originaltitle || '',
    overview: fields.plot || fields.outline || '',
    year: (fields.year || fields.premiered || '').match(/^\d{4}/)?.[0] || '',
    rating: rating > 0 && rating <= 10 ? rating : 0, genres, cast, poster,
  };
}

function safeCoverName(name) {
  return typeof name === 'string' && /^[^./\\:\0][^/\\:\0]*\.(?:jpg|jpeg|png)$/i.test(name);
}

function readSidecars(files, paths) {
  if (!files.some(f => f.sourceId)) return;
  const counts = new Map(), entries = new Map();
  const directory = path => path.slice(0, path.lastIndexOf('/') + 1);
  for (const f of files) counts.set(directory(f.path), (counts.get(directory(f.path)) || 0) + 1);
  for (const path of paths) {
    if (/\.(?:nfo|jpeg|jpg|png)$/i.test(path) && !skipPath(path)) entries.set(canonical(path), path);
  }
  for (const f of files) {
    if (!f.sourceId || f.icloud) continue;
    const dir = directory(f.path), stem = f.path.slice(dir.length).replace(/\.[^.]+$/, '');
    const only = counts.get(dir) === 1;
    const find = name => entries.get(canonical(dir + name));
    const file = find(stem + '.nfo') || (only && find('movie.nfo'));
    let record;
    if (file) {
      try {
        record = parseMovieNFO(iina.file.read(file, {}));
      } catch (_) {}
    }
    const covers = [stem + '-poster', stem, ...(only ? ['poster', 'folder'] : [])];
    const candidates = [record?.poster, ...covers.flatMap(base => ['jpg', 'jpeg', 'png'].map(ext => base + '.' + ext))];
    const cover = candidates.filter(safeCoverName).map(find).find(Boolean);
    if (record || cover) f.sidecar = { ...record, poster: cover?.slice(dir.length) || '' };
  }
}
