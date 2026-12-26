# Read-only quarkDav client. The mount URL stays out of argv, logs, player
# history and redirects returned to the player. Requires only macOS Ruby.
require 'net/http'
require 'digest/sha2'
require 'openssl'
require 'ipaddr'
require 'json'
require 'rexml/parsers/pullparser'
require 'securerandom'
require 'socket'
require 'timeout'

module QuarkDAV
  class Failure < StandardError; end
  VIDEO = /\.(?:m[k4]v|mp4|mov|avi|webm|wmv|flv|mpeg|mpg|ts|m2ts|mts|vob|3gp|ogv)\z/i
  LOOPBACK = %w[localhost 127.0.0.1].freeze
  KEEPALIVE_REPLY = "HTTP/1.1 204 No Content\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n".freeze

  # Ruby 2.6 uses @address for TLS verification and the Host header. Check
  # the actual connected peer before sending any HTTP data on a CDN hop.
  class CDN < Net::HTTP
    RESERVED = %w[0.0.0.0/8 100.64.0.0/10 192.0.0.0/24
                  224.0.0.0/3 ::/96 64:ff9b::/96 2002::/16 ff00::/8].map { |s| IPAddr.new(s) }
    SYNTHETIC = %w[198.18.0.0/15 2001:2::/48].map { |s| IPAddr.new(s) }

    def self.allowed_peer?(ip, host)
      return false if ip.private? || ip.link_local? || ip.loopback? || RESERVED.any? { |block| block.include?(ip) }
      # Some macOS network extensions represent external hosts with synthetic
      # addresses. Only accept Quark/UC names after TLS verification in that case.
      return true unless SYNTHETIC.any? { |block| block.include?(ip) }
      host.match?(/\A(?:[a-z0-9-]+\.)*(?:quark|uc)\.cn\z/i)
    end

    private

    def on_connect
      ip = IPAddr.new(@socket.io.peeraddr[3]).native
      raise Failure, 'unsupported' unless self.class.allowed_peer?(ip, @address)
    end
  end

  module DirectoryListing
    MAX_DIRECTORIES = 4096
    SCAN_WORKERS = 3

    def browse(path)
      folders = []
      files = []
      children(path).each do |name, dir|
        if dir
          folders << name
        elsif VIDEO.match?(name) && !name.start_with?('.')
          files << name
        end
        raise Failure, 'limit' if folders.size + files.size > 25_000
      end
      { ok: true, folders: folders, files: files }
    end

    # Keep a bounded number of directory reads in flight. Consume in directory order
    # so a failed request never replaces the previous index with a partial one.
    def each_directory(pending)
      queue = Queue.new
      workers = Array.new(SCAN_WORKERS) do
        Thread.new do
          loop do
            dir, reply = queue.pop
            begin
              reply << children(dir)
            rescue StandardError => e
              reply << e
            end
          end
        end
      end
      active = []
      until pending.empty? && active.empty?
        while active.size < SCAN_WORKERS && !pending.empty?
          task = [pending.shift, Queue.new]
          active << task
          queue << task
        end
        dir, reply = active.shift
        rows = reply.pop
        raise rows if rows.is_a?(Exception)
        yield dir, rows
      end
    ensure
      workers&.each(&:kill)
      workers&.each(&:join)
    end

    def list(path, recursive)
      pending = [path]
      result = []
      count = 1
      each_directory(pending) do |dir, rows|
        rows.each do |name, folder|
          child = dir.empty? ? name : dir + '/' + name
          if folder
            if recursive
              count += 1
              raise Failure, 'limit' if count > MAX_DIRECTORIES
              pending << child
            else
              result << name
            end
          elsif recursive && VIDEO.match?(name) && !name.start_with?('.')
            result << child
          end
          raise Failure, 'limit' if result.length > 25_000
        end
      end
      result
    end
  end

  class Drive
    include DirectoryListing

    def initialize(url)
      raise Failure, 'invalid' unless url.is_a?(String) && url.bytesize <= 4096 &&
                                      !url.match?(/[\s\\]|%(?![a-f0-9]{2})/i)
      @base = URI.parse(URI::DEFAULT_PARSER.escape(url, /[^[:ascii:]]/))
      raise Failure, 'invalid' unless @base.is_a?(URI::HTTP) && !@base.host.to_s.empty? &&
                                      @base.port.between?(1, 65_535) && !@base.userinfo && !@base.query && !@base.fragment &&
                                      (@base.scheme == 'https' || LOOPBACK.include?(@base.host))
      parts = @base.path.sub(%r{/\z}, '').split('/', -1).drop(1).map { |s| URI::DEFAULT_PARSER.unescape(s) }
      raise Failure, 'invalid' unless parts.all? { |s| segment?(s) } && parts[-2] == 'dav' &&
                                      parts.last.length.between?(6, 64) && !parts.last.match?(/[\s?#]/)
      # Only the explicit local DAV endpoint can negotiate an alternate stream.
      # Check the input before URI normalization drops an explicit default port.
      @local_play = url.match?(%r{\Ahttp://127\.0\.0\.1:#{@base.port}/dav/[^/]+/?\z})
      @base.path = '/' + encode(parts)
      @budget = 32 * 1024 * 1024
      @budget_lock = Mutex.new
    rescue URI::Error
      raise Failure, 'invalid'
    end

    def id
      Digest::SHA256.hexdigest(@base.normalize.to_s)[0, 24]
    end

    def segment?(s)
      s.valid_encoding? && !s.empty? && s != '.' && s != '..' && !s.match?(%r{[/\\\x00-\x1f\x7f]})
    end

    def encode(parts)
      parts.map { |s| URI.encode_www_form_component(s).gsub('+', '%20') }.join('/')
    end

    def target(path)
      raise Failure, 'invalid' unless path.is_a?(String) && path.bytesize <= 8192 &&
                                      path.split('/', -1).all? { |s| segment?(s) }
      uri = @base.dup
      uri.path += '/' + encode(path.split('/'))
      uri
    end

    def request(uri, verb, headers, hops = 0, probe: false, &block)
      if hops > 0
        raise Failure, 'unsupported' unless hops <= 4 && uri.is_a?(URI::HTTPS) && uri.host &&
                                            uri.port == 443 && !uri.userinfo && !uri.fragment &&
                                            !LOOPBACK.include?(uri.host)
      end
      host = uri.scheme == 'http' ? '127.0.0.1' : uri.hostname
      http = (hops.zero? ? Net::HTTP : CDN).new(host, uri.port, nil)
      http.use_ssl = uri.scheme == 'https'
      http.verify_mode = OpenSSL::SSL::VERIFY_PEER if http.use_ssl?
      http.open_timeout = 8
      http.read_timeout = 15
      http.max_retries = 0
      req = verb.new(uri.request_uri, headers.merge('Accept-Encoding' => 'identity'))
      negotiate = probe && @local_play && hops.zero? && uri == @video &&
                  verb == Net::HTTP::Get && req['Range'] == 'bytes=0-0'
      # Set this on the request only, never on headers forwarded to a CDN.
      req['X-MediaHub-Play'] = '1' if negotiate
      http.request(req) do |res|
        case res.code.to_i
        when 401, 403 then raise Failure, 'auth'
        when 404, 410 then raise Failure, 'missing'
        when 301, 302, 303, 307, 308
          # Never resolve a relative redirect against the private mount URL.
          raise Failure, 'unsupported' if verb == Net::HTTP::Propfind
          return request(URI.parse(res['location'].to_s), verb, headers, hops + 1, &block)
        when 200, 206, 207 then return yield res
        when 409
          # Accept only a stream identifier. The service cannot select a host,
          # port, path, or arbitrary file type for the player to open.
          stream = /\A([0-9a-f]{32})\.(m3u8|mp4)\z/.match(res['X-MediaHub-Stream'].to_s)
          raise Failure, 'unsupported' unless negotiate && stream
          return "http://127.0.0.1:#{@base.port}/#{stream[1]}/video.#{stream[2]}"
        when 405, 416 then raise Failure, 'unsupported'
        else raise Failure, 'network'
        end
      end
    end

    # quarkDav emits the requested item first, then its immediate children.
    # Treat display names as single segments. Never use href as a request URL.
    def entries(path, depth = '1')
      xml = ''.b
      request(target(path), Net::HTTP::Propfind, 'Depth' => depth) do |res|
        raise Failure, 'unsupported' unless res.code == '207'
        res.read_body do |chunk|
          remaining = @budget_lock.synchronize { @budget -= chunk.bytesize }
          raise Failure, 'limit' if remaining < 0 || xml.bytesize + chunk.bytesize > 12 * 1024 * 1024
          xml << chunk
        end
      end
      xml.force_encoding('UTF-8')
      raise Failure, 'unsupported' if !xml.valid_encoding? || xml.include?('<!') || xml.include?("\0")
      parser = REXML::Parsers::PullParser.new(xml)
      stack = []
      rows = []
      row = nil
      finished = false
      while parser.has_next?
        event = parser.pull
        case event.event_type
        when :start_element
          tag = event[0].split(':').last
          raise Failure, 'unsupported' if stack.length > 12 || (stack.empty? && tag != 'multistatus')
          stack << tag
          row = Hash.new('') if tag == 'response'
          row['dir'] = true if row && tag == 'collection'
        when :text
          row[stack.last] += event[1] if row && %w[href displayname getcontentlength status].include?(stack.last)
        when :end_element
          case stack.pop
          when 'multistatus' then finished = true
          when 'response'
            raise Failure, 'unsupported' unless row['status'].match?(%r{\AHTTP/\d\.\d 200\b})
            rows << [URI::DEFAULT_PARSER.unescape(row['href']).sub(%r{/\z}, ''),
                     row['displayname'], row['dir'] == true, row['getcontentlength'].to_i]
            row = nil
          end
        end
      end
      raise Failure, 'unsupported' unless finished && stack.empty? && !rows.empty?
      rows
    rescue REXML::ParseException
      raise Failure, 'unsupported'
    end

    def children(dir)
      rows = entries(dir)
      parent, _, collection = rows.shift
      raise Failure, 'unsupported' unless collection && !parent.empty?
      rows.map do |href, name, folder, _|
        raise Failure, 'unsupported' unless segment?(name) && href == parent + '/' + name
        [name, folder]
      end
    end

    def open_video(path)
      raise Failure, 'invalid' unless path.is_a?(String) && VIDEO.match?(path)
      _, name, folder, @size = entries(path, '0').first
      raise Failure, 'unsupported' if folder || name != path.split('/').last || @size <= 0
      @video = target(path)
      stream('GET', 'bytes=0-0', probe: true) do |res|
        received = 0
        res.read_body do |chunk|
          received += chunk.bytesize
          raise Failure, 'unsupported' if received > 1
        end
        raise Failure, 'unsupported' unless received == 1
        nil # Original bytes verified. Only a negotiated stream returns a URL.
      end
    end

    def stream(method, range, probe: false)
      headers = range ? { 'Range' => range } : {}
      request(@video, method == 'HEAD' ? Net::HTTP::Head : Net::HTTP::Get, headers, probe: probe) do |res|
        length = @size
        if range
          a, b = range.delete_prefix('bytes=').split('-', -1)
          first = a.empty? ? [0, @size - b.to_i].max : a.to_i
          last = a.empty? || b.empty? ? @size - 1 : [b.to_i, @size - 1].min
          length = last - first + 1
          raise Failure, 'unsupported' unless res.code == '206' && length.positive? &&
                                              res['content-range'] == "bytes #{first}-#{last}/#{@size}"
        elsif res.code != '200' || res.content_length != @size
          raise Failure, 'unsupported'
        end
        raise Failure, 'unsupported' if res.content_length && res.content_length != length
        yield res, length
      end
    end
  end

  class Relay
    IDLE_TIMEOUT = 15 * 60

    def initialize(drive, path)
      @drive = drive
      @server = TCPServer.new('127.0.0.1', 0)
      @host = "127.0.0.1:#{@server.addr[1]}"
      @route = "/#{SecureRandom.hex(16)}/video#{File.extname(path).downcase}"
      @deadline = now + 45
    end

    def now
      Process.clock_gettime(Process::CLOCK_MONOTONIC)
    end

    def url
      "http://#{@host}#{@route}"
    end

    def serve(socket)
      sent = false
      method, route, headers = Timeout.timeout(5) do
        verb, target = socket.gets(2048).to_s.split
        fields = {}
        64.times do
          line = socket.gets(2048)
          raise Failure unless line && line.end_with?("\r\n")
          break if line == "\r\n"
          key, value = line.split(':', 2)
          fields[key.downcase] = value.strip
        end
        [verb, target, fields]
      end
      range = headers['range']
      keepalive = method == 'GET' && !range && route == @route + '/keepalive'
      unless %w[GET HEAD].include?(method) && (route == @route || keepalive) &&
             headers['host'] == @host && !headers['origin'] && !headers['sec-fetch-site'] &&
             (!range || range.match?(/\Abytes=(?:\d{1,20}-\d{0,20}|-\d{1,20})\z/))
        return socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n")
      end
      accepted = true
      return socket.write(KEEPALIVE_REPLY) if keepalive
      @drive.stream(method, range) do |res, length|
        status = range ? '206 Partial Content' : '200 OK'
        lines = ["HTTP/1.1 #{status}", 'Connection: close', 'Accept-Ranges: bytes',
                 'Cache-Control: no-store', 'Content-Type: application/octet-stream',
                 "Content-Length: #{length}"]
        lines << "Content-Range: #{res['content-range']}" if range
        sent = true
        socket.write(lines.join("\r\n") + "\r\n\r\n")
        unless method == 'HEAD'
          res.read_body do |chunk|
            length -= chunk.bytesize
            raise Failure if length.negative?
            socket.write(chunk)
          end
        end
      end
    rescue IOError, SystemCallError
      # mpv closes its old HTTP connection whenever the user seeks.
    rescue StandardError
      socket.write_nonblock("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n", exception: false) unless sent
    ensure
      @deadline = now + IDLE_TIMEOUT if accepted
      socket.close
    end

    def run(owner)
      workers = []
      loop do
        Process.kill(0, owner) # Check that IINA still exists without sending a signal.
        workers.select!(&:alive?)
        break if workers.empty? && now >= @deadline
        if IO.select([@server], nil, nil, 1)
          client = @server.accept
          if workers.length < 4
            workers << Thread.new(client) { |socket| serve(socket) }
          else
            client.close
          end
        end
      end
    ensure
      @server.close
    end
  end

  def self.perform(data)
    if data['action'] == 'forget'
      require_relative 'quark_keychain'
      Keychain.delete(data['account'])
      return [{ ok: true }]
    end
    if data.key?('session')
      require_relative 'quark_session'
      return [Session.request(data)]
    end
    drive = Drive.new(data['url'])
    path = data.fetch('path', '')
    case data['action']
    when 'browse' then [drive.browse(path).merge(id: drive.id)]
    when 'scan' then [{ ok: true, files: drive.list(path, true) }]
    when 'play'
      stream = drive.open_video(path)
      return [{ ok: true, url: stream, transcoded: true }] if stream
      relay = Relay.new(drive, path)
      [{ ok: true, url: relay.url }, relay]
    else raise Failure, 'invalid'
    end
  end
end

if __FILE__ == $PROGRAM_NAME
  begin
    exit 2 unless ARGV.size == 1 && File.basename(ARGV[0]).match?(/\Amediahub-quark-[a-z0-9-]+\.json\z/)
    relay = ready = nil
    owner = Process.ppid
    File.open(ARGV[0], File::RDWR | File::NOFOLLOW) do |file|
      stat = file.stat
      exit 2 unless stat.file? && stat.owned? && stat.nlink == 1 && stat.size <= 32_768
      file.chmod(0600)
      body = file.read
      file.truncate(0)
      file.rewind
      begin
        data = JSON.parse(body)
        if data['action'] == 'play' && !data.key?('session')
          # IINA's exec queue waits for its child to exit. Fork before touching
          # networking, and release that queue as soon as the relay is ready.
          reader, ready = IO.pipe
          if fork
            ready.close
            exit(reader.read(1) == '1' ? 0 : 1)
          end
          reader.close
          Process.setsid
          STDIN.reopen(File::NULL)
          STDOUT.reopen(File::NULL, 'w')
          STDERR.reopen(File::NULL, 'w')
        end
        if %w[login restore].include?(data['action'])
          require_relative 'quark_session'
          controller = File.join(File.dirname(file.path), 'mediahub-active-controller')
          restore = data['account'] if data['action'] == 'restore'
          raise QuarkDAV::Failure, 'invalid' if data['action'] == 'restore' && !restore
          result = QuarkDAV::Session.start(owner, controller, data['controller'], restore)
        else
          result, relay = Timeout.timeout(data['action'] == 'scan' ? 900 : 30) { QuarkDAV.perform(data) }
        end
      rescue QuarkDAV::Failure => e
        result = { ok: false, error: e.message }
      rescue StandardError
        result = { ok: false, error: 'network' }
      end
      file.write(JSON.generate(result))
    end
    if ready
      ready.write('1')
      ready.close
    end
    relay.run(owner) if relay
  rescue StandardError
    exit 1
  end
end
