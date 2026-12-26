// Offline driver tests. Replace HTTPS before importing the web session module.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { Readable, Writable } from 'node:stream';
import { serve, issue } from '../scripts/quark/online-player.mjs';

const signal = new AbortController().signal;
const host = 'https://video-play-local.drive.quark.cn';
const variant = (resolution, format = 'mp4') => ({
  resolution, trans_status: 'success', accessable: true,
  video_info: { format, url: host + '/' + resolution + '?sig=private', width: 1280, height: 720 },
});
const reply = (statusCode, data, headers = {}) =>
  Object.assign(Readable.from([Buffer.from(data)]), { statusCode, headers });
async function read(url, range) {
  const parts = [], notifications = [];
  const res = new Writable({ write(chunk, _, done) { parts.push(chunk); done(); } });
  res.writeHead = (status, headers) => Object.assign(res, { status, headers });
  await serve({ url, method: 'GET', headers: { range } }, res, signal, text => notifications.push(text));
  return { status: res.status, headers: res.headers, data: Buffer.concat(parts).toString(), notifications };
}

test('web size limit selects only accessible streams on an explicit player probe', async () => {
  const request = https.request, calls = [];
  let access = 23018;
  let variants = [{ ...variant('4k'), accessable: false }, variant('low'), variant('high')];
  https.request = (url, options, callback) => ({
    setTimeout() {}, on() {},
    end() {
      calls.push(url.pathname);
      if (url.pathname.endsWith('/file/v2/play')) {
        callback(reply(200, JSON.stringify({ code: 0, data: { video_list: variants } })));
      } else if (url.pathname.endsWith('/file/download')) {
        callback(reply(400, JSON.stringify({ code: access })));
      } else {
        assert.equal(url.origin, host);
        const data = options.headers.Range === 'bytes=1-2' ? 'bc' : 'abcd';
        callback(reply(206, data, { 'content-range': data === 'bc' ? 'bytes 1-2/4' : 'bytes 0-3/4' }));
      }
    },
  });
  syncBuiltinESMExports();
  try {
    const { original } = await import('../scripts/quark/real-drive.mjs');
    const open = (online = true) => original('local', 'bytes=0-0', signal, online);
    await assert.rejects(open(false), { quarkCode: 23018 });
    access = 12345;
    await assert.rejects(open(), { quarkCode: 12345 });
    access = 23018;
    const { streamToken } = await open();
    assert.match(streamToken, /^[a-f0-9]{32}\.mp4$/);
    assert.equal(calls.at(-1), '/high');
    const media = await read('/' + streamToken.split('.')[0] + '/video.mp4', 'bytes=1-2');
    assert.equal(media.data, 'bc');
    assert.equal(media.status, 206);
    assert.deepEqual(media.notifications, ['transcoded 1280 × 720']);
    variants.push({ ...variant('source'), trans_status: 'raw' });
    assert.equal((await open()).statusCode, 206);
    assert.equal(calls.at(-1), '/source');
  } finally {
    https.request = request;
    syncBuiltinESMExports();
  }
});

test('HLS offers opaque local paths and never exposes an upstream address', async () => {
  const manifest = '#EXTM3U\n#EXT-X-MAP:URI="init.mp4?sig=private"\n#EXTINF:4,\nclip.m4s?sig=private\n#EXT-X-ENDLIST';
  const query = async url => url.pathname === '/high'
    ? reply(200, manifest, { 'content-type': 'application/vnd.apple.mpegurl' })
    : reply(200, 'media');
  const { streamToken } = await issue([variant('high', 'm3u8')], query, signal);
  const prefix = '/' + streamToken.split('.')[0] + '/';
  assert.match(streamToken, /^[a-f0-9]{32}\.m3u8$/);
  const { data } = await read(prefix + 'video.m3u8');
  assert.match(data, /URI="0.mp4"/);
  assert.match(data, /1\.m4s/);
  assert.doesNotMatch(data, /private|sig|quark\.cn/);
  assert.equal((await read(prefix + '1.m4s')).data, 'media');
  assert.equal((await read(prefix + '2.m4s')).status, 404);
  assert.equal((await read(prefix + '1.m4s?other')).status, 404);
});

test('paused local DAV transcodes stay available without requesting media until the player returns', async () => {
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  try {
    let upstream = 0;
    const query = async () => {
      upstream++;
      return reply(206, 'abcd', { 'content-range': 'bytes 0-3/4' });
    };
    const { streamToken } = await issue([variant('high')], query, signal);
    const url = '/' + streamToken.split('.')[0] + '/video.mp4';
    for (let i = 0; i < 15; i++) {
      clock += 4 * 60000;
      const response = await read(url + '/keepalive');
      assert.equal(response.status, 204);
      assert.equal(response.data, '');
      assert.deepEqual(response.notifications, []);
    }
    assert.equal(upstream, 1);
    assert.equal((await read(url, 'bytes=0-3')).data, 'abcd');
    clock += 21 * 60000;
    assert.equal((await read(url + '/keepalive')).status, 404);
    assert.equal((await read(url)).status, 404);
  } finally {
    Date.now = realNow;
  }
});

test('playlist and redirects cannot send playback requests outside the authorized media hosts', async () => {
  for (const next of ['http://127.0.0.1/secret', 'https://untrusted.invalid/x', 'file:///etc/passwd']) {
    for (const redirect of [true, false]) {
      let calls = 0;
      const query = async () => {
        calls++;
        return redirect ? reply(302, '', { location: next }) : reply(200, '#EXTM3U\n#EXTINF:5,\n' + next);
      };
      await assert.rejects(issue([variant('high', 'm3u8')], query, signal));
      assert.equal(calls, 1);
    }
  }
});
