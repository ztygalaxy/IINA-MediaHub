# The global plugin owns one login. Standard Ruby executes a fresh process so
# macOS frameworks are initialized outside the forked playback relay. Control
# requests stay on a private Unix socket. Only playback uses loopback HTTP.
require_relative 'quark' unless defined?(QuarkDAV::DirectoryListing)

module QuarkDAV
  class WebTree
    include DirectoryListing

    def initialize(drive)
      @drive = drive
      @cache = {}
      @lock = Mutex.new
    end

    def entries(fid)
      now = Process.clock_gettime(Process::CLOCK_MONOTONIC)
      saved = @lock.synchronize { @cache[fid] }
      return saved.last if saved && saved.first > now
      rows = @drive.children(fid).to_h { |row| [row[:name], row] }
      @lock.synchronize do
        @cache.shift if @cache.size >= 256
        @cache[fid] = [now + 30, rows]
      end
      rows
    end

    def resolve(path)
      path.split('/').reduce({ fid: '0', dir: true }) do |parent, name|
        raise Failure, 'missing' unless parent[:dir]
        entries(parent[:fid]).fetch(name) { raise Failure, 'missing' }
      end
    end

    def children(path)
      folder = resolve(path)
      raise Failure, 'missing' unless folder[:dir]
      entries(folder[:fid]).map { |name, row| [name, row[:dir]] }
    end
  end

  class Session
    def self.directory(key)
      raise Failure, 'invalid' unless key.is_a?(String) && key.match?(/\A[0-9a-f]{48}\z/)
      File.join('/tmp', 'mediahub-quark-' + key)
    end

    def self.start(owner, controller, id, restore = nil)
      raise Failure, 'runtime' unless id.is_a?(String) && id.match?(/\A[a-z0-9-]{1,64}\z/) &&
                                      File.binread(controller, 128) == id
      raise Failure, 'invalid' if restore && !(restore.is_a?(String) && restore.match?(/\A[a-f0-9]{64}\z/))
      key = SecureRandom.hex(24)
      dir = directory(key)
      Dir.mkdir(dir, 0700)
      begin
        socket = UNIXServer.new(File.join(dir, 'control'))
        # Pass only the profile identifier, out of the process argument list.
        if restore
          reader, writer = IO.pipe
          writer.write(restore)
          writer.close
        end
        Process.spawn('/usr/bin/ruby', '--disable-gems', '--', __FILE__, owner.to_s, controller, id,
                      3 => socket, in: reader || File::NULL, out: File::NULL, err: File::NULL, pgroup: true)
        { ok: true, session: key }
      rescue StandardError
        cleanup(dir)
        raise Failure, 'runtime'
      ensure
        socket&.close
        reader&.close
        writer&.close
      end
    end

    def self.cleanup(dir)
      File.unlink(File.join(dir, 'control')) if File.socket?(File.join(dir, 'control'))
      Dir.rmdir(dir)
    rescue SystemCallError
      nil
    end

    def self.request(data)
      dir = directory(data['session'])
      stat = File.lstat(dir)
      raise Failure, 'auth' unless stat.directory? && stat.owned? && (stat.mode & 077).zero?
      UNIXSocket.open(File.join(dir, 'control')) do |socket|
        socket.puts(JSON.generate(data.slice('action', 'path')))
        raw = socket.gets(32 * 1024 * 1024)
        raise Failure, 'auth' unless raw
        raise Failure, 'limit' unless raw.end_with?("\n")
        JSON.parse(raw)
      end
    rescue SystemCallError
      raise Failure, 'auth'
    end

    def initialize(control, drive, owner, controller, id)
      @control, @drive, @owner, @controller, @id = control, drive, owner, controller, id
      @tree = WebTree.new(drive)
      @status = { ok: true, state: 'pending' }
      @deadline = now + 170
    end

    def now
      Process.clock_gettime(Process::CLOCK_MONOTONIC)
    end

    def scan_code
      @drive.login do |state, text|
        @status = if state == 'qr'
                    require_relative 'quark_qr'
                    { ok: true, state: 'qr', image: QR.render(text) }
                  else
                    { ok: true, state: 'scanned' }
                  end
      end
    end

    def login(restore)
      account = restore ? @drive.restore(restore) : scan_code
      raise Failure, 'unsupported' unless account.is_a?(String) && account.match?(/\A[a-f0-9]{64}\z/)
      listener = TCPServer.new('127.0.0.1', 0)
      @media = WebMedia.new(@drive, "127.0.0.1:#{listener.addr[1]}")
      @listener = listener
      @status = { ok: true, state: 'ready', account: account, identified: @drive.identified }
    rescue Failure => e
      @status = { ok: false, error: e.message }
    rescue LoadError, StandardError
      @status = { ok: false, error: 'network' }
    end

    def perform(action, path)
      return @status if action == 'status'
      raise Failure, 'auth' unless @status[:state] == 'ready'
      if action == 'activate'
        @deadline = nil
        return { ok: true }
      end
      if action == 'remember'
        raise Failure, 'auth' if @deadline || File.binread(@controller, 128) != @id
        @drive.remember(@status[:account])
        return { ok: true }
      end
      raise Failure, 'invalid' unless path.is_a?(String) && path.bytesize <= 8192 &&
                                      path.split('/', -1).all? { |p| !p.empty? && p != '.' && p != '..' && !p.match?(/[\\\x00-\x1f\x7f]/) }
      # Browsing or scanning can take longer than a QR code's lifetime.
      @deadline = now + 1800 if @deadline
      case action
      when 'browse' then @tree.browse(path)
      when 'scan' then { ok: true, files: @tree.list(path, true) }
      when 'play'
        entry = @tree.resolve(path)
        raise Failure, 'missing' if entry[:dir] || !VIDEO.match?(path)
        @media.open_video(entry[:fid], entry[:name], entry[:size])
      else raise Failure, 'invalid'
      end
    end

    def control_request(client)
      result = begin
        data = JSON.parse(Timeout.timeout(3) { client.gets(32_768) })
        if data['action'] == 'close'
          client.puts('{"ok":true}')
          @closed = true
          return
        end
        Timeout.timeout(data['action'] == 'scan' ? 895 : 27) { perform(data['action'], data['path']) }
      rescue Failure => e
        { ok: false, error: e.message }
      rescue StandardError
        { ok: false, error: 'network' }
      end
      client.puts(JSON.generate(result))
    end

    def stream_request(client)
      method, path, headers = Timeout.timeout(5) do
        verb, target, version = client.gets(1024).to_s.split
        raise Failure unless %w[GET HEAD].include?(verb) && %w[HTTP/1.0 HTTP/1.1].include?(version)
        fields = {}
        64.times do
          line = client.gets(4096)
          raise Failure unless line && line.end_with?("\r\n")
          break if line == "\r\n"
          key, value = line.split(':', 2)
          key = key.downcase
          raise Failure if !value || fields.key?(key)
          fields[key] = value.strip
        end
        raise Failure if fields.size >= 64 || fields['host'] != "127.0.0.1:#{@listener.addr[1]}" ||
                         fields['origin'] || fields['sec-fetch-site'] || fields['transfer-encoding'] ||
                         fields['content-length'].to_i != 0
        [verb, target, fields]
      end
      @media.serve(client, method, path, headers['range'])
    rescue Failure, Timeout::Error
      client.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
    end

    def run(restore = nil)
      workers = []
      Thread.new { login(restore) }
      until @closed || (@deadline && now > @deadline)
        Process.kill(0, @owner)
        break if File.binread(@controller, 128) != @id
        workers.select!(&:alive?)
        ready = IO.select([@control, @listener].compact, nil, nil, 1)
        next unless ready
        ready.first.each do |server|
          client = server.accept
          if workers.size >= (server == @control ? 16 : 12)
            client.close
            next
          end
          workers << Thread.new(client, server == @control) do |socket, control|
            control ? control_request(socket) : stream_request(socket)
          rescue IOError, SystemCallError
            # The user cancelled or the player moved to a new range.
          ensure
            socket.close
          end
        end
      end
    rescue Errno::ESRCH, Errno::ENOENT
      # IINA exited or discarded this plugin's temporary folder.
    ensure
      @listener&.close
      @control.close
    end
  end
end

if __FILE__ == $PROGRAM_NAME
  control = UNIXServer.for_fd(3)
  dir = File.dirname(control.path)
  begin
    require_relative 'quark_web'
    require_relative 'quark_media'
    QuarkDAV::Session.new(control, QuarkDAV::WebDrive.new, Integer(ARGV[0]), ARGV[1], ARGV[2]).run(STDIN.read(64))
  ensure
    QuarkDAV::Session.cleanup(dir)
  end
end
