# Plain source for macOS system Ruby. The decoder comes from IINA and the
# image pipeline uses the system frameworks. No player window or history.
require 'fiddle/import'

module MediaFrames
  extend Fiddle::Importer

  # libmpv uses @rpath references relative to the host app. Resolve its own
  # dependencies by absolute name in the same Frameworks directory only.
  def self.open_library(folder, name, handles = {})
    file = File.join(folder, name)
    raise LoadError unless File.dirname(File.realpath(file)) == folder
    begin
      handles[name] = Fiddle.dlopen(file)
    rescue Fiddle::DLError => error
      dependency = error.message[%r{Library not loaded: @rpath/(lib[\w.+-]+\.dylib)\s}, 1]
      raise unless dependency && !handles.key?(dependency) && handles.size < 128
      handles[dependency] = nil
      open_library(folder, dependency, handles)
      retry
    end
  end

  def self.framework(name)
    "/System/Library/Frameworks/#{name}.framework/#{name}"
  end

  begin
    folder = File.realpath('/Applications/IINA.app/Contents/Frameworks')
    decoder = open_library(folder, 'libmpv.2.dylib')
    image_io = Fiddle.dlopen(framework('ImageIO'))
    graphics = Fiddle.dlopen(framework('CoreGraphics'))
    ffi = Fiddle.dlopen('/usr/lib/libffi.dylib')
    dlload decoder, image_io, graphics, framework('CoreFoundation'), ffi, Fiddle::Handle::DEFAULT
    DRAW_IMAGE = graphics['CGContextDrawImage']
    POINTER = ffi['ffi_type_pointer']
    VOID = ffi['ffi_type_void']
    DOUBLE_FIELDS = ([ffi['ffi_type_double']] * 4 + [0]).pack('J*')
    extern 'unsigned long mpv_client_api_version()'
    exit 10 unless mpv_client_api_version >> 16 == 2 && Fiddle::SIZEOF_VOIDP == 8
    QUALITY = Fiddle::Pointer.new(image_io['kCGImageDestinationLossyCompressionQuality']).ptr
  rescue LoadError, Fiddle::DLError, SystemCallError
    exit 10
  end

  extern 'unsigned int alarm(unsigned int)'
  extern 'void *mpv_create()'
  extern 'int mpv_initialize(void *)'
  extern 'int mpv_set_option_string(void *, const char *, const char *)'
  extern 'int mpv_command(void *, void *)'
  extern 'int mpv_command_ret(void *, void *, void *)'
  extern 'int mpv_get_property(void *, const char *, int, void *)'
  extern 'void *mpv_wait_event(void *, double)'
  extern 'void mpv_free_node_contents(void *)'
  extern 'void mpv_terminate_destroy(void *)'

  # libmpv client API 2: mpv_node union, mpv_node_list and mpv_byte_array.
  Node = struct(['unsigned long long value', 'int format'])
  List = struct(['int num', 'void *values', 'void *keys'])
  Bytes = struct(['void *data', 'size_t size'])
  FFIType = struct(['size_t size', 'unsigned short alignment', 'unsigned short type', 'void *elements'])
  STRING = 1
  INTEGER = 4
  DOUBLE = 5
  MAP = 8
  BYTE_ARRAY = 9
  RESTART = 21

  extern 'int ffi_prep_cif(void *, int, unsigned int, void *, void *)'
  extern 'void ffi_call(void *, void *, void *, void *)'
  extern 'void *CGBitmapContextCreate(void *, size_t, size_t, size_t, size_t, void *, unsigned int)'
  extern 'void CGContextSetInterpolationQuality(void *, int)'
  extern 'void *CGBitmapContextCreateImage(void *)'
  extern 'void *CGDataProviderCreateWithData(void *, void *, size_t, void *)'
  extern 'void *CGColorSpaceCreateDeviceRGB()'
  extern 'void *CGImageCreate(size_t, size_t, size_t, size_t, size_t, void *, unsigned int, void *, void *, int, int)'
  extern 'void *CFDataCreateMutable(void *, long)'
  extern 'long CFDataGetLength(void *)'
  extern 'void *CFDataGetBytePtr(void *)'
  extern 'void *CFStringCreateWithCString(void *, const char *, unsigned int)'
  extern 'void *CFNumberCreate(void *, long, void *)'
  extern 'void *CFDictionaryCreate(void *, void *, void *, long, void *, void *)'
  extern 'void *CGImageDestinationCreateWithData(void *, void *, size_t, void *)'
  extern 'void CGImageDestinationAddImage(void *, void *, void *)'
  extern 'int CGImageDestinationFinalize(void *)'
  extern 'void CFRelease(void *)'

  def self.alloc(type)
    type.new(Fiddle::Pointer.malloc(type.size, Fiddle::RUBY_FREE))
  end

  def self.pixels(node)
    return unless node.format == MAP
    entries = List.new(Fiddle::Pointer.new(node.value))
    return unless (5..64).cover?(entries.num)
    fields = {}
    entries.num.times do |i|
      key = (entries.keys + i * Fiddle::SIZEOF_VOIDP).ptr.to_s
      entry = Node.new(entries.values + i * Node.size)
      fields[key] = case entry.format
                    when INTEGER then entry.value
                    when STRING then Fiddle::Pointer.new(entry.value).to_s
                    when BYTE_ARRAY then Bytes.new(Fiddle::Pointer.new(entry.value))
                    end
    end
    w, h, stride, bytes = fields.values_at('w', 'h', 'stride', 'data')
    return unless %w[bgr0 bgra].include?(fields['format']) && bytes.is_a?(Bytes)
    return unless (1..16384).cover?(w) && (1..16384).cover?(h) && (w*4..131072).cover?(stride)
    return if stride * h > bytes.size || bytes.data.null?
    [bytes.data, w, h, stride]
  end

  # Fiddle only accepts scalar arguments. Describe CGRect's four CGFloat
  # fields to the system libffi so it can pass the rectangle by value on
  # both Apple silicon and Intel, with the same Core Graphics resampling.
  def self.draw(context, image, width, height)
    rect = alloc(FFIType)
    rect.size, rect.alignment, rect.type, rect.elements = 0, 0, 13, DOUBLE_FIELDS # FFI_TYPE_STRUCT
    types = [POINTER, rect.to_ptr.to_i, POINTER].pack('J*')
    cif = Fiddle::Pointer.malloc(64, Fiddle::RUBY_FREE)
    raise 'Cannot prepare CGRect' unless ffi_prep_cif(cif, Fiddle::Function::DEFAULT, 3, VOID, types).zero?
    args = [[context.to_i].pack('J'), [0, 0, width, height].pack('d*'), [image.to_i].pack('J')]
    ffi_call(cif, DRAW_IMAGE, nil, args.pack('p*'))
  end

  # Keep the mpv screenshot alive until ImageIO has copied the JPEG.
  def self.jpeg(data, w, h, stride)
    refs = []
    keep = lambda do |object|
      raise 'Image conversion failed' if object.null?
      refs << object
      object
    end
    source = keep.call(CGDataProviderCreateWithData(nil, data, stride * h, nil))
    space = keep.call(CGColorSpaceCreateDeviceRGB())
    # Little-endian BGRX, with the unused first component skipped.
    image = keep.call(CGImageCreate(w, h, 8, 32, stride, space, 0x2006, source, nil, 0, 0))
    if [w, h].max > 1200
      ratio = 1200.0 / [w, h].max
      width = [(w * ratio).round, 1].max
      height = [(h * ratio).round, 1].max
      context = keep.call(CGBitmapContextCreate(nil, width, height, 8, width * 4, space, 5))
      CGContextSetInterpolationQuality(context, 3) # kCGInterpolationHigh
      draw(context, image, width, height)
      image = keep.call(CGBitmapContextCreateImage(context))
    end
    result = keep.call(CFDataCreateMutable(nil, 0))
    uti = keep.call(CFStringCreateWithCString(nil, 'public.jpeg', 0x08000100))
    out = keep.call(CGImageDestinationCreateWithData(result, uti, 1, nil))
    quality = keep.call(CFNumberCreate(nil, 13, [0.82].pack('d')))
    options = keep.call(CFDictionaryCreate(nil, [QUALITY.to_i].pack('J'), [quality.to_i].pack('J'), 1, nil, nil))
    CGImageDestinationAddImage(out, image, options)
    return if CGImageDestinationFinalize(out).zero?
    length = CFDataGetLength(result)
    CFDataGetBytePtr(result).to_s(length) if length > 0
  ensure
    refs.reverse_each { |ref| CFRelease(ref) }
  end
end

module MediaFrames
  # Sample the center for contrast and exposure. A smaller luminance grid
  # identifies repeated shots without holding full-size frames in memory.
  def self.evaluate(data, w, h, stride, gallery)
    sum = squares = good = n = 0
    (h / 10).step(h - h / 10 - 1, [1, h / 50].max) do |y|
      (w / 12).step(w - w / 12 - 1, [1, w / 75].max) do |x|
        b, g, r = data[y * stride + 4 * x, 3].bytes
        v = b * 0.0722 + g * 0.7152 + r * 0.2126
        sum += v
        squares += v * v
        n += 1
        good += 1 if v > 22 && v < 242
      end
    end
    avg = sum / n
    variance = [0, squares / n - avg * avg].max
    score = Math.sqrt(variance) * 0.65 + good * 44.0 / n - (avg - 118).abs * 0.15
    return [score, nil] unless gallery
    return if avg < 9 || avg > 246 || variance < 9 || score < 3
    sample = Array.new(96) do |i|
      y = (2 * (i / 12) + 1) * h / 16
      x = (2 * (i % 12) + 1) * w / 24
      b, g, r = data[y * stride + x * 4, 3].bytes
      (b + 2 * g + r) / 4
    end
    [score, sample]
  end

  class Capture
    API = MediaFrames
    OPTIONS = {
      'config'=>'no', 'terminal'=>'no', 'input-default-bindings'=>'no',
      'load-scripts'=>'no', 'ytdl'=>'no', 'vo'=>'null', 'audio'=>'no', 'sub'=>'no',
      'sub-auto'=>'no', 'audio-file-auto'=>'no', 'autoload-files'=>'no', 'osc'=>'no',
      'osd-level'=>'0', 'access-references'=>'no', 'load-unsafe-playlists'=>'no',
      'demuxer-lavf-o'=>'protocol_whitelist=file', 'resume-playback'=>'no',
      'save-position-on-quit'=>'no', 'pause'=>'yes', 'hwdec'=>'no',
      'demuxer-max-bytes'=>'8MiB', 'cache'=>'no'
    }.freeze

    def run(path, target, mode)
      gallery = mode == 'gallery'
      resume = Float(mode) if mode && !gallery
      exit 4 if resume && !(1..172800).cover?(resume)
      API.alarm(gallery ? 35 : 20)
      @ctx = API.mpv_create
      exit 5 if @ctx.null?
      opts = OPTIONS.merge(
        'start' => resume ? mode : (gallery ? '14.285714%' : '18%'),
        'hr-seek' => resume ? 'yes' : 'no',
        'vd-lavc-threads' => mode ? '4' : '2'
      )
      opts.each { |key, value| exit 6 if API.mpv_set_option_string(@ctx, key, value) < 0 }
      exit 6 if API.mpv_initialize(@ctx) < 0
      exit 7 unless command('loadfile', path, 'replace')
      exit 8 unless ready(resume ? 16 : 4)
      gallery ? collect_gallery(target) : collect_one(target, resume)
    ensure
      API.mpv_terminate_destroy(@ctx) if @ctx && !@ctx.null?
    end

    def command(*args)
      API.mpv_command(@ctx, (args + [nil]).pack('p*')) >= 0
    end

    def property(key)
      value = [0.0].pack('d')
      return if API.mpv_get_property(@ctx, key, DOUBLE, value) < 0
      n = value.unpack1('d')
      n if n.finite?
    end

    def ready(timeout)
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + timeout
      loop do
        left = deadline - Process.clock_gettime(Process::CLOCK_MONOTONIC)
        return false unless left > 0
        event = API.mpv_wait_event(@ctx, left)[0, 4].unpack1('i')
        return true if event == RESTART
        return false if [0, 1, 7].include?(event) # timeout, shutdown, end-file
      end
    end

    def seek(pos, exact = false, percent = false)
      flag = percent ? 'absolute-percent+keyframes' : (exact ? 'absolute+exact' : 'absolute+keyframes')
      command('seek', format('%.8f', pos), flag) && ready(exact ? 12 : 4)
    end

    def capture(gallery)
      raw = API.alloc(Node)
      args = ['screenshot-raw', 'video', nil].pack('p*')
      return if API.mpv_command_ret(@ctx, args, raw) < 0
      begin
        image = API.pixels(raw)
        return unless image
        assessment = API.evaluate(*image, gallery)
        return unless assessment
        yield(*assessment, image)
      ensure
        API.mpv_free_node_contents(raw)
      end
    end

    def save(target, image)
      return false unless image
      File.open(target, File::WRONLY | File::CREAT | File::EXCL | File::NOFOLLOW, 0600) do |out|
        out.write(image)
      end
      true
    rescue Errno::EEXIST
      false
    end

    def collect_one(target, resume)
      best = nil
      high = -100
      [18, 43, 66, 4].each_with_index do |pos, i|
        break if i > 0 && !seek(pos, false, true)
        if resume
          actual = property('time-pos')
          break unless actual && (actual - resume).abs <= 0.15
        end
        capture(false) do |score, _, image|
          next if score <= high
          best = API.jpeg(*image)
          high = score if best
        end
        break if resume || high > 55
      end
      return false if !resume && high < 3
      save(target, best)
    end

    def gallery_seek(duration, slot, pass, pos)
      precise = duration && (duration < 180 || pass > 0)
      if slot > 0 || pass > 0 || precise
        return false unless seek(pos, precise, !duration)
      end
      return true unless duration && !precise
      tolerance = [5.0, duration / 140].min
      actual = property('time-pos')
      if actual && actual < pos - tolerance
        return false unless seek(pos + tolerance)
        actual = property('time-pos')
      end
      (actual && (actual - pos).abs <= tolerance + 0.05) || seek(pos, true)
    end

    def collect_gallery(target)
      duration = property('duration')
      duration = nil unless duration && duration > 0
      seen = []
      saved = false
      6.times do |slot|
        best = chosen = nil
        high = -100
        cut = (duration || 100.0) * (slot + 1) / 7
        [0, 1, -1].each_with_index do |offset, pass|
          pos = cut + offset * (duration ? [4.0, duration / 70].min : 1.0)
          break unless gallery_seek(duration, slot, pass, pos)
          enough = capture(true) do |score, sample, image|
            nearest = seen.map do |previous|
              sample.zip(previous).sum { |a, b| (a - b).abs } / sample.size
            end.min || 255
            next if nearest < 2
            score -= 25 if nearest < 8
            if score > high
              jpeg = API.jpeg(*image)
              best, high, chosen = jpeg, score, sample if jpeg
            end
            nearest >= 8 && high >= 15
          end
          break if enough
        end
        next unless best
        seen << chosen
        saved = true if save(target.sub(/0\.jpg\z/, "#{slot}.jpg"), best)
      end
      saved
    end
  end
end

if __FILE__ == $PROGRAM_NAME
  begin
    exit 2 unless (2..3).cover?(ARGV.length)
    path, target, mode = ARGV
    exit 2 unless path.start_with?('/') && target.start_with?('/')
    exit 3 if path.end_with?('.icloud')
    stat = File.lstat(path)
    exit 3 unless stat.file? && stat.size > 0 && stat.blocks > 0
    # Ruby's File::Stat doesn't expose Darwin's SF_DATALESS. Check the flags
    # without opening the video, so an iCloud placeholder stays offline.
    flags = IO.popen(['/usr/bin/stat', '-f', '%f', path], &:read)
    exit 3 unless $?.success? && (Integer(flags, 10) & 0x40000000).zero?
    name = File.basename(target)
    valid = case mode
            when nil then /\Acinema-frame-[a-z0-9]+-[a-z0-9]+\.jpg\z/
            when 'gallery' then /\Acinema-frame-gallery-[a-z0-9]+-[a-z0-9]+-0\.jpg\z/
            else
              exit 4 unless mode.match?(/\A\d+(?:\.\d{1,3})?\z/)
              /\Acinema-frame-watch-[a-z0-9]+-[a-z0-9]+-\d+\.jpg\z/
            end
    exit 4 unless valid.match?(name)
    File.umask(0077)
    begin
      Process.setpriority(Process::PRIO_PROCESS, 0, 12)
    rescue Errno::EPERM, Errno::EACCES
      # Hosts may restrict priority changes. Decoding is still serialized.
    end
    exit(MediaFrames::Capture.new.run(path, target, mode) ? 0 : 8)
  rescue SystemCallError, ArgumentError, RuntimeError
    exit 8
  end
end
