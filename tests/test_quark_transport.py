"""Local-only tests for the packaged read-only DAV helper."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from threading import Thread
import unittest
from urllib.error import HTTPError
from urllib.parse import quote, unquote, urlsplit
from urllib.request import Request, build_opener, ProxyHandler
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
MOUNT = '/dav/test-only-secret'
FOLDER = '影视 & 家庭'
MOVIE = FOLDER + '/春天 +#?%.mp4'
CONTENT = b'0123456789' * 1024
STREAM_ID = '0123456789abcdef' * 2
STREAMS = {
    'hls.mp4': STREAM_ID + '.m3u8',
    'transcode.mkv': STREAM_ID + '.mp4',
}
BAD_STREAMS = {
    'bad-length.mp4': STREAM_ID[:-1] + '.mp4',
    'upper.mp4': STREAM_ID.upper() + '.m3u8',
    'suffix.mp4': STREAM_ID + '.ts',
    'relative.mp4': '../' + STREAM_ID + '.mp4',
    'external.mp4': 'https://remote.invalid/' + STREAM_ID + '.mp4',
    'query.mp4': STREAM_ID + '.mp4?target=elsewhere',
}


class Server(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def result(self, code, data=b'', **headers):
        self.send_response(code)
        self.send_header('Content-Length', str(len(data)))
        for name, value in headers.items():
            self.send_header(name, value)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(data)

    def do_PROPFIND(self):
        if 'X-MediaHub-Play' in self.headers:
            return self.result(400)

        def row(path):
            is_dir = '.' not in path
            collection = '<D:collection/>' if is_dir else ''
            href = quote(MOUNT + '/' + path) + ('/' if is_dir and path else '')
            name = escape(path.split('/')[-1])
            return (f'<D:response><D:href>{href}</D:href><D:propstat><D:prop>'
                    f'<D:resourcetype>{collection}</D:resourcetype>'
                    f'<D:getcontentlength>{len(CONTENT)}</D:getcontentlength>'
                    f'<D:displayname>{name}</D:displayname></D:prop>'
                    '<D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>')

        if not self.path.startswith(MOUNT + '/'):
            return self.result(401)
        path = unquote(self.path)[len(MOUNT) + 1:]
        if path in ('gone', 'broken/gone'):
            return self.result(404)
        if path == 'malformed':
            return self.result(207, b'<D:multistatus><D:response>')
        rows = row(path)
        if self.headers.get('Depth') == '1':
            for child in {'': [FOLDER], FOLDER: [MOVIE, FOLDER + '/photo.jpg'],
                          'broken': ['broken/a.mp4', 'broken/gone'], 'escape': ['escape/../outside']}.get(path, []):
                rows += row(child)
        self.result(207, f'<D:multistatus xmlns:D="DAV:">{rows}</D:multistatus>'.encode())

    def do_GET(self):
        path = unquote(self.path)[len(MOUNT) + 1:]
        probe = self.headers.get('X-MediaHub-Play')
        if probe and (self.command != 'GET' or self.headers.get('Range') != 'bytes=0-0'):
            return self.result(400)
        if path in STREAMS or path in BAD_STREAMS:
            if probe != '1':
                return self.result(401)
            return self.result(409, **{'X-MediaHub-Stream': STREAMS.get(path) or BAD_STREAMS[path]})
        if path == 'missing-header.mp4':
            return self.result(409)
        if path == 'denied.mp4':
            return self.result(403, **{'X-MediaHub-Stream': STREAMS['hls.mp4']})
        if path == 'redirect.mp4':
            return self.result(302, Location='http://127.0.0.1:1234/blocked',
                               **{'X-MediaHub-Stream': STREAMS['hls.mp4']})
        if path == 'mismatch.mp4':
            return self.result(206, b'0', **{'Content-Range': 'bytes 0-0/1',
                                            'X-MediaHub-Stream': STREAMS['hls.mp4']})
        if path == 'no-range.mp4' or 'Range' not in self.headers:
            return self.result(200, CONTENT)
        a, b = self.headers['Range'].split('=')[1].split('-')
        start, end = int(a), int(b) if b else len(CONTENT) - 1
        size = len(CONTENT) if path != 'different.mp4' else 1024
        self.result(206, CONTENT[start:end + 1], **{'Content-Range': f'bytes {start}-{end}/{size}'})

    do_HEAD = do_GET


@unittest.skipUnless(sys.platform == 'darwin' and Path('/usr/bin/ruby').is_file(), 'Requires macOS Ruby')
class QuarkTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(('127.0.0.1', 0), Server)
        cls.url = f'http://127.0.0.1:{cls.httpd.server_port}{MOUNT}'
        Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def request(self, action, path='', url=None):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / 'mediahub-quark-test.json'
            target.write_text(json.dumps(dict(action=action, path=path, url=url or self.url)))
            run = subprocess.run(['/usr/bin/ruby', '--disable-gems', '--', ROOT / 'frames/quark.rb', target],
                                 capture_output=True, timeout=8, check=True)
            self.assertEqual(run.stdout + run.stderr, b'')
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)
            self.assertNotIn(MOUNT, target.read_text())
            return json.loads(target.read_text())

    def test_read_only_folder_scope_and_stable_identity(self):
        root = self.request('browse')
        self.assertRegex(root['id'], '^[a-f0-9]{24}$')
        self.assertEqual(root['folders'], [FOLDER])
        self.assertEqual(root['files'], [])
        self.assertEqual(self.request('browse', FOLDER)['files'], [MOVIE.split('/')[-1]])
        self.assertEqual(self.request('browse', FOLDER, self.url + '/')['id'], root['id'])
        for folder in ('', FOLDER):
            self.assertEqual(self.request('scan', folder), dict(ok=True, files=[MOVIE]))

    def test_wide_folder_scan_is_bounded_ordered_and_all_or_nothing(self):
        rules = """
          class Tree < QuarkDAV::Drive
            attr_reader :peak
            def initialize(fail_at)
              @bad = fail_at
              @active = @peak = 0
              @lock = Mutex.new
            end
            def entries(dir)
              rows = [[dir.empty? ? '/root' : '/root/' + dir, dir, true, 0]]
              if dir.empty?
                550.times { |n| rows << ["/root/#{n}", n.to_s, true, 0] }
              else
                @lock.synchronize { @peak = [@peak, @active += 1].max }
                sleep(0.001)
                @lock.synchronize { @active -= 1 }
                raise QuarkDAV::Failure, 'missing' if dir == @bad
                rows << ["/root/#{dir}/file.mp4", 'file.mp4', false, 1]
              end
              rows
            end
          end
          tree = Tree.new(nil)
          abort unless tree.list('', true) == (0...550).map { |i| "#{i}/file.mp4" }
          abort unless tree.peak.between?(2, QuarkDAV::Drive::SCAN_WORKERS)
          begin
            Tree.new('4').list('', true)
            abort
          rescue QuarkDAV::Failure => e
            abort unless e.message == 'missing'
          end
          abort unless Thread.list.size == 1
        """
        subprocess.run(['/usr/bin/ruby', '--disable-gems', '-r', str(ROOT / 'frames/quark.rb'), '-e', rules],
                       check=True, timeout=5)

    def test_failures_never_return_a_partial_index_or_secrets(self):
        for path in ('../bad', 'folder//bad', '/bad', 'folder/..'):
            self.assertEqual(self.request('browse', path), dict(ok=False, error='invalid'))
        for url in ('http://external.invalid/dav/test123', self.url + '/..', self.url + '?key=bad'):
            self.assertEqual(self.request('browse', url=url), dict(ok=False, error='invalid'))
        for path, code in (('malformed', 'unsupported'), ('escape', 'unsupported'),
                           ('gone', 'missing'), ('broken', 'missing')):
            self.assertEqual(self.request('scan', path), dict(ok=False, error=code))
        self.assertEqual(self.request('browse', url=self.url + 'x'), dict(ok=False, error='auth'))

    def test_play_rejects_transcoded_unseekable_and_insecure_redirects(self):
        for name in ('different.mp4', 'no-range.mp4', 'redirect.mp4', 'mismatch.mp4'):
            self.assertEqual(self.request('play', name), dict(ok=False, error='unsupported'))

    def test_local_stream_offer_uses_mount_port_and_does_not_start_a_relay(self):
        for path, extension in (('hls.mp4', 'm3u8'), ('transcode.mkv', 'mp4')):
            with self.subTest(path=path):
                url = f'http://127.0.0.1:{self.httpd.server_port}/{STREAM_ID}/video.{extension}'
                self.assertEqual(self.request('play', path), dict(ok=True, url=url, transcoded=True))

    def test_stream_offer_rejects_untrusted_identifiers_and_statuses(self):
        for name in [*BAD_STREAMS, 'missing-header.mp4']:
            with self.subTest(path=name):
                self.assertEqual(self.request('play', name), dict(ok=False, error='unsupported'))
        self.assertEqual(self.request('play', 'denied.mp4'), dict(ok=False, error='auth'))
        alias = self.url.replace('127.0.0.1', 'localhost')
        self.assertEqual(self.request('play', 'hls.mp4', alias), dict(ok=False, error='auth'))

    def test_stream_negotiation_only_on_initial_explicit_local_probe(self):
        # Fake the HTTP responses so the CDN and HTTPS cases never leave this process.
        rules = """
          class Net::HTTP
            def request(req)
              $headers << req['X-MediaHub-Play']
              if $redirect && $headers.size == 1
                res = Net::HTTPFound.new('1.1', '302', 'Found')
                res['Location'] = 'https://cdn.quark.cn/movie.mp4'
              else
                res = Net::HTTPConflict.new('1.1', '409', 'Conflict')
                res['X-MediaHub-Stream'] = ('a' * 32) + '.mp4'
              end
              yield res
            end
          end
          class Probe < QuarkDAV::Drive
            def entries(path, depth)
              [[path, path, false, 100]]
            end
          end
          local = 'http://127.0.0.1:8888/dav/secret'
          [local, 'http://127.0.0.1/dav/secret', 'http://127.0.0.1:8888/path/dav/secret',
           'https://127.0.0.1:8888/dav/secret', 'https://example.org/dav/secret'].each do |url|
            $headers = []
            $redirect = url == local
            drive = Probe.new(url)
            begin
              drive.open_video('movie.mp4')
              abort
            rescue QuarkDAV::Failure => e
              abort unless e.message == 'unsupported'
            end
            abort unless $headers == ($redirect ? ['1', nil] : [nil])
            $headers = []
            $redirect = false
            begin
              drive.stream('GET', 'bytes=0-0') { abort }
              abort
            rescue QuarkDAV::Failure => e
              abort unless e.message == 'unsupported'
            end
            abort unless $headers == [nil]
          end
        """
        subprocess.run(['/usr/bin/ruby', '--disable-gems', '-r', str(ROOT / 'frames/quark.rb'), '-e', rules],
                       check=True, timeout=5)

    def test_redirect_peers_on_local_and_synthetic_networks(self):
        rules = """
            def allowed(ip, name)
              QuarkDAV::CDN.allowed_peer?(IPAddr.new(ip).native, name)
            end
            abort unless allowed('198.18.0.1', 'download.quark.cn')
            abort if allowed('198.18.0.1', 'notquark.cn')
            abort if allowed('2001:2::1', 'quark.cn.example.org')
            %w[127.0.0.1 ::1 ::ffff:127.0.0.1 169.254.1.2 10.0.0.1 fd00::1].each do |ip|
              abort if allowed(ip, 'download.quark.cn')
            end
        """
        subprocess.run(['/usr/bin/ruby', '--disable-gems', '-r', str(ROOT / 'frames/quark.rb'), '-e', rules],
                       check=True, timeout=5)

    def test_stream_relay_exits_launcher_and_serves_only_the_chosen_video(self):
        result = self.request('play', MOVIE)
        self.assertNotIn('transcoded', result)
        url = result['url']
        self.assertRegex(url, r'^http://127\.0\.0\.1:\d+/[0-9a-f]{32}/video\.mp4$')
        local = build_opener(ProxyHandler({}))
        with local.open(url + '/keepalive', timeout=3) as r:
            self.assertEqual((r.status, r.read()), (204, b''))
            self.assertEqual(r.headers.get('Cache-Control'), 'no-store')
        with self.assertRaises(HTTPError) as denied:
            local.open(Request(url + '/keepalive', headers={'Range': 'bytes=0-0'}), timeout=3)
        self.assertEqual(denied.exception.code, 404)
        with local.open(Request(url, method='HEAD'), timeout=3) as r:
            self.assertEqual(r.headers.get('Content-Length'), str(len(CONTENT)))
        with local.open(Request(url, headers={'Range': 'bytes=32-64'}), timeout=3) as r:
            self.assertEqual(r.status, 206)
            self.assertEqual(r.read(), CONTENT[32:65])
        with local.open(url, timeout=3) as r:
            self.assertEqual(r.read(), CONTENT)
        with self.assertRaises(HTTPError) as denied:
            local.open(urlsplit(url)._replace(path='/other.mp4').geturl(), timeout=3)
        self.assertEqual(denied.exception.code, 404)


if __name__ == '__main__':
    unittest.main()
