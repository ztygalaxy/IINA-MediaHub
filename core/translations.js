const ALTERNATE_ZH = 'zh-TW';
function hasHan(s) {
  return /[\u3400-\u9fff\uf900-\ufaff]/.test(String(s || ''));
}
function localizedName(s) {
  if (english()) return !!String(s || '').trim() && !/^Episode\s*\d+$/i.test(String(s).trim());
  return hasHan(s) && !/^第\s*\d+\s*[集话話]$/.test(String(s).trim());
}
function preferChinese(value, other, test = hasHan) {
  return test(value) ? value : test(other) ? other : value || other || '';
}
async function chineseRecord(type, row) {
  if (english()) return { ...row };
  const field = type === 'tv' ? 'name' : 'title';
  const result = { ...row };
  if (!Number.isSafeInteger(Number(row.id)) || !row.id) return result;
  if (!hasHan(result[field]) || !hasHan(result.overview) || !result.poster_path) {
    try {
      const extra = await byId(type, row.id, '', { append_to_response: 'translations' });
      const translations = ((extra.translations && extra.translations.translations) || []).filter(
        (r) => r.iso_639_1 === 'zh' && r.data,
      );
      const rank = (r) => ({ CN: 1, SG: 2, TW: 3, HK: 4, MO: 5 })[r.iso_3166_1] || 6;
      translations.sort((a, b) => rank(a) - rank(b));
      for (const r of [extra, ...translations.map((t) => t.data)]) {
        result[field] = preferChinese(result[field], r[field]);
        result.overview = preferChinese(result.overview, r.overview);
      }
      result.poster_path = result.poster_path || extra.poster_path;
    } catch (_) {
      log(tr('未能补全中文资料，已保留现有内容。'));
    }
  }
  return result;
}
async function chineseSearch(type, query, year) {
  const epoch = languageEpoch;
  const groups = [await searchTMDB(type, query, year, uiLocale)];
  assertLocale(epoch);
  if (year && type === 'movie' && !bestResult(groups[0], query, year))
    groups.push(await searchTMDB(type, query, '', uiLocale));
  assertLocale(epoch);
  let rows = uniqueResults(groups);
  if (!english() && !bestResult(rows, query, year)) {
    try {
      groups.push(await searchTMDB(type, query, '', ALTERNATE_ZH));
      rows = uniqueResults(groups);
    } catch (err) {
      if (!rows.length) throw err;
    }
  }
  return rows;
}

// Do not choose a winner by popularity. Use a complete local season as evidence
// only when exactly one of the tied, exact title matches fits the episode counts.
function localSeasonSize(f, s) {
  const numbers = new Set(
    items
      .filter((x) => x.mediaKey === f.mediaKey && x.seasonNumber === s && x.episodeNumber > 0)
      .map((x) => x.episodeNumber),
  );
  return numbers.size && numbers.size <= 999 && Math.max(...numbers) === numbers.size ? numbers.size : 0;
}
async function resolveTVTie(rows, query, f) {
  const name = comparable(query);
  const tied = rows.filter((r) => name && sameTitle(r, query) && scoreCandidate(r, query, f.year) >= 94);
  if (tied.length < 2 || tied.length > 5) return null;
  const seasons = [
    ...new Set(
      items.filter((x) => x.mediaKey === f.mediaKey && x.seasonNumber > 0).map((x) => x.seasonNumber),
    ),
  ];
  const evidence = seasons.map((s) => [s, localSeasonSize(f, s)]).filter((pair) => pair[1] >= 6);
  if (!evidence.length) return null;
  const choices = [];
  for (const r of tied) {
    if (!Number.isSafeInteger(r.id) || r.id < 1) return null;
    const d = await byId('tv', r.id);
    if (!d || d.id !== r.id || !Array.isArray(d.seasons)) return null;
    if (
      evidence.every(([s, count]) =>
        d.seasons.some((row) => row.season_number === s && row.episode_count === count),
      )
    )
      choices.push(d);
  }
  return choices.length === 1 ? choices[0] : null;
}

// Map double-length broadcasts to separate local parts only when the number
// of long broadcasts accounts for the entire difference in a contiguous season.
function numberedBroadcasts(source, count) {
  if (!Number.isInteger(count) || count <= source.length || source.length < 6) return source;
  const list = source.slice().sort((a, b) => a.episode_number - b.episode_number);
  if (!list.every((e, i) => e.episode_number === i + 1 && e.runtime > 0)) return source;
  const minutes = list.map((e) => e.runtime).sort((a, b) => a - b),
    normal = minutes[Math.floor(minutes.length / 2)];
  const double = (e) => e.runtime >= normal * 1.8 && e.runtime <= normal * 2.2;
  if (normal < 10 || list.filter(double).length !== count - list.length) return source;
  const mapped = [];
  for (const entry of list) {
    if (!double(entry))
      mapped.push({ ...entry, originalNumber: entry.episode_number, episode_number: mapped.length + 1 });
    else
      for (const part of ['上', '下'])
        mapped.push({
          ...entry,
          originalNumber: entry.episode_number,
          episode_number: mapped.length + 1,
          name:
            (localizedName(entry.name) ? entry.name : episodeLabel(entry.episode_number)) +
            (english() ? ' (Part ' + (part === '上' ? 1 : 2) + ')' : '（' + part + '）'),
        });
  }
  return mapped;
}

// Resolve equal movie titles during an explicit lookup only. Read small MP4
// atom headers and skip media payloads. Do not read iCloud placeholders.
function mp4Minutes(f) {
  if (f.icloud || isQuark(f.path) || !/[.](mp4|m4v|mov)$/i.test(f.path)) return null;
  let h;
  try {
    h = iina.file.handle(f.path, 'read');
    h.seekToEnd();
    const size = Number(h.offset());
    if (!Number.isSafeInteger(size) || size < 48) return null;
    const uint = (buf, pos, len) => {
      let v = 0;
      for (let n = 0; n < len; n++) v = v * 256 + buf[pos + n];
      return v;
    };
    let p = 0,
      end = size,
      inside = false;
    for (let n = 0; n < 48 && p + 8 <= end; n++) {
      h.seekTo(p);
      const a = h.read(8);
      if (!a || a.length < 8) return null;
      const type = String.fromCharCode(a[4], a[5], a[6], a[7]);
      let len = uint(a, 0, 4),
        head = 8;
      if (len === 1) {
        len = uint(h.read(8), 0, 8);
        head = 16;
      }
      if (!Number.isSafeInteger(len) || len < head || len > end - p) return null;
      if (type === 'moov' && !inside) {
        inside = true;
        end = p + len;
        p += head;
        continue;
      }
      if (inside && type === 'mvhd') {
        const b = h.read(Math.min(len - head, 32)),
          i = b[0] === 1 ? 20 : 12;
        const sc = uint(b, i, 4),
          dur = uint(b, i + 4, b[0] === 1 ? 8 : 4);
        const mins = dur / sc / 60;
        return mins >= 10 && mins <= 600 ? mins : null;
      }
      p += len;
    }
  } catch (_) {
  } finally {
    if (h)
      try {
        h.close();
      } catch (_) {}
  }
  return null;
}
async function resolveMovieTie(rows, query, f) {
  const q = comparable(query);
  const tied = rows.filter((r) => q && sameTitle(r, query) && scoreCandidate(r, query, f.year) >= 94);
  if (tied.length < 2 || tied.length > 5) return null;
  const mins = f.duration > 0 ? f.duration / 60 : mp4Minutes(f);
  if (!mins) return null;
  const choices = [];
  for (const r of tied) {
    if (!Number.isSafeInteger(r.id) || r.id < 1) return null;
    const d = await byId('movie', r.id);
    if (!d || d.id !== r.id || !(d.runtime > 0)) return null;
    choices.push({ d, delta: Math.abs(d.runtime - mins) });
  }
  choices.sort((a, b) => a.delta - b.delta);
  return choices[0].delta <= 2 && choices[1].delta >= 6 ? choices[0].d : null;
}
