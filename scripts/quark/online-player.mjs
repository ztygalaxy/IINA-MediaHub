// Local, short-lived web playback. A separate endpoint keeps WebDAV's byte
// ranges tied to the original file. Signed addresses never reach the player.
import { randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
const sessions = new Map();
const ttl = 20 * 60 * 1000;
function prune() {
  for (const [token, p] of sessions) if (p.until < Date.now()) sessions.delete(token);
}
setInterval(prune, 60000).unref();
const refuse = () => {
  throw Object.assign(new Error('unavailable'), { status: 502 });
};
const quality = ['low', 'normal', 'high', 'super', '2k', '4k', '8k'];
function resolution(v) {
  const width = Number(v.video_info.width),
    height = Number(v.video_info.height);
  const valid = (n) => Number.isInteger(n) && n > 0 && n < 100000;
  if (valid(width) && valid(height)) return width + ' × ' + height;
  if (valid(height)) return height + 'p';
  if (quality.includes(v.resolution)) {
    return ['流畅', '标清', '高清', '超清', '2K', '4K', '8K'][quality.indexOf(v.resolution)];
  }
  return '';
}
function isMedia(url) {
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.port &&
    !url.hash &&
    /^[a-z0-9.-]+\.(?:drive|pds)\.quark\.cn$/i.test(url.hostname)
  );
}
function checked(raw, base) {
  const u = new URL(raw, base);
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (!isMedia(u)) refuse();
  return u;
}
async function get(ctx, url, range, signal) {
  let u = checked(url);
  for (let i = 0; i < 5; i++) {
    const r = await ctx.query(u, { range, signal, stream: true });
    if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location) {
      r.destroy();
      u = checked(r.headers.location, u);
      continue;
    }
    if (![200, 206, 416].includes(r.statusCode)) {
      r.destroy();
      refuse();
    }
    return [r, u];
  }
  refuse();
}
function asset(ctx, raw, base, type) {
  const u = checked(raw, base);
  if (ctx.files.size > 40000) refuse();
  const ext =
    type || (u.pathname.match(/\.(mp4|m4s|m3u8|ts|aac|vtt|webvtt|m4a)$/i)?.[1] || 'ts').toLowerCase();
  const local = ctx.files.size + '.' + ext;
  ctx.files.set(local, { url: u, playlist: ext === 'm3u8' });
  return local;
}
async function manifest(ctx, r, u) {
  const chunks = [];
  let size = 0;
  for await (const chunk of r) {
    size += chunk.length;
    if (size > 6 * 1024 * 1024) refuse();
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks)
    .toString('utf8')
    .replace(/^\uFEFF/, '');
  if (!text.startsWith('#EXTM3U') || text.includes('\x00')) refuse();
  let next = false;
  const lines = [];
  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    if (!line) continue;
    if (!line.startsWith('#')) {
      lines.push(asset(ctx, line, u, next ? 'm3u8' : null));
      next = false;
      continue;
    }
    if (!line.startsWith('#EXT')) continue;
    if (/^#EXT-X-(?:SESSION-DATA|CONTENT-STEERING|DEFINE|DATERANGE)/.test(line)) continue;
    if (line.startsWith('#EXT-X-STREAM-INF:')) next = true;
    if (/URI\s*=/i.test(line)) {
      const type = /^#EXT-X-(?:MEDIA:|I-FRAME-STREAM-INF:|RENDITION-REPORT:)/.test(line)
        ? 'm3u8'
        : /^#EXT-X-(?:KEY|SESSION-KEY):/.test(line)
          ? 'key'
          : line.startsWith('#EXT-X-MAP:')
            ? 'mp4'
            : null;
      const local = line.replace(/\bURI="([^"]+)"/g, (_, url) => 'URI="' + asset(ctx, url, u, type) + '"');
      if (/URI\s*=/i.test(local.replace(/\bURI="\d+\.[a-z0-9]+"/g, ''))) refuse();
      line = local;
    }
    if (/(?:https?:|file:|data:|\/\/)/i.test(line)) refuse();
    lines.push(line);
  }
  if (lines.length < 3 || !ctx.files.size) refuse();
  return Buffer.from(lines.join('\n') + '\n');
}
export async function issue(options, query, signal) {
  const usable = options
    .filter((v) => v.trans_status === 'success' && v.video_info?.url)
    .sort(
      (a, b) =>
        quality.indexOf(b.resolution) - quality.indexOf(a.resolution) ||
        Number(b.video_info.width || 0) - Number(a.video_info.width || 0),
    );
  for (const v of usable) {
    if (signal.aborted) refuse();
    try {
      const ctx = { query, files: new Map(), until: Date.now() + ttl, resolution: resolution(v) };
      const u = checked(v.video_info.url);
      const [res, last] = await get(ctx, u, 'bytes=0-1023', signal);
      const mime = (res.headers['content-type'] || '').toLowerCase();
      const fmt = v.video_info.format || v.video_info.file_format || '';
      const playlist = /mpegurl/.test(mime) || /m3u8|hls/i.test(fmt);
      let ext;
      if (playlist) {
        let r = res,
          base = last;
        if (r.statusCode !== 200) {
          r.destroy();
          [r, base] = await get(ctx, u, null, signal);
        }
        const body = await manifest(ctx, r, base);
        ext = 'm3u8';
        ctx.files.set('video.m3u8', { body });
      } else {
        if (
          res.statusCode !== 206 ||
          !/^bytes 0-\d+\/\d+$/.test(res.headers['content-range'] || '') ||
          /html|json/.test(mime)
        ) {
          res.destroy();
          continue;
        }
        const chunks = [];
        let bytes = 0;
        for await (const b of res) {
          bytes += b.length;
          if (bytes > 1024) refuse();
          chunks.push(b);
        }
        if (!bytes) continue;
        if (Buffer.concat(chunks).subarray(0, 7).toString() === '#EXTM3U') {
          const [r, base] = await get(ctx, u, null, signal);
          ctx.files.set('video.m3u8', { body: await manifest(ctx, r, base) });
          ext = 'm3u8';
        } else {
          ext = 'mp4';
          ctx.files.set('video.mp4', { url: u });
        }
      }
      prune();
      if (sessions.size >= 12) {
        const [oldest] = [...sessions].sort((a, b) => a[1].until - b[1].until)[0];
        sessions.delete(oldest);
      }
      const id = randomBytes(16).toString('hex');
      sessions.set(id, ctx);
      return { streamToken: id + '.' + ext };
    } catch {
      continue;
    }
  }
  refuse();
}
export async function serve(req, res, signal, playback) {
  const match = /^\/([a-f0-9]{32})\/((?:video|[0-9]+)\.[a-z0-9]+)(\/keepalive)?$/.exec(req.url);
  const ctx = match && sessions.get(match[1]);
  const entry = ctx && ctx.files.get(match[2]);
  const range = req.headers.range;
  if (
    !entry ||
    ctx.until < Date.now() ||
    !['GET', 'HEAD'].includes(req.method) ||
    (match[3] && (req.method !== 'GET' || range || !match[2].startsWith('video.'))) ||
    (range && !/^bytes=(?:\d{1,20}-\d{0,20}|-\d{1,20})$/.test(range))
  )
    return res.writeHead(404).end();
  ctx.until = Date.now() + ttl;
  if (match[3]) return res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
  // Announce only a player's GET of the chosen media, never the DAV probe
  // or a late segment request from the preceding video.
  function announce() {
    if (req.method === 'GET' && match[2].startsWith('video.')) playback('transcoded ' + ctx.resolution);
  }
  if (entry.playlist && !entry.body) {
    const [r, u] = await get(ctx, entry.url, null, signal);
    entry.body = await manifest(ctx, r, u);
  }
  if (entry.body) {
    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Content-Length': entry.body.length,
    });
    announce();
    return res.end(req.method === 'HEAD' ? undefined : entry.body);
  }
  const [r] = await get(ctx, entry.url, range, signal);
  const headers = { 'Accept-Ranges': 'bytes' };
  for (const name of ['content-type', 'content-length', 'content-range'])
    if (r.headers[name]) headers[name] = r.headers[name];
  res.writeHead(r.statusCode, headers);
  if (req.method === 'HEAD') {
    r.destroy();
    return res.end();
  }
  if (r.statusCode === 200 || r.statusCode === 206) announce();
  await pipeline(r, res);
}
