// Private loopback mount for a single interactive Quark web session.
import { login, list, original, clear } from './real-drive.mjs';
import { handleDav } from './src/webdav.mjs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
const ui = spawn('./QuarkMount.app/Contents/MacOS/QuarkMount', [], { stdio: ['pipe', 'pipe', 'ignore'] });
const base = '/dav/' + randomBytes(24).toString('hex');
let busy = false,
  started = false,
  connected = false,
  playing = '',
  host = '';
const send = (line) => ui.stdin.write(line + '\n');
function playback(state) {
  if (state !== playing) {
    playing = state;
    send(state);
  }
}
const stop = () => {
  clear();
  ui.stdin.end();
  server.close();
  server.closeAllConnections?.();
  process.exit(0);
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
process.on('uncaughtException', () => {
  console.error('挂载服务异常停止。');
  stop();
});
process.on('unhandledRejection', () => {
  console.error('挂载请求失败。');
  stop();
});
ui.on('close', stop);
ui.on('error', stop);
ui.stdin.on('error', stop);
const server = createServer(async (req, res) => {
  const end = (n) => res.writeHead(n).end();
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  try {
    if (
      req.headers.host !== host ||
      req.headers.origin ||
      req.headers['sec-fetch-site'] ||
      req.headers['transfer-encoding'] ||
      Number(req.headers['content-length'] || 0) > 0
    )
      return end(403);
    if (!['GET', 'HEAD', 'PROPFIND', 'OPTIONS'].includes(req.method)) return end(405);
    if (!req.url.startsWith(base + '/') && req.url !== base) {
      if (!/^\/[a-f0-9]{32}\//.test(req.url)) return end(404);
      const { serve } = await import('./online-player.mjs');
      return await serve(req, res, abort.signal, playback);
    }
    const origin = 'http://' + host;
    const u = new URL(origin + req.url);
    if (
      u.origin !== origin ||
      u.search ||
      u.hash ||
      !(u.pathname.startsWith(base + '/') || u.pathname === base)
    )
      return end(403);
    if (!['0', '1'].includes(req.headers.depth || '1')) return end(403);
    const range = req.headers.range;
    if (range && !/^bytes=(?:[0-9]+-[0-9]*|-[0-9]+)$/.test(range)) return end(416);
    let videoId = null;
    const dav = await handleDav(
      new Request(u, { method: req.method, headers: { Depth: req.headers.depth || '1' } }),
      {
        list,
        getLink: async (id) => {
          videoId = id;
          return 'internal-media';
        },
      },
      { base, mode: 'redirect' },
    );
    if (dav.status === 302 && videoId) {
      if (abort.signal.aborted) return;
      const online = req.method === 'GET' && range === 'bytes=0-0' && req.headers['x-mediahub-play'] === '1';
      const upstream = await original(videoId, range, abort.signal, online);
      if (online && upstream.streamToken) {
        res.setHeader('X-MediaHub-Stream', upstream.streamToken);
        return end(409);
      }
      const h = { 'Accept-Ranges': 'bytes' };
      for (const k of ['content-type', 'content-length', 'content-range', 'last-modified'])
        if (upstream.headers[k]) h[k] = upstream.headers[k];
      if (range && upstream.statusCode === 200) {
        upstream.destroy();
        return end(416);
      }
      res.writeHead(upstream.statusCode, h);
      if (req.method === 'HEAD') {
        upstream.destroy();
        return res.end();
      }
      if ([200, 206].includes(upstream.statusCode) && range !== 'bytes=0-0') playback('streaming');
      await pipeline(upstream, res);
      return;
    }
    if (![200, 207].includes(dav.status)) {
      return end(dav.status >= 400 ? dav.status : 502);
    }
    if (!connected && dav.status === 207) {
      connected = true;
      send('connected');
    }
    res.writeHead(dav.status, Object.fromEntries(dav.headers));
    res.end(Buffer.from(await dav.arrayBuffer()));
  } catch (e) {
    if (res.destroyed || res.writableEnded) return;
    if (res.headersSent) return res.destroy();
    const n = [403, 404, 416, 502].includes(e.status) ? e.status : 502;
    end(n);
  }
});
server.on('error', () => {
  console.error('无法启动本机挂载服务。');
  stop();
});
createInterface({ input: ui.stdout }).on('line', async (line) => {
  if (!['ready', 'begin'].includes(line) || busy || started) return;
  busy = true;
  try {
    if (!(await login(send))) {
      clear();
      send('expired');
      return;
    }
    started = true;
    server.listen(0, '127.0.0.1', () => {
      host = '127.0.0.1:' + server.address().port;
      send('mounted http://' + host + base);
    });
  } catch {
    clear();
    send('error');
  } finally {
    busy = false;
  }
});
