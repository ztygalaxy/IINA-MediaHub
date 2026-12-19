function jpgFrom(path, source) {
  if (!iina.file.exists(path)) return null;
  let h, bytes;
  try {
    h = iina.file.handle(path, 'read');
    bytes = h.readToEnd();
  } catch (_) {
    return null;
  } finally {
    if (h) h.close();
  }
  if (!bytes || bytes.length < 20 || bytes.length > 2000000) return null;
  const jpeg = bytes[0] === 255 && bytes[1] === 216,
    png = bytes[0] === 137 && bytes[1] === 80;
  if (!jpeg && !png) return null;
  return { source, src: 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + toBase64(bytes) };
}
