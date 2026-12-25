(() => {
  // Reject ambiguous names, common camera prefixes, codecs and season tags.
  function identify(leaf) {
    const text = leaf.normalize('NFKC').toUpperCase();
    if (/\bFC2[-_ ]?PPV\b/.test(text)) return '';
    const pattern = /(?:^|[^A-Z0-9])([A-Z]{2,8})([-_ ]?)([0-9]{3,5})(?![A-Z0-9])/g;
    const found = new Set();
    let match;
    while ((match = pattern.exec(text))) {
      if (/^(?:IMG|DSC|MOV|VID|MVI|GOPR|PXL|DCIM|MP|AVC|HEVC|XVID|HDR|UHD|HD|SD|AAC|DVD|CAM|CLIP|EP|PART|CD|DISC|VIDEO|SCREEN|YEAR)$/.test(match[1])) continue;
      const [, prefix, separator, digits] = match;
      if (/^(?:19|20)\d\d$/.test(digits) && separator !== '-') continue;
      if (/^(?:720|1080|2160|4320)$/.test(digits) && separator !== '-') continue;
      found.add(prefix + '-' + digits);
    }
    return found.size === 1 ? [...found][0] : '';
  }
  const text = x => typeof x === 'string' ? x.trim().slice(0, 400) : '';
  const names = (list, name) => Array.isArray(list)
    ? [...new Set(list.map(x => text(name(x))).filter(Boolean))].slice(0, 80) : [];
  const people = list => list.map(name => ({ name, role: '' }));
  const year = date => text(date).match(/^\d{4}/)?.[0] || '';
  function sameCode(value, code) {
    const m = /^([A-Z]{2,8})[-_]?(\d{3,5})$/i.exec(text(value));
    return !!m && m[1].toUpperCase() + '-' + m[2] === code;
  }
  const base = '/videos/vod/movies/detail/-/';
  function matchesEdition(code, entry, m) {
    // Only compare IDs the service actually returned. A numeric studio prefix
    // and five-digit zero padding are common in content IDs.
    const cid = entry.content_id;
    if (m?.content_id !== cid) return false;
    const parts = /^(?:(?:h_)?\d+)?([a-z]{2,8})[-_]?(\d{3,5})$/i.exec(cid);
    const [series, number] = code.split('-');
    if (!parts || parts[1].toUpperCase() !== series ||
        (parts[2] !== number && parts[2] !== number.padStart(5, '0'))) return false;
    const cover = text(m.jacket_full_url) || text(m.jacket_thumb_url);
    const path = '/' + cid + '/' + cid;
    if (!/^https:\/\/(?:pics\.dmm\.(?:co\.jp|com)|awsimgsrc\.dmm\.co\.jp)\/[a-z0-9/_.-]+$/i.test(cover) ||
        !(cover.endsWith(path + 'pl.jpg') || cover.endsWith(path + 'ps.jpg'))) return false;
    const jacket = entry.images?.jacket_image;
    const images = [jacket?.large, jacket?.large2].map(text).filter(Boolean);
    if (images.length && !images.includes(cover)) return false;
    if (entry.maker_id != null && m.maker_id !== entry.maker_id) return false;
    const maker = text(entry.maker?.name), studio = text(m.maker_name_en);
    if (maker && studio && maker.toLowerCase() !== studio.toLowerCase()) return false;
    return !entry.release_date || !m.release_date || entry.release_date === m.release_date;
  }
  async function details(code, entry, get) {
    const cid = text(entry?.content_id);
    if (!/^[a-z0-9_-]{3,64}$/i.test(cid) || (entry.dvd_id && !sameCode(entry.dvd_id, code))) return null;
    const m = await get('r18.dev', base + 'combined=' + cid + '/json');
    // A digital release may have a null DVD ID. Both responses must point to
    // the same exact edition. Never pad a search ID or ignore a conflicting ID.
    if (m && (m.dvd_id == null || m.dvd_id === '')) return matchesEdition(code, entry, m) ? m : null;
    if (!sameCode(m?.dvd_id, code) || (m.content_id && m.content_id !== cid)) return null;
    return m;
  }
  async function fallbackDetails(code, get) {
    // Only use verified series formats. Padding arbitrary digit widths can alias different IDs.
    const match = /^NHDTC-(\d{3})$/.exec(code);
    if (!match) return null;
    const cid = '1nhdtc00' + match[1];
    const m = await get('r18.dev', base + 'combined=' + cid + '/json');
    // Some Natural High records have a null DVD ID. Require the maker and exact jacket path too.
    if (m?.content_id !== cid || m.maker_id !== 40001 ||
        (m.dvd_id !== null && !sameCode(m.dvd_id, code)) ||
        m.jacket_full_url !== 'https://pics.dmm.co.jp/digital/video/' + cid + '/' + cid + 'pl.jpg') return null;
    return m;
  }
  async function lookup(code, get) {
    if (!/^[A-Z]{2,8}-\d{3,5}$/.test(code)) return null;
    const entry = await get('r18.dev', base + 'dvd_id=' + code + '/json');
    const m = entry === null ? await fallbackDetails(code, get) : await details(code, entry, get);
    if (!m) return null;
    return {
      title: text(m.title_ja) || text(m.title_en) || text(m.title_en_uncensored),
      originalTitle: text(m.title_en), year: year(m.release_date),
      cast: people(names(m.actresses, p => p?.name_kanji || p?.name_romaji || p?.name_kana)),
      genres: names(m.categories, g => g?.name_ja || g?.name_en),
      cover: text(m.jacket_full_url) || text(m.jacket_thumb_url),
    };
  }
  return { identify, lookup };
})()
