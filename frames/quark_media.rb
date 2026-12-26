# In-process playback for the web login. Only opaque loopback paths are exposed
# to mpv. The drive owns credentials, CDN requests and redirect validation.
module QuarkDAV
  class WebMedia
    TTL = 20 * 60
    MAX_SESSIONS = 12
    MAX_ASSETS = 40_000
    MAX_MANIFEST = 6 * 1024 * 1024
    Session = Struct.new(:expires, :files, :lock, :manifest_bytes)
    Entry = Struct.new(:url, :size, :body, :lock)
    MIME = {
      'm3u8' => 'application/vnd.apple.mpegurl', 'mp4' => 'video/mp4',
      'm4s' => 'video/iso.segment', 'ts' => 'video/mp2t', 'aac' => 'audio/aac',
      'vtt' => 'text/vtt', 'webvtt' => 'text/vtt', 'm4a' => 'audio/mp4'
    }.freeze

    def initialize(drive, host)
      @drive, @host = drive, host
      @sessions = {}
      @lock = Mutex.new
    end

    def open_video(fid, filename, size)
      raise Failure, 'invalid' unless filename.is_a?(String) && VIDEO.match?(filename)
      source = @drive.sources(fid)
      if source[:original]
        raise Failure, 'unsupported' unless size.is_a?(Integer) && size.positive?
        entry = Entry.new(source[:original], size)
        @drive.stream(entry.url, 'bytes=0-0') do |res, _|
          check_range(res, 'bytes=0-0', size)
          read_exact(res, 1)
        end
        return register(session, 'video' + File.extname(filename).downcase, entry, false)
      end

      # A failed variant must leave no routes accessible to the next one.
      Array(source[:online]).each do |info|
        begin
          ctx = session
          ext, entry = probe_online(ctx, info)
          return register(ctx, 'video.' + ext, entry, true)
        rescue Failure => e
          raise if e.message == 'auth'
        rescue URI::Error, IOError, SystemCallError, Timeout::Error
          next
        end
      end
      raise Failure, 'unsupported'
    end

    def serve(socket, method, route, range)
      sent = false
      match = %r{\A/([a-f0-9]{32})/((?:video|\d+)\.([a-z0-9]+))(/keepalive)?\z}.match(route)
      unless match && %w[GET HEAD].include?(method) &&
             (!match[4] || (method == 'GET' && !range && match[2].start_with?('video.'))) &&
             (!range || range.match?(/\Abytes=(?:\d{1,20}-\d{0,20}|-\d{1,20})\z/))
        return error(socket, '404 Not Found')
      end
      ctx, entry = lookup(match[1], match[2])
      return error(socket, '404 Not Found') unless entry
      # lookup renews the whole session, including all nested HLS assets.
      return socket.write(KEEPALIVE_REPLY) if match[4]
      ext = match[3]
      if ext == 'm3u8'
        # Only readers of this particular nested playlist wait for its fetch.
        entry.lock.synchronize do
          entry.body ||= fetch_manifest(ctx, entry.url)
          entry.size ||= entry.body.bytesize
        end
      end
      if entry.size && (entry.body || method == 'HEAD' || range)
        first, length = bounds(range, entry.size)
        return error(socket, '416 Range Not Satisfiable', entry.size) unless length.positive?
        if entry.body || method == 'HEAD'
          sent = true
          headers(socket, ext, entry.size, first, length, range)
          socket.write(entry.body.byteslice(first, length)) if method == 'GET'
          return
        end
      end
      @drive.stream(entry.url, range) do |res, _|
        return error(socket, '416 Range Not Satisfiable') if range && res.code == '416'
        if range
          total, first, length = check_range(res, range, entry.size)
        else
          validate_media(res)
          total = length = res.content_length
          raise Failure unless res.code == '200' && (!entry.size || length == entry.size)
        end
        sent = true
        headers(socket, ext, total, first, length, range)
        # Return through Net::HTTP's block so it won't drain an entire segment.
        return if method == 'HEAD'
        refresh_at = now + TTL / 2
        res.read_body do |chunk|
          raise Failure if length && (length -= chunk.bytesize).negative?
          socket.write(chunk)
          # One original-file GET can outlive the idle timeout. A later seek
          # should still resolve its route while the player is reading data.
          if now >= refresh_at
            @lock.synchronize { ctx.expires = now + TTL }
            refresh_at = now + TTL / 2
          end
        end
      end
    rescue StandardError
      # The player closes old requests on seek. Never append an error to media.
      error(socket, '502 Bad Gateway') unless sent
    end

    private

    def now
      Process.clock_gettime(Process::CLOCK_MONOTONIC)
    end

    def session
      Session.new(nil, {}, Mutex.new, 0)
    end

    def register(ctx, name, entry, transcoded)
      token = SecureRandom.hex(16)
      ctx.files[name] = entry
      @lock.synchronize do
        @sessions.delete_if { |_, s| s.expires <= now }
        if @sessions.size >= MAX_SESSIONS
          @sessions.delete(@sessions.min_by { |_, s| s.expires }.first)
        end
        ctx.expires = now + TTL
        @sessions[token] = ctx
      end
      { ok: true, url: "http://#{@host}/#{token}/#{name}", transcoded: transcoded }
    end

    def lookup(token, name)
      @lock.synchronize do
        ctx = @sessions[token]
        return unless ctx
        if ctx.expires <= now
          @sessions.delete(token)
          return
        end
        entry = ctx.lock.synchronize { ctx.files[name] }
        ctx.expires = now + TTL if entry
        [ctx, entry]
      end
    end

    def error(socket, status, size = nil)
      unsatisfied = size ? "Content-Range: bytes */#{size}\r\n" : ''
      socket.write("HTTP/1.1 #{status}\r\nConnection: close\r\n#{unsatisfied}Content-Length: 0\r\n\r\n")
    rescue IOError, SystemCallError
      nil
    end

    def headers(socket, ext, total, first, length, range)
      status = range ? '206 Partial Content' : '200 OK'
      lines = ["HTTP/1.1 #{status}", 'Connection: close', 'Cache-Control: no-store',
               'Accept-Ranges: bytes', "Content-Type: #{MIME.fetch(ext, 'application/octet-stream')}"]
      lines << "Content-Length: #{length}" if length
      lines << "Content-Range: bytes #{first}-#{first + length - 1}/#{total}" if range
      socket.write(lines.join("\r\n") + "\r\n\r\n")
    end

    def bounds(range, total)
      return [0, total] unless range
      a, b = range.delete_prefix('bytes=').split('-', -1)
      first = a.empty? ? [0, total - b.to_i].max : a.to_i
      last = a.empty? || b.empty? ? total - 1 : [b.to_i, total - 1].min
      [first, last - first + 1]
    end

    def validate_media(res)
      raise Failure, 'unsupported' if res['content-type'].to_s.match?(/html|json|xml|mpegurl/i)
    end

    def check_range(res, range, expected = nil)
      validate_media(res)
      match = %r{\Abytes (\d{1,20})-(\d{1,20})/(\d{1,20})\z}.match(res['content-range'])
      raise Failure, 'unsupported' unless res.code == '206' && match
      total = match[3].to_i
      first, length = bounds(range, total)
      unless length.positive? && (!expected || total == expected) && first == match[1].to_i &&
             first + length - 1 == match[2].to_i && (!res.content_length || res.content_length == length)
        raise Failure, 'unsupported'
      end
      [total, first, length]
    end

    def read_exact(res, length)
      body = ''.b
      res.read_body do |chunk|
        raise Failure, 'unsupported' if body.bytesize + chunk.bytesize > length
        body << chunk
      end
      raise Failure, 'unsupported' unless body.bytesize == length
      body
    end

    def probe_online(ctx, info)
      url = checked(info['url'])
      range = 'bytes=0-1023'
      @drive.stream(url, range) do |res, base|
        format = info['format'] || info['file_format']
        if res['content-type'].to_s.match?(/mpegurl/i) || format.to_s.match?(/m3u8|hls/i)
          return playlist(manifest(ctx, res, base)) if res.code == '200'
          raise Failure, 'unsupported' unless res.code == '206'
        else
          total, _, length = check_range(res, range)
          data = read_exact(res, length)
          return ['mp4', Entry.new(url, total)] unless data.start_with?('#EXTM3U', "\xef\xbb\xbf#EXTM3U".b)
        end
      end
      playlist(fetch_manifest(ctx, url))
    end

    def playlist(body)
      ['m3u8', Entry.new(nil, body.bytesize, body, Mutex.new)]
    end

    def fetch_manifest(ctx, url)
      @drive.stream(url, nil) { |res, base| return manifest(ctx, res, base) }
    end

    def checked(raw, base = nil)
      raise Failure, 'unsupported' unless raw.is_a?(String) && !raw.empty?
      u = base ? URI.join(base, raw) : URI.parse(raw)
      unless %w[http https].include?(u.scheme) && u.port == u.default_port && !u.userinfo && !u.fragment &&
             u.host.to_s.match?(/\A(?:[a-z0-9-]+\.)+(?:drive|pds)\.quark\.cn\z/i)
        raise Failure, 'unsupported'
      end
      u.to_s.sub(/\Ahttp:/, 'https:')
    end

    def asset(files, index, raw, base, type)
      url = checked(raw, base)
      ext = type || URI.parse(url).path[/\.(mp4|m4s|m3u8|ts|aac|vtt|webvtt|m4a)\z/i, 1]&.downcase || 'ts'
      raise Failure, 'unsupported' if index + files.size >= MAX_ASSETS
      local = "#{index + files.size}.#{ext}"
      files[local] = Entry.new(url, nil, nil, ext == 'm3u8' ? Mutex.new : nil)
      local
    end

    def manifest(ctx, res, base)
      length = res.content_length
      raise Failure, 'unsupported' unless res.code == '200' && (!length || length <= MAX_MANIFEST)
      text = ''.b
      res.read_body do |chunk|
        raise Failure, 'unsupported' if text.bytesize + chunk.bytesize > MAX_MANIFEST
        text << chunk
      end
      text.force_encoding('UTF-8')
      raise Failure, 'unsupported' if length && length != text.bytesize
      raise Failure, 'unsupported' unless text.valid_encoding? && !text.include?("\0")
      text.delete_prefix!("\uFEFF")
      raise Failure, 'unsupported' unless text.match?(/\A#EXTM3U\r?\n/)
      # Publish the rewritten playlist's routes together, only after every
      # reference has been checked. Bound cached nested playlists as a group.
      ctx.lock.synchronize do
        raise Failure, 'unsupported' if ctx.manifest_bytes + text.bytesize > MAX_MANIFEST
        files = {}
        body = rewrite(text) { |raw, type| asset(files, ctx.files.size, raw, base, type) }
        raise Failure, 'unsupported' if files.empty?
        ctx.files.merge!(files)
        ctx.manifest_bytes += text.bytesize
        body
      end
    end

    def rewrite(text)
      lines = []
      nested = false
      text.each_line do |raw|
        line = raw.strip
        next if line.empty?
        unless line.start_with?('#')
          lines << yield(line, nested ? 'm3u8' : nil)
          nested = false
          next
        end
        next unless line.start_with?('#EXT')
        next if line.match?(/\A#EXT-X-(?:SESSION-DATA|CONTENT-STEERING|DEFINE|DATERANGE)/)
        nested = true if line.start_with?('#EXT-X-STREAM-INF:')
        if line.match?(/URI\s*=/i)
          type = case line
                 when /\A#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF|RENDITION-REPORT):/ then 'm3u8'
                 when /\A#EXT-X-(?:KEY|SESSION-KEY):/ then 'key'
                 when /\A#EXT-X-MAP:/ then 'mp4'
                 end
          line = line.gsub(/\bURI="([^"]+)"/) { "URI=\"#{yield($1, type)}\"" }
          raise Failure, 'unsupported' if line.gsub(/\bURI="\d+\.[a-z0-9]+"/, '').match?(/URI\s*=/i)
        end
        raise Failure, 'unsupported' if line.match?(%r{https?:|file:|data:|//|\r}i)
        lines << line
      end
      raise Failure, 'unsupported' if lines.length < 3
      (lines.join("\n") + "\n").b
    end
  end
end
