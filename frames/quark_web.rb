# First-party Quark web session. Loaded by quark.rb. No browser profile,
# credential files, refresh service or third-party authorization endpoints.
require 'cgi'
require 'time'

module QuarkDAV
  class WebDrive
    PAN = 'https://pan.quark.cn'
    UOP = 'https://uop.quark.cn/cas/ajax/'
    API = 'https://drive-pc.quark.cn/1/clouddrive/'
    URLS = {
      qr: UOP + 'getTokenForQrcodeLogin', poll: UOP + 'getServiceTicketByQrcodeToken',
      account: PAN + '/account/info', member: API + 'member', list: API + 'file/sort',
      play: API + 'file/v2/play', download: API + 'file/download', task: API + 'task'
    }.freeze
    UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 ' \
         '(KHTML, like Gecko) Version/18.0 Safari/605.1.15'
    QUALITY = %w[low normal high super 2k 4k 8k].freeze
    FID = /\A[-A-Za-z0-9_]{1,160}\z/
    class SizeLimit < Failure; end

    def initialize
      @cookies = {}
      @sequence = 0
      @lock = Mutex.new
    end

    attr_reader :identified

    def login
      @identified = false
      stage = 'qr'
      @lock.synchronize { @cookies.clear }
      identity = nil
      params = { client_id: '532', v: '1.2', request_id: SecureRandom.hex(16) }
      result = json(:qr, params)
      token = result.dig('data', 'members', 'token')
      raise Failure, 'network' unless result['status'].to_s == '2000000' && token.is_a?(String) && !token.empty?
      yield 'qr', 'https://su.quark.cn/4_eMHBJ?' + URI.encode_www_form(
        token: token, client_id: '532', ssb: 'weblogin', uc_param_str: '',
        uc_biz_str: 'S:custom|OPT:SAREA@0|OPT:IMMERSIVE@1|OPT:BACK_BTN_STYLE@0'
      )
      stage = 'confirmation'
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 120
      scanned = false
      failures = 0
      while Process.clock_gettime(Process::CLOCK_MONOTONIC) < deadline
        sleep(1.8)
        begin
          reply = json(:poll, params.merge(token: token))
          failures = 0
        rescue Failure => e
          failures += 1
          raise unless e.message == 'network' && failures <= 2
          next
        end
        case reply['status'].to_s
        when '50004001' then next
        when '50004002'
          yield 'scanned', nil unless scanned
          scanned = true
        when '2000000'
          ticket = reply.dig('data', 'members', 'service_ticket')
          raise Failure, 'confirmation' unless ticket.is_a?(String) && !ticket.empty?
          stage = 'exchange'
          account = json(:account, st: ticket, lw: 'scan')
          raise Failure, 'exchange' unless account['success'] == true
          # The profile response is not proof of access to the drive, and
          # the web API can omit a user identifier after a valid sign-in.
          stage = 'access'
          root = json(:list, pdir_fid: '0', _page: 1, _size: 1)
          raise Failure, 'access' unless root.dig('data', 'list').is_a?(Array)
          id = account_id(account) || lookup_account_id
          @identified = !id.nil?
          # An anonymous library key grants no access. With no reliable ID the
          # controller must ask the user to confirm their selection next time.
          identity = id ? Digest::SHA256.hexdigest(id) : SecureRandom.hex(32)
          return identity
        when '50004003' then raise Failure, 'expired'
        else raise Failure, 'confirmation'
        end
      end
      raise Failure, 'expired'
    rescue Failure => e
      raise unless e.message == 'auth'
      raise Failure, stage, cause: nil
    rescue TypeError
      raise Failure, 'network', cause: nil
    ensure
      @lock.synchronize { @cookies.clear } unless identity
    end

    # Persist only first-party web and drive cookies. QR polling cookies,
    # deleted entries and expired cookies do not belong in a saved session.
    COOKIE_DOMAINS = %w[quark.cn pan.quark.cn drive-pc.quark.cn].freeze
    def remember(account)
      require_relative 'quark_keychain'
      now = Time.now.to_i
      rows = @lock.synchronize do
        @cookies.each_with_object([]) do |((domain, path, _), data), saved|
          next unless COOKIE_DOMAINS.include?(domain) && data[:pair]
          next if data[:expires] && data[:expires] <= now
          saved << [domain, path, data[:host_only], data[:expires], data[:pair]]
        end
      end
      raise Failure, 'auth' if rows.empty?
      Keychain.write(account, JSON.generate(version: 1, account: account, identified: @identified, cookies: rows))
    end

    def restore(account)
      require_relative 'quark_keychain'
      @cookies.clear
      @identified = false
      saved = JSON.parse(Keychain.read(account))
      raise Failure, 'auth' unless saved.is_a?(Hash) && saved['version'] == 1 && saved['account'] == account &&
                                   [true, false].include?(saved['identified']) && saved['cookies'].is_a?(Array)
      saved['cookies'].each do |domain, path, host_only, expires, pair|
        raise Failure, 'auth' unless COOKIE_DOMAINS.include?(domain) && [true, false].include?(host_only) &&
                                     path.is_a?(String) && path.start_with?('/') && (expires.nil? || expires.is_a?(Integer)) &&
                                     pair.is_a?(String) && pair.match?(/\A[\w.-]+=[^;\x00-\x1f\x7f]+\z/)
        next if expires && expires <= Time.now.to_i
        @cookies[[domain, path, pair.split('=', 2).first]] = { seq: 0, host_only: host_only, expires: expires, pair: pair }
      end
      raise Failure, 'auth' if cookie_header(URI(URLS[:list])).empty?
      root = json(:list, pdir_fid: '0', _page: 1, _size: 1)
      raise Failure, 'network' unless root.dig('data', 'list').is_a?(Array)
      # The opaque key for a profile without an ID is valid only for this
      # exact saved jar. A new QR login always generates a new key.
      @identified = saved['identified']
      if @identified && (id = lookup_account_id)
        raise Failure, 'auth' unless Digest::SHA256.hexdigest(id) == account
      end
      restored = true
      account
    rescue JSON::ParserError, TypeError
      raise Failure, 'auth', cause: nil
    ensure
      @cookies.clear unless restored
    end

    def children(fid)
      raise Failure, 'invalid' unless fid.is_a?(String) && FID.match?(fid)
      rows = []
      seen = {}
      names = {}
      1.upto(260) do |page|
        result = json(:list, pdir_fid: fid, _page: page, _size: 100, _fetch_total: 1,
                      _fetch_sub_dirs: 0, _sort: 'file_type:asc,updated_at:desc')
        list = result.dig('data', 'list')
        raise Failure, 'network' unless list.is_a?(Array)
        list.each do |row|
          raise Failure, 'unsupported' unless row.is_a?(Hash) && row['file_name'].is_a?(String)
          key = row['fid']
          raise Failure, 'unsupported' unless key.is_a?(String) && FID.match?(key) && !seen[key] && key != fid
          seen[key] = true
          name = row['file_name'].gsub(/&(?:amp|lt|gt|apos|quot|#39|#x27|#34|#x22);/i) do |entity|
            CGI.unescapeHTML(entity.downcase)
          end
          next if name.empty? || name == '.' || name == '..' || name.match?(%r{[/\\\x00-\x1f\x7f]})
          dir = [true, 1].include?(row['dir']) || (row['file_type'] == 0 && row['file'] != true)
          next unless dir || (!name.start_with?('.') && VIDEO.match?(name))
          raise Failure, 'unsupported' if names[name]
          names[name] = true
          rows << { fid: key, name: name, dir: dir, size: dir ? 0 : row['size'].to_s.to_i }
        end
        total = result.dig('metadata', '_total').to_s.to_i
        return rows if total.positive? ? seen.size >= total : list.length < 100
        raise Failure, 'network' if list.empty?
      end
      raise Failure, 'limit'
    rescue TypeError
      raise Failure, 'network', cause: nil
    end

    def sources(fid)
      raise Failure, 'invalid' unless fid.is_a?(String) && FID.match?(fid)
      variants = []
      begin
        reply = json(:play, {}, fid: fid, resolutions: 'normal,low,high,super,2k,4k', supports: 'fmp4,m3u8,mp4')
        variants = reply.dig('data', 'video_list')
      rescue Failure => e
        raise unless e.message == 'network'
      end
      online = []
      if variants.is_a?(Array)
        variants.each do |variant|
          next unless permitted?(variant) && permitted?(info = variant['video_info'])
          begin
            uri = media_uri(info['url'])
          rescue Failure
            next
          end
          next unless uri.host.match?(/\A(?:[a-z0-9-]+\.)+(?:drive|pds)\.quark\.cn\z/i)
          if variant['trans_status'] == 'raw' && uri.host.start_with?('video-play-')
            return { original: uri.to_s }
          end
          next unless variant['trans_status'] == 'success'
          online << info.merge('url' => uri.to_s, 'resolution' => variant['resolution'])
        end
      end
      begin
        data = json(:download, {}, fids: [fid])['data']
        url = download_url(data, fid)
        if !url && data.is_a?(Hash) && data['task_id']
          12.times do
            sleep(0.45)
            task = json(:task, task_id: data['task_id'], retry_index: 0)['data']
            break unless task.is_a?(Hash) && task['status'] != 3
            url = download_url(task, fid)
            break if url
          end
        end
        raise Failure, 'unsupported' unless url
        { original: media_uri(url).to_s }
      rescue SizeLimit
        raise Failure, 'unsupported' if online.empty?
        online.sort_by! { |v| [-(QUALITY.index(v['resolution']) || -1), -v['width'].to_s.to_i] }
        { online: online }
      end
    rescue TypeError
      raise Failure, 'network', cause: nil
    end

    def stream(url, range)
      raise Failure, 'invalid' if range && !range.match?(/\Abytes=(?:\d{1,20}-\d{0,20}|-\d{1,20})\z/)
      uri = media_uri(url)
      5.times do
        uri = request(uri, nil, true, range) do |response|
          case response.code.to_i
          when 200, 206, 416 then return yield response, uri.to_s
          when 301, 302, 303, 307, 308
            location = response['location']
            raise Failure, 'unsupported' if location.to_s.empty?
            media_uri(uri.merge(location).to_s)
          when 401, 403 then raise Failure, 'auth'
          when 404, 410 then raise Failure, 'missing'
          else raise Failure, 'network'
          end
        end
      end
      raise Failure, 'unsupported'
    rescue URI::Error
      raise Failure, 'unsupported', cause: nil
    end

    private

    # Only consider identifiers issued by the account service. Display
    # names, mobile numbers, tokens and the contents of a folder aren't IDs.
    def account_id(account, member: false)
      return unless member || account['success'] == true
      data = account['data']
      return unless data.is_a?(Hash)
      keys = %w[user_id uid userId account_id accountId openid open_id]
      keys = %w[user_id uid userId account_id id openid accountId open_id] unless member
      candidates = [data, data['user_info'], data['userInfo'], data['identity']]
      candidates.grep(Hash).each do |row|
        keys.each do |key|
          value = row[key]
          next unless value.is_a?(String) || value.is_a?(Integer)
          text = value.to_s
          return text if text.match?(%r{\A[a-zA-Z0-9_./=+:-]{1,256}\z}) && !%w[0 -1 null undefined].include?(text)
        end
      end
      nil
    end

    def lookup_account_id
      # Profile enrichment is optional. It must not discard a session that
      # has already proved it can list the drive.
      queries = { account: { fr: 'pc', platform: 'pc' },
                  member: { fetch_identity: 'true', fetch_subscribe: 'true', _ch: 'home' } }
      queries.each do |kind, params|
        id = account_id(json(kind, params), member: kind == :member)
        return id if id
      rescue Failure, TypeError
        next
      end
      nil
    end

    def permitted?(v)
      v.is_a?(Hash) && %w[accessable accessible available].none? { |k| [false, 0, '0', 'false'].include?(v[k]) }
    end

    def download_url(data, fid)
      item = data.is_a?(Array) ? data.first : data
      return unless item.is_a?(Hash)
      item = item.dig('task_resp', 'data', 0) || item.dig('data', 0) unless item['download_url']
      return unless item.is_a?(Hash)
      raise Failure, 'unsupported' if item['fid'] && item['fid'] != fid
      item['download_url']
    end

    def media_uri(url)
      raise Failure, 'unsupported' unless url.is_a?(String) && url.bytesize <= 32_768 && !url.match?(/[\s\\]/)
      # Some official links advertise HTTP. Upgrade before any network access.
      uri = URI.parse(url.sub(/\Ahttp:\/\//i, 'https://'))
      raise Failure, 'unsupported' unless uri.is_a?(URI::HTTPS) && uri.port == 443 && !uri.userinfo &&
                                          !uri.fragment && uri.host.to_s.match?(/\A(?:[a-z0-9-]+\.)+quark\.cn\z/i)
      uri
    rescue URI::Error
      raise Failure, 'unsupported', cause: nil
    end

    def json(kind, params, payload = nil)
      uri = URI.parse(URLS.fetch(kind))
      drive = uri.host == 'drive-pc.quark.cn'
      params = { pr: 'ucpro', fr: 'pc', uc_param_str: '' }.merge(params) if drive
      uri.query = URI.encode_www_form(params)
      Timeout.timeout(12) do
        request(uri, payload, false, nil) do |response|
          status = response.code.to_i
          raise Failure, 'auth' if [401, 403].include?(status)
          raise Failure, 'missing' if [404, 410].include?(status)
          body = ''.b
          response.read_body do |part|
            raise Failure, 'network' if body.bytesize + part.bytesize > 8 * 1024 * 1024
            body << part
          end
          raise Failure, 'network' unless body.force_encoding('UTF-8').valid_encoding?
          data = JSON.parse(body)
          raise Failure, 'network' unless data.is_a?(Hash)
          code = (data['code'] || data['errno']).to_s
          state = data.fetch('status', 0).to_s
          if status != 200 || (drive && (code != '0' || !%w[0 200].include?(state)))
            raise Failure, 'auth' if [state, code].any? { |s| %w[401 403].include?(s) } ||
                                     data['message'].to_s.match?(/login|auth|登录|登陆/i)
            raise SizeLimit, 'unsupported' if [:download, :task].include?(kind) && code == '23018'
            raise Failure, 'network'
          end
          data
        end
      end
    rescue JSON::ParserError, Timeout::Error, EncodingError
      raise Failure, 'network', cause: nil
    end

    def request(uri, payload, media, range)
      http = CDN.new(uri.host, 443, nil)
      http.use_ssl = true
      http.verify_mode = OpenSSL::SSL::VERIFY_PEER
      http.open_timeout = 8
      http.write_timeout = 8
      http.read_timeout = media ? 14 : 9
      http.max_retries = 0
      headers = { 'Origin' => PAN, 'Referer' => PAN + '/', 'User-Agent' => UA,
                  'Accept-Encoding' => 'identity', 'Accept' => media ? '*/*' : 'application/json, text/plain, */*' }
      seq, cookie = @lock.synchronize { [@sequence += 1, cookie_header(uri)] }
      headers['Cookie'] = cookie unless cookie.empty?
      headers['Range'] = range if range
      req = (payload ? Net::HTTP::Post : Net::HTTP::Get).new(uri.request_uri, headers)
      if payload
        req['Content-Type'] = 'application/json;charset=UTF-8'
        req.body = JSON.generate(payload)
      end
      http.request(req) do |response|
        unless media
          @lock.synchronize do
            Array(response.get_fields('set-cookie')).each { |line| store_cookie(uri, line, seq) }
          end
        end
        # Do not let Net::HTTP drain a redirect or a partially consumed stream.
        return yield response
      end
    rescue IOError, SystemCallError, SocketError, OpenSSL::SSL::SSLError, Timeout::Error, Net::ProtocolError
      raise Failure, 'network', cause: nil
    end

    # Only the API endpoints can change this in-memory jar. Keep a tombstone
    # for deletions so a slow directory response cannot restore an old cookie.
    def store_cookie(uri, line, seq)
      pair, *flags = line.split(';')
      name, value = pair.to_s.split('=', 2)
      return unless value && name.match?(/\A[\w.-]+\z/) && !value.match?(/[\x00-\x1f\x7f]/)
      attrs = {}
      flags.each do |flag|
        key, val = flag.strip.split('=', 2)
        attrs[key.to_s.downcase] = val.to_s
      end
      host_only = !attrs.key?('domain')
      domain = host_only ? uri.host : attrs['domain'].downcase.sub(/\A\./, '')
      return unless domain == 'quark.cn' || domain == uri.host
      path = attrs['path'].to_s
      path = uri.path.sub(/\/[^\/]*\z/, '') unless path.start_with?('/')
      path = '/' if path.empty?
      key = [domain, path, name]
      return if @cookies[key] && @cookies[key][:seq] > seq
      expires = if attrs['max-age'].to_s.match?(/\A-?\d+\z/)
                  Time.now.to_i + attrs['max-age'].to_i
                elsif attrs['expires']
                  Time.httpdate(attrs['expires']).to_i rescue nil
                end
      @cookies[key] = { seq: seq, host_only: host_only, expires: expires, pair: value.empty? ? nil : pair }
    end

    def cookie_header(uri)
      now = Time.now.to_i
      cookies = []
      @cookies.each do |(domain, path, _), data|
        next unless data[:pair] && (!data[:expires] || data[:expires] > now)
        next unless domain == uri.host || (!data[:host_only] && uri.host.end_with?('.' + domain))
        next unless uri.path == path || uri.path.start_with?(path.end_with?('/') ? path : path + '/')
        cookies << [path.length, data[:pair]]
      end
      cookies.sort_by { |length, _| -length }.map(&:last).join('; ')
    end
  end
end
