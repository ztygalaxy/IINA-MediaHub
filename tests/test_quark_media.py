"""Exercise the built-in local media relay without a network, disk or account."""
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
RUBY = '/usr/bin/ruby'

FIXTURE = r'''
require 'stringio'

class Response
  attr_reader :code, :content_length, :reads
  def initialize(code, content, range = nil, type = 'video/mp4', length = content.bytesize)
    @code, @content, @content_length = code.to_s, content, length
    @headers = { 'content-type' => type, 'content-range' => range }
    @reads = 0
  end
  def [](name)
    @headers[name]
  end
  def read_body
    @reads += 1
    raise 'second read' if @reads > 1
    yield @content.byteslice(0, 1)
    yield @content.byteslice(1..-1) unless @content.empty?
  end
end

class FakeDrive
  attr_accessor :source
  attr_reader :calls
  def initialize
    @replies, @calls = {}, []
  end
  def sources(fid)
    raise 'unexpected file' unless fid == 'file1'
    source
  end
  def stub(url, range, response, final = url)
    @replies[[url, range]] = [response, final]
  end
  def stream(url, range)
    @calls << [url, range]
    yield(*@replies.fetch([url, range]))
  end
end

class TestMedia < QuarkDAV::WebMedia
  attr_accessor :clock
  def now
    clock || 0
  end
end

HOST = '127.0.0.1:56789'
BASE = 'https://cdn.pds.quark.cn/'
URL = BASE + 'file.mp4?sig=private'
PROBE = 'bytes=0-1023'
@drive = FakeDrive.new
@media = TestMedia.new(@drive, HOST)
def original
  @drive.source = { original: URL }
  @drive.stub(URL, 'bytes=0-0', Response.new(206, '0', 'bytes 0-0/10'))
  @media.open_video('file1', 'private title.MKV', 10)
end
def online(*info)
  @drive.source = { online: info }
  @media.open_video('file1', 'file.mkv', 100000)
end
def request(url, range = nil, method = 'GET')
  socket = StringIO.new(''.b)
  @media.serve(socket, method, url.delete_prefix("http://#{HOST}"), range)
  socket.string
end
def failure
  yield
  'unexpected success'
rescue QuarkDAV::Failure => e
  e.message
end
'''


@unittest.skipUnless(sys.platform == 'darwin' and Path(RUBY).is_file(), 'Requires macOS Ruby')
class WebMediaTest(unittest.TestCase):
    def run_ruby(self, body):
        result = subprocess.run([
            RUBY, '--disable-gems', '-r', str(ROOT / 'frames/quark.rb'),
            '-r', str(ROOT / 'frames/quark_media.rb'), '-e', FIXTURE + body,
        ], capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_original_seek_and_head(self):
        data = self.run_ruby(r'''
        opened = original
        url = opened[:url]
        @drive.stub(URL, nil, Response.new(200, '0123456789'))
        @drive.stub(URL, 'bytes=2-4', Response.new(206, '234', 'bytes 2-4/10'))
        @drive.stub(URL, 'bytes=-3', Response.new(206, '789', 'bytes 7-9/10'))
        @drive.stub(URL, 'bytes=8-', Response.new(206, '89', 'bytes 8-9/10'))
        puts JSON.generate([opened, request(url, nil, 'HEAD'), request(url),
          request(url, 'bytes=2-4'), request(url, 'bytes=-3'), request(url, 'bytes=8-'),
          request(url, 'bytes=10-'), request(url, 'bytes=3-1'), @drive.calls.map(&:last)])
        ''')
        opened, head, full, middle, suffix, tail, beyond, reverse, calls = data
        self.assertTrue(opened['ok'])
        self.assertFalse(opened['transcoded'])
        self.assertRegex(opened['url'], r'^http://127\.0\.0\.1:56789/[a-f0-9]{32}/video\.mkv$')
        self.assertTrue(head.endswith('Content-Length: 10\r\n\r\n'))
        self.assertTrue(full.endswith('\r\n\r\n0123456789'))
        self.assertIn('206 Partial Content', middle)
        self.assertTrue(middle.endswith('Content-Range: bytes 2-4/10\r\n\r\n234'))
        self.assertTrue(suffix.endswith('7-9/10\r\n\r\n789'))
        self.assertTrue(tail.endswith('8-9/10\r\n\r\n89'))
        for response in (beyond, reverse):
            self.assertIn('416 Range Not Satisfiable', response)
            self.assertIn('Content-Range: bytes */10', response)
        self.assertEqual(calls, ['bytes=0-0', None, 'bytes=2-4', 'bytes=-3', 'bytes=8-'])

    def test_reject_swapped_content_or_false_original(self):
        errors, stream_errors = self.run_ruby(r'''
        @drive.source = { original: URL }
        errors = [Response.new(206, 'x', 'bytes 0-0/11'), Response.new(200, 'x'),
          Response.new(206, '', 'bytes 0-0/10', 'video/mp4', 1),
          Response.new(206, 'xx', 'bytes 0-0/10', 'video/mp4', 1),
          Response.new(206, 'x', 'bytes 0-0/10', 'text/html')].map do |res|
          @drive.stub(URL, 'bytes=0-0', res)
          failure { @media.open_video('file1', 'video.mp4', 10) }
        end
        url = original[:url]
        responses = [Response.new(200, 'private'), Response.new(206, 'xx', 'bytes 1-2/10'),
          Response.new(206, 'xxx', 'bytes 2-3/10'), Response.new(206, 'xx', 'bytes 2-3/11')].map do |res|
          @drive.stub(URL, 'bytes=2-3', res)
          request(url, 'bytes=2-3')
        end
        puts JSON.generate([errors, responses])
        ''')
        self.assertEqual(errors, ['unsupported'] * 5)
        for response in stream_errors:
            self.assertIn('502 Bad Gateway', response)
            self.assertNotIn('private', response)

    def test_online_uses_its_own_size_after_failed_variant(self):
        opened, data, calls = self.run_ruby(r'''
        @drive.stub(BASE + 'bad', PROBE, Response.new(206, '{}', 'bytes 0-1/2', 'application/json'))
        @drive.stub(URL, PROBE, Response.new(206, '0123456789', 'bytes 0-9/10'))
        @drive.stub(URL, 'bytes=7-100', Response.new(206, '789', 'bytes 7-9/10'))
        opened = online({'url' => BASE + 'bad'}, {'url' => URL})
        puts JSON.generate([opened, request(opened[:url], 'bytes=7-100'), @drive.calls.size])
        ''')
        self.assertTrue(opened['transcoded'])
        self.assertTrue(opened['url'].endswith('/video.mp4'))
        self.assertIn('Content-Range: bytes 7-9/10', data)
        self.assertTrue(data.endswith('\r\n\r\n789'))
        self.assertEqual(calls, 3)

    def test_nested_hls_rewrites_relative_urls_against_final_location(self):
        data = self.run_ruby(r'''
        master = "#EXTM3U\n# private\n#EXT-X-STREAM-INF:BANDWIDTH=123\nmedium?sig=private\n"
        child = <<~HLS
          #EXTM3U
          #EXT-X-KEY:METHOD=AES-128,URI="../key?sig=private"
          #EXT-X-MAP:URI="init.mp4?sig=private"
          #EXTINF:5,
          http://cdn.drive.quark.cn/part.m4s?sig=private
          #EXT-X-ENDLIST
        HLS
        @drive.stub(URL, PROBE, Response.new(206, master, "bytes 0-#{master.bytesize-1}/#{master.bytesize}"))
        @drive.stub(URL, nil, Response.new(200, master), BASE + 'dir/root')
        @drive.stub(BASE + 'dir/medium?sig=private', nil, Response.new(200, child), BASE + 'dir/nested/index')
        @drive.stub(BASE + 'dir/key?sig=private', nil, Response.new(200, 'opaque'))
        @drive.stub(BASE + 'dir/nested/init.mp4?sig=private', 'bytes=0-2', Response.new(206, 'abc', 'bytes 0-2/9'))
        part = Response.new(200, 'segment')
        @drive.stub('https://cdn.drive.quark.cn/part.m4s?sig=private', nil, part)
        opened = online({'url' => URL})
        url = opened[:url]
        dir = File.dirname(url) + '/'
        readers = 4.times.map { Thread.new { request(dir + '0.m3u8') } }.map(&:value)
        puts JSON.generate([opened, request(url), request(url, 'bytes=0-6'), readers,
          request(dir + '2.key'), request(dir + '3.mp4', 'bytes=0-2'),
          request(dir + '4.m4s', nil, 'HEAD'), part.reads, request(dir + '4.m4s'), @drive.calls.size])
        ''')
        opened, master, partial, children, key, init, head, reads, segment, calls = data
        self.assertTrue(opened['transcoded'])
        self.assertTrue(opened['url'].endswith('/video.m3u8'))
        self.assertNotIn('private', str(data))
        self.assertNotIn('quark.cn', str(data))
        self.assertIn('application/vnd.apple.mpegurl', master)
        self.assertTrue(master.endswith('\n0.m3u8\n'))
        self.assertTrue(partial.endswith('\r\n\r\n#EXTM3U'))
        self.assertEqual(len(set(children)), 1)
        self.assertIn('URI="2.key"', children[0])
        self.assertIn('URI="3.mp4"', children[0])
        self.assertIn('\n4.m4s\n', children[0])
        self.assertTrue(key.endswith('opaque'))
        self.assertTrue(init.endswith('abc'))
        self.assertIn('Content-Length: 7', head)
        self.assertEqual(reads, 0)
        self.assertTrue(segment.endswith('segment'))
        self.assertEqual(calls, 7)

    def test_untrusted_playlists_never_fetch_foreign_uris(self):
        errors, calls = self.run_ruby(r'''
        bad = ['https://evil.invalid/x', '//127.0.0.1/file', 'file:///x', 'https://a.drive.quark.cn.evil.invalid/a.ts',
          'https://x:y@a.drive.quark.cn/a.ts', 'https://a.drive.quark.cn:8443/a.ts',
          '#EXT-X-KEY:URI=unquoted', '#EXT-X-KEY:URI="file:///test"', "s.ts\0"]
        errors = bad.map do |line|
          @drive.stub(URL, PROBE, Response.new(200, "#EXTM3U\n#EXTINF:1,\n#{line}\n", nil, 'application/x-mpegurl'))
          failure { online({'url' => URL}) }
        end
        puts JSON.generate([errors, @drive.calls.size])
        ''')
        self.assertEqual(errors, ['unsupported'] * 9)
        self.assertEqual(calls, 9)

    def test_rejected_nested_playlist_publishes_no_assets(self):
        statuses, calls = self.run_ruby(r'''
        root = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nchild.m3u8\n"
        @drive.stub(URL, PROBE, Response.new(200, root))
        opened = online({'url' => URL, 'file_format' => 'hls'})
        dir = File.dirname(opened[:url]) + '/'
        child = BASE + 'child.m3u8'
        invalid = "#EXTM3U\n#EXTINF:1,\nfirst.ts\nfile:///blocked.ts\n"
        @drive.stub(child, nil, Response.new(200, invalid))
        statuses = [request(dir + '0.m3u8'), request(dir + '2.ts')]
        oversized = "#EXTM3U\n#EXTINF:1,\nfirst.ts\n#" + 'a' * QuarkDAV::WebMedia::MAX_MANIFEST
        @drive.stub(child, nil, Response.new(200, oversized))
        statuses << request(dir + '0.m3u8')
        @drive.stub(child, nil, Response.new(200, "#EXTM3U\n#EXTINF:1,\nok.ts\n"))
        @drive.stub(BASE + 'ok.ts', nil, Response.new(200, 'ok'))
        statuses << request(dir + '0.m3u8') << request(dir + '2.ts')
        puts JSON.generate([statuses.map { |s| s.split[1] }, @drive.calls.size])
        ''')
        self.assertEqual(statuses, ['502', '404', '502', '200', '200'])
        self.assertEqual(calls, 5)

    def test_routes_limits_and_sliding_expiry(self):
        statuses, calls = self.run_ruby(r'''
        urls = 13.times.map { original[:url] }
        url = urls.last
        statuses = [request(urls.first), request(url + '?query'), request(url, nil, 'POST'),
          request(url, 'bytes=1-2,4-5'), request(url, "bytes=1-2\r\nX: bad"),
          request(url.sub('video.mkv', '../video.mkv'))]
        [1199, 2000, 3201].each do |time|
          @media.clock = time
          statuses << request(url, nil, 'HEAD')
        end
        puts JSON.generate([statuses.map { |s| s.split[1] }, @drive.calls.size])
        ''')
        self.assertEqual(statuses, ['404'] * 6 + ['200', '200', '404'])
        self.assertEqual(calls, 13)

    def test_paused_players_keep_their_own_routes_without_reading_upstream(self):
        data = self.run_ruby(r'''
        original_url = original[:url]
        unused = original[:url]
        @drive.stub(URL, PROBE, Response.new(206, '0123456789', 'bytes 0-9/10'))
        mp4 = online({'url' => URL})[:url]
        body = "#EXTM3U\n#EXTINF:5,\npart.m4s\n#EXT-X-ENDLIST\n"
        @drive.stub(URL, PROBE, Response.new(200, body, nil, 'application/x-mpegurl'))
        hls = online({'url' => URL})[:url]
        segment = File.dirname(hls) + '/0.m4s'
        urls = [original_url, mp4, hls]
        before = @drive.calls.length
        1.upto(15) do |n|
          @media.clock = n * 240
          next if n == 4
          urls.each do |url|
            response = request(url + '/keepalive')
            raise unless response.start_with?('HTTP/1.1 204') && response.include?('Cache-Control: no-store') &&
                         response.end_with?("\r\n\r\n")
          end
        end
        raise unless @drive.calls.length == before
        expired = request(unused + '/keepalive')
        res = [original_url, mp4].map do |url|
          @drive.stub(URL, 'bytes=7-', Response.new(206, '789', 'bytes 7-9/10'))
          request(url, 'bytes=7-')
        end
        @drive.stub(BASE + 'part.m4s', nil, Response.new(200, 'segment'))
        res << request(segment)
        @media.clock += QuarkDAV::WebMedia::TTL
        puts JSON.generate([res, expired.split[1], urls.map { |u| request(u + '/keepalive').split[1] }])
        ''')
        responses, unused, closed = data
        self.assertEqual(unused, '404')
        self.assertEqual(closed, ['404'] * 3)
        for response in responses[:2]:
            self.assertIn('206 Partial Content', response)
            self.assertTrue(response.endswith('789'))
        self.assertTrue(responses[2].endswith('segment'))

    def test_only_the_exact_video_route_can_renew_and_active_routes_survive_eviction(self):
        data = self.run_ruby(r'''
        url = original[:url]
        11.times { original }
        @media.clock = 800
        status = request(url + '/keepalive').split[1]
        original
        @media.clock = 1900
        check = request(url, nil, 'HEAD').split[1]
        @media.clock += 800
        invalid = [request(url + '/keepalive', 'bytes=0-0'), request(url + '/keepalive', nil, 'HEAD'),
                   request(url + '/keepalive?extra'), request(url.sub('.mkv', '.mp4') + '/keepalive')]
        @media.clock += 400
        puts JSON.generate([status, check, invalid.map { |r| r.split[1] }, request(url, nil, 'HEAD').split[1]])
        ''')
        self.assertEqual(data, ['204', '200', ['404'] * 4, '404'])

    def test_long_running_stream_stays_seekable(self):
        status = self.run_ruby(r'''
        url = original[:url]
        stream = Response.new(200, '0123456789')
        media = @media
        stream.define_singleton_method(:read_body) do |&send|
          10.times do |i|
            media.clock = 300 * i
            send.call(i.to_s)
          end
        end
        @drive.stub(URL, nil, stream)
        request(url)
        @media.clock = 3000
        @drive.stub(URL, 'bytes=7-', Response.new(206, '789', 'bytes 7-9/10'))
        puts JSON.generate(request(url, 'bytes=7-'))
        ''')
        self.assertIn('206 Partial Content', status)
        self.assertTrue(status.endswith('789'))


if __name__ == '__main__':
    unittest.main()
