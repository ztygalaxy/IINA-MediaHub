// JavaScriptCore 没有浏览器的 btoa。按 3 字节对齐分段，限制大图转换时的临时内存。
function toBase64(bytes) {
  const table = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const parts = [];
  for (let start = 0; start < bytes.length; start += 6144) {
    const end = Math.min(bytes.length, start + 6144);
    let piece = '';
    for (let at = start; at < end; at += 3) {
      const value = (bytes[at] << 16) | ((bytes[at + 1] || 0) << 8) | (bytes[at + 2] || 0);
      piece += table[value >>> 18] + table[(value >>> 12) & 63];
      piece += at + 1 < end ? table[(value >>> 6) & 63] : '=';
      piece += at + 2 < end ? table[value & 63] : '=';
    }
    parts.push(piece);
  }
  return parts.join('');
}
