# Render the phone login link locally using the same Core Image filter as the
# standalone Mac helper. No third-party QR service, temporary image or browser.
require 'fiddle/import'
require 'base64'

module QuarkDAV
  module QR
    extend Fiddle::Importer
    dlload '/usr/lib/libobjc.A.dylib',
           '/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics',
           '/System/Library/Frameworks/CoreImage.framework/CoreImage'
    extern 'void *objc_getClass(const char *)'
    extern 'void *sel_registerName(const char *)'
    extern 'void *objc_autoreleasePoolPush()'
    extern 'void objc_autoreleasePoolPop(void *)'
    extern 'void *CFStringCreateWithCString(void *, const char *, unsigned int)'
    extern 'void CFRelease(void *)'
    extern 'void *CGColorSpaceCreateDeviceRGB()'
    DEFAULT = Fiddle::Handle::DEFAULT
    RGBA8 = Fiddle::Pointer.new(DEFAULT['kCIFormatRGBA8'])[0,4].unpack1('i')
    SOFTWARE = Fiddle::Pointer.new(DEFAULT['kCIContextUseSoftwareRenderer']).ptr
    extern 'long CFDataGetLength(void *)'
    extern 'void *CFDataGetBytePtr(void *)'

    # All arguments are pointers or pointer-sized integers. Use a fixed
    # signature for each selector arity (objc_msgSend is not variadic on arm64).
    MSG = (2..6).map do |arity|
      Fiddle::Function.new(Fiddle::Handle::DEFAULT['objc_msgSend'], [Fiddle::TYPE_VOIDP] * arity, Fiddle::TYPE_VOIDP)
    end

    def self.call(receiver, name, *args)
      object = receiver.is_a?(String) ? objc_getClass(receiver) : receiver
      raise Failure, 'runtime' if object.null?
      MSG.fetch(args.size).call(object, sel_registerName(name), *args)
    end

    def self.render(text)
      pool = objc_autoreleasePoolPush()
      strings = ['CIQRCodeGenerator', 'inputMessage'].map { |s| CFStringCreateWithCString(nil, s, 0x08000100) }
      filter = call('CIFilter', 'filterWithName:', strings.first)
      data = call('NSData', 'dataWithBytes:length:', text, text.bytesize)
      call(filter, 'setValue:forKey:', data, strings.last)
      flag = call('NSNumber', 'numberWithBool:', 1)
      config = call('NSDictionary', 'dictionaryWithObject:forKey:', flag, SOFTWARE)
      context = call('CIContext', 'contextWithOptions:', config)
      space = CGColorSpaceCreateDeviceRGB()
      png = call(context, 'PNGRepresentationOfImage:format:colorSpace:options:',
                 call(filter, 'outputImage'), RGBA8, space, call('NSDictionary', 'dictionary'))
      raise Failure, 'runtime' if png.null? || !(1..65_536).cover?(CFDataGetLength(png))
      bytes = CFDataGetBytePtr(png).to_s(CFDataGetLength(png))
      'data:image/png;base64,' + Base64.strict_encode64(bytes)
    ensure
      CFRelease(space) if space
      strings&.each { |s| CFRelease(s) }
      objc_autoreleasePoolPop(pool) if pool
    end
  end
end
