// Pictures are only measured here: PNG and JPEG headers.
export const MAX_IMAGE = 3 * 1024 * 1024;
export const MAX_SIDE = 4096;

export function imageSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) {
    return { type: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf.readUInt16BE(0) === 0xffd8) {
    let o = 2;
    while (o + 9 < buf.length) {
      if (buf[o] !== 0xff) break;
      const m = buf[o + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) {
        return { type: 'jpg', height: buf.readUInt16BE(o + 5), width: buf.readUInt16BE(o + 7) };
      }
      o += 2 + buf.readUInt16BE(o + 2);
    }
  }
  return null;
}

/** The problem with a picture, or null. */
export function imageProblem(path, buf) {
  if (buf.length > MAX_IMAGE) return `${path}: ${(buf.length / 1048576).toFixed(1)} MB, the limit is 3 MB`;
  const s = imageSize(buf);
  if (!s) return `${path}: not a PNG or JPEG picture`;
  if (s.type !== (/\.png$/i.test(path) ? 'png' : 'jpg')) return `${path}: is a ${s.type} file with another extension`;
  if (s.width > MAX_SIDE || s.height > MAX_SIDE) return `${path}: ${s.width}x${s.height}, the limit is ${MAX_SIDE} a side`;
  return null;
}
