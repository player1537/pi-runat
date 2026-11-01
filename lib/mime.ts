/**
 * Minimal magic-byte image MIME detection, applied to bytes fetched from the
 * remote host. Mirrors the supported set of the built-in read tool (JPEG, PNG,
 * GIF, WebP, BMP) so image reads behave the same as local ones.
 */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(buffer: Buffer, bytes: readonly number[]): boolean {
  if (buffer.length < bytes.length) {
    return false;
  }
  for (let i = 0; i < bytes.length; i += 1) {
    if (buffer[i] !== bytes[i]) {
      return false;
    }
  }
  return true;
}

function startsWithAscii(buffer: Buffer, offset: number, text: string): boolean {
  if (buffer.length < offset + text.length) {
    return false;
  }
  for (let i = 0; i < text.length; i += 1) {
    if (buffer[offset + i] !== text.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function isAnimatedPng(buffer: Buffer): boolean {
  // Animated PNGs carry an acTL chunk before the first IDAT chunk.
  let offset = PNG_SIGNATURE.length;
  while (offset + 8 <= buffer.length) {
    const chunkLength = buffer.readUInt32BE(offset);
    const typeOffset = offset + 4;
    if (startsWithAscii(buffer, typeOffset, "acTL")) {
      return true;
    }
    if (startsWithAscii(buffer, typeOffset, "IDAT")) {
      return false;
    }
    const nextOffset = offset + 8 + chunkLength + 4;
    if (nextOffset <= offset || nextOffset > buffer.length) {
      return false;
    }
    offset = nextOffset;
  }
  return false;
}

/** Detect a supported image MIME type from magic bytes, or null. */
export function detectSupportedImageMimeType(buffer: Buffer): string | null {
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) {
    return buffer[3] === 0xf7 ? null : "image/jpeg";
  }
  if (startsWith(buffer, PNG_SIGNATURE)) {
    return isAnimatedPng(buffer) ? null : "image/png";
  }
  if (startsWithAscii(buffer, 0, "GIF87a") || startsWithAscii(buffer, 0, "GIF89a")) {
    return "image/gif";
  }
  if (startsWithAscii(buffer, 0, "RIFF") && startsWithAscii(buffer, 8, "WEBP")) {
    return "image/webp";
  }
  if (startsWithAscii(buffer, 0, "BM")) {
    return "image/bmp";
  }
  return null;
}
