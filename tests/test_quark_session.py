"""Run the real Ruby process boundary and loopback stream with an offline drive."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.error import HTTPError
from urllib.request import Request, build_opener, ProxyHandler

FRAMES = Path(__file__).resolve().parents[1] / 'frames'

FAKE_DRIVE = r'''
module QuarkDAV
  class WebDrive
    def identified
      true
    end
    def login
      yield 'scanned', nil
      'a' * 64
    end
    def remember(account)
      raise unless account == 'a' * 64
    end
    def restore(account)
      raise Failure, 'auth' unless account == 'a' * 64
      account
    end
    def children(fid)
      case fid
      when '0' then [{ name: '电影', fid: 'f', dir: true }, { name: 'one.mp4', fid: 'v', dir: false, size: 10 }]
      when 'f' then [{ name: '海岸线 & 日落.mp4', fid: 'v', dir: false, size: 10 }]
      else raise Failure, 'missing'
      end
    end
    def sources(fid)
      raise Failure unless fid == 'v'
      { original: 'private-upstream' }
    end
    Response = Struct.new(:code, :content_length, :range, :body) do
      def [](key)
        range if key == 'content-range'
      end
      def read_body
        yield body
      end
    end
    def stream(url, range)
      raise Failure unless url == 'private-upstream'
      start, last = range.delete_prefix('bytes=').split('-').map(&:to_i)
      chunk = '0123456789'[start..last]
      yield Response.new('206', chunk.size, "bytes #{start}-#{last}/10", chunk), url
    end
  end
end
'''


@unittest.skipUnless(sys.platform == 'darwin', 'Requires macOS Ruby')
class SessionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        for name in ('quark.rb', 'quark_session.rb', 'quark_media.rb'):
            shutil.copyfile(FRAMES / name, self.folder / name)
        (self.folder / 'quark_web.rb').write_text(FAKE_DRIVE)
        self.controller = self.folder / 'mediahub-active-controller'
        self.controller.write_text('controller-1')

    def call(self, action, **fields):
        req = self.folder / 'mediahub-quark-test.json'
        req.write_text(json.dumps(dict(action=action, **fields)))
        p = subprocess.run(['/usr/bin/ruby', '--disable-gems', '--', self.folder / 'quark.rb', req],
                           capture_output=True, check=True, env={'LC_ALL': 'en_US.UTF-8'}, timeout=8)
        self.assertEqual(p.stdout + p.stderr, b'')
        self.assertEqual(req.stat().st_mode & 0o777, 0o600)
        self.assertNotIn('private-upstream', req.read_text())
        return json.loads(req.read_text())

    def login(self, **fields):
        action = 'restore' if fields else 'login'
        key = self.call(action, controller='controller-1', **fields)['session']
        self.assertRegex(key, '^[0-9a-f]{48}$')
        for _ in range(20):
            result = self.call('status', session=key)
            if result.get('state') == 'ready':
                break
            time.sleep(0.05)
        self.assertEqual(result, dict(ok=True, state='ready', account='a' * 64, identified=True))
        return key

    def check_closed(self, key):
        folder = Path('/tmp') / ('mediahub-quark-' + key)
        for _ in range(50):
            if not folder.exists():
                break
            time.sleep(0.05)
        self.assertFalse(folder.exists())
        self.assertEqual(self.call('status', session=key), dict(ok=False, error='auth'))

    def test_session_survives_client_exit_lists_files_and_plays(self):
        key = self.login()
        self.assertEqual(self.call('browse', session=key, path=''),
                         dict(ok=True, folders=['电影'], files=['one.mp4']))
        path = '电影/海岸线 & 日落.mp4'
        self.assertEqual(self.call('scan', session=key, path=''), dict(ok=True, files=['one.mp4', path]))
        self.assertEqual(self.call('browse', session=key, path='电影/..'), dict(ok=False, error='invalid'))
        self.assertEqual(self.call('activate', session=key), dict(ok=True))
        url = self.call('play', session=key, path=path)['url']
        self.assertRegex(url, r'^http://127\.0\.0\.1:\d+/[a-f0-9]{32}/video\.mp4$')
        client = build_opener(ProxyHandler({}))
        with client.open(url + '/keepalive', timeout=3) as r:
            self.assertEqual((r.status, r.read()), (204, b''))
        with self.assertRaises(HTTPError) as denied:
            client.open(Request(url + '/keepalive', headers={'Origin': 'https://example.invalid'}), timeout=3)
        self.assertEqual(denied.exception.code, 403)
        with client.open(Request(url, headers={'Range': 'bytes=3-6'}), timeout=3) as r:
            self.assertEqual((r.status, r.read()), (206, b'3456'))
        with self.assertRaises(HTTPError) as result:
            client.open(Request(url, headers={'Origin': 'https://example.invalid'}), timeout=3)
        self.assertEqual(result.exception.code, 403)
        self.assertEqual(self.call('close', session=key), dict(ok=True))
        self.check_closed(key)

    def test_new_controller_invalidates_old_session(self):
        self.assertEqual(self.call('login', controller='stale'), dict(ok=False, error='runtime'))
        self.assertEqual(self.call('status', session='../outside'), dict(ok=False, error='invalid'))
        key = self.login()
        self.controller.write_text('controller-2')
        self.check_closed(key)

    def test_restore_and_opt_in_process_boundary(self):
        for account in (None, False, 'wrong'):
            self.assertEqual(self.call('restore', account=account, controller='controller-1'),
                             dict(ok=False, error='invalid'))
        key = self.login()
        self.assertEqual(self.call('remember', session=key), dict(ok=False, error='auth'))
        self.assertEqual(self.call('activate', session=key), dict(ok=True))
        self.assertEqual(self.call('remember', session=key), dict(ok=True))
        self.call('close', session=key)
        self.check_closed(key)
        restored = self.login(account='a' * 64)
        self.assertNotEqual(restored, key)
        self.assertEqual(self.call('activate', session=restored), dict(ok=True))
        self.assertEqual(self.call('browse', session=restored, path='')['files'], ['one.mp4'])
        self.call('close', session=restored)
        self.check_closed(restored)


if __name__ == '__main__':
    unittest.main()
