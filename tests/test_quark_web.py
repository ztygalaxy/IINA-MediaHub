"""Quark web session and HTTP boundaries, using only in-process fake responses."""
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
RUBY = '/usr/bin/ruby'
FIXTURE = r'''
class Reply
  attr_reader :code
  def initialize(body, code = 200, cookies = [], location = nil)
    @body = body.is_a?(String) ? body : JSON.generate(body)
    @code, @cookies, @location = code.to_s, cookies, location
  end
  def read_body
    yield @body.b
  end
  def get_fields(header)
    @cookies if header == 'set-cookie'
  end
  def [](header)
    @location if header == 'location'
  end
end

# Intercept before Net::HTTP opens a socket, including unexpected calls.
class QuarkDAV::CDN
  def request(req)
    raise unless use_ssl? && verify_mode == OpenSSL::SSL::VERIFY_PEER && port == 443 && !proxy?
    raise unless req['Accept-Encoding'] == 'identity' && req['Origin'] == 'https://pan.quark.cn'
    raise unless req['Referer'] == 'https://pan.quark.cn/'
    uri = URI("https://#{address}#{req.path}")
    params = URI.decode_www_form(uri.query.to_s).to_h
    yield $reply.call(uri, req, params)
    raise 'must not drain response'
  end
end

def expect_failure(expected)
  yield
  raise 'unexpected success'
rescue QuarkDAV::Failure => e
  raise unless e.message == expected
end

def success(data, cookies = [])
  Reply.new({code: 0, status: 200, data: data}, 200, cookies)
end

def variant(state, resolution, url, fields = {})
  {trans_status: state, resolution: resolution, video_info: {url: url}.merge(fields)}
end

MEDIA = 'https://video-play-a.drive.quark.cn/video'
drive = QuarkDAV::WebDrive.new
def drive.sleep(_); end
'''


@unittest.skipUnless(sys.platform == 'darwin' and Path(RUBY).is_file(), 'Requires macOS Ruby')
class WebDriveTest(unittest.TestCase):
    def check_ruby(self, body):
        run = subprocess.run([RUBY, '--disable-gems', '-I', str(ROOT / 'frames'), '-rquark',
                              '-rquark_web', '-e', FIXTURE + body], capture_output=True, timeout=8)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(run.stdout + run.stderr, b'')

    def test_login_qr_ticket_and_cookie_scope(self):
        self.check_ruby(r'''
        polls = [50_004_001, 50_004_002, 50_004_002, 2_000_000]
        request_id = nil
        $reply = lambda do |uri, req, params|
          raise unless req.method == 'GET'
          case uri.path
          when '/cas/ajax/getTokenForQrcodeLogin'
            raise unless uri.host == 'uop.quark.cn' && !req['cookie'] && params['client_id'] == '532'
            request_id = params.fetch('request_id')
            Reply.new({status: 2_000_000, data: {members: {token: 'a+b/?='}}}, 200, ['cas=X; Path=/'])
          when '/cas/ajax/getServiceTicketByQrcodeToken'
            raise unless uri.host == 'uop.quark.cn' && req['cookie'] == 'cas=X'
            raise unless params['request_id'] == request_id && params['token'] == 'a+b/?='
            Reply.new({status: polls.shift, data: {members: {service_ticket: 'ticket'}}})
          when '/account/info'
            raise unless uri.host == 'pan.quark.cn' && params['st'] == 'ticket' && !req['cookie']
            Reply.new({success: true, data: {uid: 42}}, 200, [
              'shared=abc=; Domain=.quark.cn; Secure; HttpOnly; Path=/',
              'scoped=1; Domain=quark.cn; Path=/1/clouddrive/file',
              'expired=2; Domain=quark.cn; Max-Age=0; Path=/',
              'bad=3; Domain=cn; Path=/', 'host=4; Path=/'
            ])
          when '/1/clouddrive/file/sort'
            raise unless uri.host == 'drive-pc.quark.cn' && req['cookie'] == 'scoped=1; shared=abc='
            raise unless params['pdir_fid'] == '0' && params['_size'] == '1'
            success({list: []})
          when '/video'
            raise unless req['cookie'] == 'shared=abc='
            Reply.new('x', 200, ['shared=media; Domain=quark.cn; Path=/'])
          else raise
          end
        end
        events = []
        hash = drive.login { |state, value| events << [state, value] }
        raise unless hash == Digest::SHA256.hexdigest('42') && polls.empty?
        qr = URI(events[0][1])
        raise unless events.map(&:first) == %w[qr scanned] && events[1].last.nil?
        raise unless qr.scheme == 'https' && qr.host == 'su.quark.cn' &&
                     URI.decode_www_form(qr.query).to_h['token'] == 'a+b/?='
        2.times { drive.stream(MEDIA, nil) { |res, _| raise unless res.code == '200' } }
        ''')

    def test_keychain_restore_scopes_cookies_and_rechecks_access(self):
        self.check_ruby(r'''
        require 'quark_keychain'
        module QuarkDAV::Keychain
          def self.write(account, bytes)
            @saved = bytes
          end
          def self.read(account)
            @saved
          end
        end
        account_id = nil
        authorized = true
        requests = []
        $reply = lambda do |uri, req, params|
          requests << uri.path
          case uri.path
          when '/cas/ajax/getTokenForQrcodeLogin'
            Reply.new({status: 2_000_000, data: {members: {token: 'qr'}}}, 200, ['uop=temp; Path=/'])
          when '/cas/ajax/getServiceTicketByQrcodeToken'
            Reply.new({status: 2_000_000, data: {members: {service_ticket: 'ticket'}}})
          when '/account/info'
            data = {success: true, data: {uid: account_id}}
            next Reply.new(data) unless params['st']
            Reply.new(data, 200, ['web=only; Path=/', 'shared=abc=; Domain=.quark.cn; Path=/',
              'dead=old; Max-Age=0; Domain=.quark.cn; Path=/', 'gone=; Domain=.quark.cn; Path=/'])
          when '/1/clouddrive/member' then success({})
          when '/1/clouddrive/file/sort'
            raise unless req['cookie'] == 'shared=abc=' && params['_size'] == '1'
            authorized ? success({list: []}) : Reply.new({}, 401)
          else raise
          end
        end
        account = drive.login {}
        drive.remember(account)
        vault = QuarkDAV::Keychain
        saved = vault.read(account)
        raise if saved.match?(/uop=temp|dead=old|gone=|ticket/)
        requests.clear
        restored = QuarkDAV::WebDrive.new
        raise unless restored.restore(account) == account && !restored.identified
        raise unless requests == ['/1/clouddrive/file/sort']
        authorized = false
        expect_failure('auth') { restored.restore(account) }
        raise unless restored.send(:cookie_header, URI(MEDIA)).empty?
        requests.clear
        expect_failure('auth') { restored.restore('b' * 64) }
        cookies = JSON.parse(saved).fetch('cookies')
        [['quark.cn', '/', false, 1, 'old=only'], ['wrong.invalid', '/', false, nil, 'bad=1'],
         ['quark.cn', '/', false, nil, "bad=1\r\nSomething: x"]].each do |bad|
          vault.write(account, JSON.generate(version: 1, account: account, identified: false, cookies: [bad]))
          expect_failure('auth') { restored.restore(account) }
        end
        raise unless requests.empty?
        account_id = 'user-1'
        authorized = true
        account = drive.login {}
        drive.remember(account)
        raise unless restored.restore(account) == account && restored.identified
        account_id = 'user-2'
        expect_failure('auth') { restored.restore(account) }
        raise unless restored.send(:cookie_header, URI(MEDIA)).empty?
        ''')

    def test_expiry_cancellation_and_unknown_identity(self):
        self.check_ruby(r'''
        status = 50_004_003
        account = {nickname: 'not-an-identifier'}
        $reply = lambda do |uri, req, params|
          case uri.path
          when '/cas/ajax/getTokenForQrcodeLogin'
            raise if req['cookie']
            Reply.new({status: 2_000_000, data: {members: {token: 'ok'}}}, 200, ['tmp=1; Path=/'])
          when '/cas/ajax/getServiceTicketByQrcodeToken'
            Reply.new({status: status, data: {members: {service_ticket: 'ok'}}})
          when '/account/info'
            Reply.new({success: true, data: params.key?('st') ? {} : account})
          when '/1/clouddrive/file/sort' then success({list: []})
          when '/1/clouddrive/member' then success({member_type: 'NORMAL', id: 'not-a-user-id'})
          else raise
          end
        end
        expect_failure('expired') { drive.login {} }
        drive.login { break }
        status = 2_000_000
        first = drive.login {}
        raise if drive.identified || !first.match?(/\A[a-f0-9]{64}\z/) || first == drive.login {}
        account = {user_id: 'account-2'}
        raise unless drive.login {} == Digest::SHA256.hexdigest('account-2')
        ''')

    def test_login_validates_access_even_if_the_profile_is_incomplete(self):
        self.check_ruby(r'''
        mode = :member
        $reply = lambda do |uri, req, params|
          case uri.path
          when '/cas/ajax/getTokenForQrcodeLogin'
            Reply.new({status: '2000000', data: {members: {token: 'ok'}}})
          when '/cas/ajax/getServiceTicketByQrcodeToken'
            Reply.new({status: '2000000', data: {members: mode == :ticket ? {} : {service_ticket: 'ok'}}})
          when '/account/info'
            next Reply.new({}, 403) unless params.key?('st')
            Reply.new({success: mode != :exchange, data: {nickname: 'only display name'}})
          when '/1/clouddrive/file/sort'
            next Reply.new({}, 401) if mode == :access
            success({list: []})
          when '/1/clouddrive/member'
            raise unless params.fetch('fetch_identity') == 'true'
            next Reply.new({}, 403) if mode == :missing
            success({identity: {user_id: 'opaque+/='}})
          else raise
          end
        end
        raise unless drive.login {} == Digest::SHA256.hexdigest('opaque+/=') && drive.identified
        mode = :missing
        raise unless drive.login {}.length == 64 && !drive.identified
        mode = :ticket
        expect_failure('confirmation') { drive.login {} }
        mode = :access
        expect_failure('access') { drive.login {} }
        mode = :exchange
        expect_failure('exchange') { drive.login {} }
        ''')

    def test_browse_does_not_publish_an_incomplete_or_ambiguous_page(self):
        self.check_ruby(r'''
        first = [{fid: 'x', file_name: '影视 &amp; 家庭', dir: true}, {fid: 'i', file_name: 'a.pdf'},
                 {fid: 'y', file_name: '.private.mp4'}, {fid: 'a', file_name: '../bad.mp4'}]
        last = [{fid: 'z', file_name: '春天 +#?%.MP4', size: '786'}]
        $reply = lambda do |uri, req, params|
          raise unless uri.host == 'drive-pc.quark.cn' && uri.path == '/1/clouddrive/file/sort'
          raise unless req.method == 'GET' && params['pdir_fid'] == '0' && params['pr'] == 'ucpro'
          page = params['_page'].to_i
          raise unless page <= 2
          Reply.new({code: 0, data: {list: page == 1 ? first : last}, metadata: {_total: 5}})
        end
        raise unless drive.children('0') == [
          {fid: 'x', name: '影视 & 家庭', dir: true, size: 0},
          {fid: 'z', name: '春天 +#?%.MP4', dir: false, size: 786}
        ]
        last = []
        expect_failure('network') { drive.children('0') }
        last = [{fid: 'z', file_name: '影视 & 家庭', dir: true}]
        expect_failure('unsupported') { drive.children('0') }
        last = first
        expect_failure('unsupported') { drive.children('0') }
        expect_failure('invalid') { drive.children('../') }
        ''')

    def test_raw_or_download_before_authorized_online_variants(self):
        self.check_ruby(r'''
        variants = [variant('success', 'low', MEDIA), variant('raw', '4k', MEDIA, accessable: 0),
                    variant('raw', 'high', MEDIA + '?source=raw')]
        download = nil
        $reply = lambda do |uri, req, params|
          raise unless uri.host == 'drive-pc.quark.cn'
          case uri.path
          when '/1/clouddrive/file/v2/play'
            raise unless req.method == 'POST' && JSON.parse(req.body)['fid'] == 'film'
            success({video_list: variants})
          when '/1/clouddrive/file/download'
            raise unless req.method == 'POST' && JSON.parse(req.body)['fids'] == ['film']
            download || raise
          when '/1/clouddrive/task'
            raise unless req.method == 'GET' && params['task_id'] == 'job'
            success({status: 2, data: [{download_url: MEDIA + '?download=1'}]})
          else raise
          end
        end
        raise unless drive.sources('film') == {original: MEDIA + '?source=raw'}
        variants.pop
        download = success({task_id: 'job'})
        raise unless drive.sources('film') == {original: MEDIA + '?download=1'}
        variants += [variant('waiting', '4k', MEDIA), variant('success', '4k', MEDIA).merge(available: false),
                     variant('success', '8k', 'https://evil.invalid/'), variant('success', '2k', MEDIA, width: 1800),
                     variant('success', '2k', MEDIA, width: 2000), variant('success', 'high', MEDIA)]
        download = Reply.new({code: 23018}, 400)
        choices = drive.sources('film').fetch(:online)
        raise unless choices.map { |v| v['resolution'] } == %w[2k 2k high low] && choices.first['width'] == 2000
        download = Reply.new({code: 23019}, 400)
        expect_failure('network') { drive.sources('film') }
        download = Reply.new({code: 23018}, 403)
        expect_failure('auth') { drive.sources('film') }
        download = success([{fid: 'wrong', download_url: MEDIA}])
        expect_failure('unsupported') { drive.sources('film') }
        download = success([{download_url: 'https://quark.cn.evil.invalid/'}])
        expect_failure('unsupported') { drive.sources('film') }
        ''')

    def test_media_range_redirects_and_block_result(self):
        self.check_ruby(r'''
        target = '/asset'
        hops = 0
        $reply = lambda do |uri, req, _|
          raise unless req['Range'] == 'bytes=73-' && req.method == 'GET'
          hops += 1
          case uri.path
          when '/video' then Reply.new('', 302, [], target)
          when '/asset' then Reply.new('part', 206)
          else raise
          end
        end
        check = drive.stream(MEDIA, 'bytes=73-') { |res, url| [res.code, url] }
        raise unless check == ['206', 'https://video-play-a.drive.quark.cn/asset'] && hops == 2
        ['//outside.invalid/', 'https://quark.cn.evil.invalid/', 'https://cdn.quark.cn:444/',
         'https://user@cdn.quark.cn/', 'https://cdn.quark.cn/#hash', 'http://127.0.0.1/', 'file:///tmp'].each do |value|
          target = value
          hops = 0
          expect_failure('unsupported') { drive.stream(MEDIA, 'bytes=73-') { raise } }
          raise unless hops == 1
        end
        target = MEDIA
        hops = 0
        expect_failure('unsupported') { drive.stream(MEDIA, 'bytes=73-') { raise } }
        raise unless hops == 5
        expect_failure('invalid') { drive.stream(MEDIA, "bytes=0-\r\nCookie: 1") { raise } }
        ''')

    def test_cookie_refresh_order_and_authentication_errors(self):
        self.check_ruby(r'''
        started, finish = Queue.new, Queue.new
        $reply = lambda do |uri, req, params|
          case params['pdir_fid']
          when 'old'
            started << true
            finish.pop
            success({list: []}, ['session=old; Domain=quark.cn; Path=/'])
          when 'new' then success({list: []}, ['session=new; Domain=quark.cn; Path=/'])
          when 'check'
            raise unless req['cookie'] == 'session=new'
            Reply.new({code: 401, message: 'private'}, 200)
          when 'invalid' then Reply.new('private')
          when 'redirect' then Reply.new('', 302, [], 'https://elsewhere.invalid/')
          else raise
          end
        end
        t = Thread.new { drive.children('old') }
        started.pop
        drive.children('new')
        finish << true
        t.value
        expect_failure('auth') { drive.children('check') }
        expect_failure('network') { drive.children('invalid') }
        expect_failure('network') { drive.children('redirect') }
        ''')


if __name__ == '__main__':
    unittest.main()
