// Ephemeral personal Quark session. Only the phone owner can grant it.
// No inherited session, background renewal, disk store, or third-party endpoints.
import { request } from 'node:https';
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
const pan = 'https://pan.quark.cn';
const uop = 'https://uop.quark.cn/cas/ajax/';
const api = 'https://drive-pc.quark.cn/1/clouddrive/';
const apiHosts = new Set(['pan.quark.cn', 'uop.quark.cn', 'drive-pc.quark.cn']);
const jar = new Map();
const videos = /\.(?:m[k4]v|mp4|mov|avi|webm|wmv|flv|mpeg|mpg|ts|m2ts|mts|vob|3gp|ogv)$/i;
const seenLinks = new Map();
export function clear() {
  jar.clear();
  seenLinks.clear();
}
const fail = (status = 502) => Object.assign(new Error('unavailable'), { status });
function storeSession(u, lines) {
  for (const line of lines || []) {
    const [pair, ...flags] = line.split(';');
    const eq = pair.indexOf('=');
    if (eq < 1) continue;
    const name = pair.slice(0, eq);
    const vals = new Map(
      flags.map((s) => {
        const [k, ...v] = s.trim().split('=');
        return [k.toLowerCase(), v.join('=')];
      }),
    );
    const hostOnly = !vals.has('domain');
    const domain = hostOnly ? u.hostname : vals.get('domain').toLowerCase().replace(/^\./, '');
    if (domain !== 'quark.cn' && domain !== u.hostname) continue;
    let path = vals.get('path') || u.pathname.slice(0, u.pathname.lastIndexOf('/')) || '/';
    const key = domain + ' ' + path + ' ' + name;
    const exp = vals.has('max-age')
      ? Date.now() + 1000 * Number(vals.get('max-age'))
      : Date.parse(vals.get('expires'));
    if (exp <= Date.now() || eq === pair.length - 1) {
      jar.delete(key);
      continue;
    }
    jar.set(key, { pair, domain, hostOnly, path, exp });
  }
}
function forSession(u) {
  const result = [];
  for (const [key, c] of jar) {
    if (c.exp <= Date.now()) {
      jar.delete(key);
      continue;
    }
    if (c.domain !== u.hostname && (c.hostOnly || !u.hostname.endsWith('.' + c.domain))) continue;
    if (c.path === u.pathname || u.pathname.startsWith(c.path.endsWith('/') ? c.path : c.path + '/'))
      result.push(c);
  }
  return result
    .sort((a, b) => b.path.length - a.path.length)
    .map((x) => x.pair)
    .join('; ');
}
function allowed(u, stream) {
  return (
    u.protocol === 'https:' &&
    !u.port &&
    !u.username &&
    !u.password &&
    !u.hash &&
    (stream ? /^(?:[a-zA-Z0-9-]+\.)+quark\.cn$/.test(u.hostname) : apiHosts.has(u.hostname))
  );
}
function query(u, { json, stream = false, range, signal } = {}) {
  if (!allowed(u, stream)) throw fail(403);
  const headers = {
    Origin: pan,
    Referer: pan + '/',
    'User-Agent':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    'Accept-Encoding': 'identity',
    Accept: stream ? '*/*' : 'application/json, text/plain, */*',
  };
  if (range) headers.Range = range;
  const session = forSession(u);
  if (session) headers.Cookie = session;
  const body = json ? JSON.stringify(json) : null;
  if (body) {
    if (
      u.origin !== 'https://drive-pc.quark.cn' ||
      !['/1/clouddrive/file/download', '/1/clouddrive/file/v2/play'].includes(u.pathname)
    )
      throw fail(403);
    headers['Content-Type'] = 'application/json;charset=UTF-8';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const r = request(
      u,
      { headers, method: body ? 'POST' : 'GET', signal, rejectUnauthorized: true },
      (res) => {
        if (!stream) storeSession(u, res.headers['set-cookie']);
        res.on('error', () => {});
        resolve(res);
      },
    );
    r.setTimeout(stream ? 14000 : 9000, () => r.destroy(fail()));
    r.on('error', () => reject(fail()));
    r.end(body);
  });
}
function code(x) {
  return Number.isSafeInteger(Number(x)) ? Number(x) : -1;
}
async function jsonAt(url, params, body) {
  const u = new URL(url);
  u.search = new URLSearchParams(params);
  const r = await query(u, { json: body, signal: AbortSignal.timeout(11000) });
  const chunks = [];
  let size = 0;
  for await (const chunk of r) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw fail();
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    data = null;
  }
  if (!data || r.statusCode !== 200) {
    throw Object.assign(fail([401, 403].includes(r.statusCode) ? 403 : 502), {
      quarkCode: code(data?.code ?? data?.errno),
    });
  }
  return data;
}
async function drive(method, params, body) {
  if (!['file/sort', 'file/v2/play', 'file/download', 'task'].includes(method)) throw fail(403);
  const result = await jsonAt(api + method, { pr: 'ucpro', fr: 'pc', uc_param_str: '', ...params }, body);
  if (code(result.code) !== 0 || ![0, 200].includes(code(result.status ?? 0))) {
    throw Object.assign(fail([401, 403].includes(code(result.status)) ? 403 : 502), {
      quarkCode: code(result.code),
    });
  }
  return result;
}
export async function login(send) {
  clear();
  const args = { client_id: '532', v: '1.2', request_id: randomBytes(16).toString('hex') };
  const qr = await jsonAt(uop + 'getTokenForQrcodeLogin', args);
  const token = qr.data?.members?.token;
  if (qr.status !== 2000000 || !token) throw fail();
  send(
    'qr https://su.quark.cn/4_eMHBJ?token=' +
      encodeURIComponent(token) +
      '&client_id=532&ssb=weblogin&uc_param_str=&uc_biz_str=S%3Acustom%7COPT%3ASAREA%400%7COPT%3AIMMERSIVE%401%7COPT%3ABACK_BTN_STYLE%400',
  );
  const start = Date.now();
  let scanned = false,
    transient = 0;
  while (Date.now() - start < 120000) {
    await wait(1800);
    let j;
    try {
      j = await jsonAt(uop + 'getServiceTicketByQrcodeToken', { ...args, token });
      transient = 0;
    } catch (e) {
      if (++transient > 2) throw e;
      continue;
    }
    if (j.status === 50004001) continue;
    if (j.status === 50004002) {
      if (!scanned) {
        send('scanned');
        scanned = true;
      }
      continue;
    }
    if (j.status !== 2000000 || !j.data?.members?.service_ticket) return false;
    const account = await jsonAt(pan + '/account/info', { st: j.data.members.service_ticket, lw: 'scan' });
    if (!account.success) throw fail();
    const root = await drive('file/sort', { pdir_fid: '0', _page: 1, _size: 1 });
    if (!Array.isArray(root.data?.list)) throw fail();
    return true;
  }
  return false;
}
const decode = (name) =>
  name.replace(
    /&(amp|lt|gt|apos|quot|#39|#x27|#34|#x22);/gi,
    (_, k) =>
      ({
        amp: '&',
        lt: '<',
        gt: '>',
        apos: "'",
        quot: '"',
        '#39': "'",
        '#x27': "'",
        '#34': '"',
        '#x22': '"',
      })[k.toLowerCase()],
  );
export async function list(fid) {
  const files = [],
    seen = new Set(),
    names = new Set();
  for (let page = 1; page <= 260; page++) {
    const { data, metadata } = await drive('file/sort', {
      pdir_fid: fid,
      _page: page,
      _size: 100,
      _fetch_total: 1,
      _fetch_sub_dirs: 0,
      _sort: 'file_type:asc,updated_at:desc',
    });
    if (!Array.isArray(data?.list)) throw fail();
    for (const row of data.list) {
      if (typeof row.file_name !== 'string' || !/^[-A-Za-z0-9_]{1,160}$/.test(row.fid) || seen.has(row.fid))
        throw fail();
      seen.add(row.fid);
      const filename = decode(row.file_name),
        dir = row.dir === true || row.dir === 1 || (row.file_type === 0 && row.file !== true);
      if (!dir && (!videos.test(filename) || filename.startsWith('.'))) continue;
      if (!filename || filename === '.' || filename === '..' || /[\/\\\x00-\x1f\x7f]/.test(filename))
        continue;
      if (names.has(filename)) throw fail();
      names.add(filename);
      files.push({
        fid: row.fid,
        filename,
        isdir: dir ? 1 : 0,
        size: dir ? 0 : Number(row.size) || 0,
        created_at: row.created_at,
        updated_at: row.updated_at,
      });
    }
    const total = Number(metadata?._total);
    if (!data.list.length || (total > 0 ? seen.size >= total : data.list.length < 100)) return files;
  }
  throw fail();
}
async function link(fid, options) {
  const known = seenLinks.get(fid);
  if (known && known.until > Date.now()) return known.url;
  // Quark handles playback and downloads separately. Only request a playback
  // source when a file is opened. The DAV length always refers to the original.
  try {
    const { data } = await drive(
      'file/v2/play',
      {},
      { fid, resolutions: 'normal,low,high,super,2k,4k', supports: 'fmp4,m3u8,mp4' },
    );
    const variants = Array.isArray(data?.video_list) ? data.video_list : [];
    const eligible = (v) =>
      v && !['accessable', 'accessible', 'available'].some((k) => [false, 0, '0', 'false'].includes(v[k]));
    const usable = variants.filter((v) => eligible(v) && eligible(v.video_info) && v.video_info.url);
    if (options) options.push(...usable);
    const raw = usable.find((v) => v.trans_status === 'raw');
    if (raw) {
      const url = new URL(raw.video_info.url);
      if (url.protocol === 'http:') url.protocol = 'https:';
      if (allowed(url, true) && /^video-play-[a-z0-9.-]+\.(?:drive|pds)\.quark\.cn$/i.test(url.hostname)) {
        if (seenLinks.size >= 8) seenLinks.delete(seenLinks.keys().next().value);
        seenLinks.set(fid, {
          url,
          until: Math.min(
            Date.now() + 120000,
            1000 * Number(url.searchParams.get('Expires') || Infinity) - 15000,
          ),
        });
        return url;
      }
    }
  } catch (e) {
    if (e.status === 403) throw e;
  }
  let { data } = await drive('file/download', {}, { fids: [fid] });
  const value = (d) =>
    d?.[0]?.download_url ||
    d?.download_url ||
    d?.task_resp?.data?.[0]?.download_url ||
    d?.data?.[0]?.download_url;
  let raw = value(data);
  for (let n = 0; !raw && data?.task_id && n < 12; n++) {
    await wait(450);
    const { data: task } = await drive('task', { task_id: data.task_id, retry_index: 0 });
    if (task?.status === 3) break;
    raw = value(task);
  }
  if (!raw) throw fail();
  const url = new URL(raw);
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (!allowed(url, true)) throw fail(403);
  if (seenLinks.size >= 8) seenLinks.delete(seenLinks.keys().next().value);
  seenLinks.set(fid, { url, until: Date.now() + 120000 });
  return url;
}
export async function original(fid, range, signal, online) {
  const options = online ? [] : null;
  let u;
  try {
    u = await link(fid, options);
  } catch (e) {
    if (e.quarkCode !== 23018 || !options?.length) throw e;
    const { issue } = await import('./online-player.mjs');
    return issue(options, query, signal);
  }
  for (let i = 0; i < 5; i++) {
    if (signal.aborted) throw fail();
    const response = await query(u, { stream: true, range, signal });
    if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
      response.destroy();
      u = new URL(response.headers.location, u);
      continue;
    }
    if ([401, 403].includes(response.statusCode) && i === 0) {
      response.destroy();
      seenLinks.delete(fid);
      u = await link(fid);
      continue;
    }
    if (![200, 206, 416].includes(response.statusCode)) {
      response.destroy();
      throw fail();
    }
    return response;
  }
  throw fail();
}
