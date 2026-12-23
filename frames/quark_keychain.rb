# Loaded only for an explicit save, restore or removal. Use Security.framework
# inside the Ruby helper so the cookie jar never crosses the plugin bridge.
require 'fiddle/import'

module QuarkDAV
  module Keychain
    extend Fiddle::Importer
    dlload '/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation',
           '/System/Library/Frameworks/Security.framework/Security'
    extern 'void *CFStringCreateWithCString(void *, const char *, unsigned int)'
    extern 'void *CFDataCreate(void *, const void *, long)'
    extern 'long CFDataGetLength(void *)'
    extern 'void *CFDataGetBytePtr(void *)'
    extern 'void *CFDictionaryCreate(void *, void *, void *, long, void *, void *)'
    extern 'void CFRelease(void *)'
    extern 'int SecItemAdd(void *, void *)'
    extern 'int SecItemCopyMatching(void *, void *)'
    extern 'int SecItemUpdate(void *, void *)'
    extern 'int SecItemDelete(void *)'

    SERVICE = 'top.tyzhang.plugin.iinamediahub.quark'
    NOT_FOUND = -25_300
    DUPLICATE = -25_299
    LIMIT = 65_536
    LIB = Fiddle::Handle::DEFAULT

    def self.constant(name)
      Fiddle::Pointer.new(LIB[name.to_s]).ptr
    end

    def self.dictionary(fields)
      keys = fields.keys.map { |key| constant(key).to_i }.pack('J*')
      values = fields.values.map(&:to_i).pack('J*')
      dict = CFDictionaryCreate(nil, keys, values, fields.size,
                                LIB['kCFTypeDictionaryKeyCallBacks'], LIB['kCFTypeDictionaryValueCallBacks'])
      raise Failure, 'keychain' if dict.null?
      yield dict
    ensure
      CFRelease(dict) if dict && !dict.null?
    end

    def self.item(account)
      raise Failure, 'invalid' unless account.is_a?(String) && account.match?(/\A[a-f0-9]{64}\z/)
      service = CFStringCreateWithCString(nil, SERVICE, 0x08000100)
      name = CFStringCreateWithCString(nil, account, 0x08000100)
      raise Failure, 'keychain' if service.null? || name.null?
      yield kSecClass: constant(:kSecClassGenericPassword), kSecAttrService: service,
            kSecAttrAccount: name, kSecAttrSynchronizable: constant(:kCFBooleanFalse)
    ensure
      [service, name].compact.each { |ptr| CFRelease(ptr) unless ptr.null? }
    end

    def self.write(account, bytes)
      raise Failure, 'keychain' unless (1..LIMIT).cover?(bytes.bytesize)
      data = CFDataCreate(nil, bytes, bytes.bytesize)
      raise Failure, 'keychain' if data.null?
      item(account) do |query|
        fields = { kSecValueData: data, kSecAttrAccessible: constant(:kSecAttrAccessibleWhenUnlockedThisDeviceOnly) }
        status = dictionary(query.merge(fields)) { |q| SecItemAdd(q, nil) }
        if status == DUPLICATE
          status = dictionary(query) { |q| dictionary(fields) { |attrs| SecItemUpdate(q, attrs) } }
        end
        raise Failure, 'keychain' unless status.zero?
      end
    ensure
      CFRelease(data) if data && !data.null?
    end

    def self.read(account)
      item(account) do |query|
        output = Fiddle::Pointer.malloc(Fiddle::SIZEOF_VOIDP, Fiddle::RUBY_FREE)
        status = dictionary(query.merge(kSecReturnData: constant(:kCFBooleanTrue))) { |q| SecItemCopyMatching(q, output) }
        raise Failure, 'auth' if status == NOT_FOUND
        raise Failure, 'keychain' unless status.zero?
        data = output.ptr
        raise Failure, 'keychain' if data.null?
        length = CFDataGetLength(data)
        raise Failure, 'auth' unless (1..LIMIT).cover?(length)
        CFDataGetBytePtr(data).to_s(length)
      ensure
        CFRelease(data) if data && !data.null?
      end
    end

    def self.delete(account)
      item(account) do |query|
        status = dictionary(query) { |q| SecItemDelete(q) }
        raise Failure, 'keychain' unless status.zero? || status == NOT_FOUND
      end
    end
  end
end
