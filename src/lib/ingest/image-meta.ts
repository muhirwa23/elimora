/**
 * Takes the hidden details out of a photo (where it was taken, the phone, the time, the owner's name) before it is
 * stored or sent to the AI, without decoding or re-encoding the picture: only metadata segments are cut out.
 *
 * - JPEG: APP1 (EXIF, XMP), APP13 (Photoshop/IPTC), comments, the multi-picture index, and anything after the
 *   picture ends (a phone's second image or trailer). The EXIF orientation is kept, in a new EXIF of its own, so
 *   the photo still shows the right way up.
 * - PNG: tEXt, zTXt, iTXt, eXIf and tIME chunks, and anything after IEND.
 * - WebP: EXIF and XMP chunks (and their flags in VP8X).
 *
 * A file it can't follow comes back unchanged.
 */
export function stripImageMetadata(bytes: Uint8Array): Uint8Array {
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return stripJpeg(bytes);
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return stripPng(bytes);
    if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return stripWebp(bytes);
  } catch {
    /* not a file we can follow: leave it as it is */
  }
  return bytes;
}

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u32be = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const u32le = (b: Uint8Array, at: number) => b[at] + (b[at + 1] << 8) + (b[at + 2] << 16) + ((b[at + 3] << 24) >>> 0);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/* ---------------------------------------------------------------- JPEG */

/** The orientation (1-8) in an EXIF APP1 segment's body, or null. */
export function exifOrientation(seg: Uint8Array): number | null {
  if (ascii(seg, 0, 6) !== "Exif\0\0") return null;
  const t = seg.subarray(6);
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return null;
  const r16 = (at: number) => (le ? t[at] | (t[at + 1] << 8) : u16be(t, at));
  const r32 = (at: number) => (le ? u32le(t, at) : u32be(t, at));
  const ifd = r32(4);
  if (ifd + 2 > t.length) return null;
  const count = r16(ifd);
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > t.length) return null;
    if (r16(e) === 0x0112) {
      const v = r16(e + 8);
      return v >= 1 && v <= 8 ? v : null;
    }
  }
  return null;
}

/** An APP1 segment whose EXIF holds the orientation and nothing else. */
function orientationApp1(orientation: number): Uint8Array {
  const body = [
    ...Buffer.from("Exif\0\0", "latin1"),
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian TIFF, first IFD at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation, SHORT, 1
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ];
  const len = body.length + 2;
  return new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff, ...body]);
}

function stripJpeg(b: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [b.subarray(0, 2)];
  let orientation: number | null = null;
  let p = 2;
  let ended = false;
  while (p < b.length && !ended) {
    if (b[p] !== 0xff) throw new Error("jpeg: lost the marker");
    while (b[p + 1] === 0xff) p++; // fill bytes
    const marker = b[p + 1];
    if (marker === 0xd9) {
      out.push(b.subarray(p, p + 2));
      ended = true;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(b.subarray(p, p + 2));
      p += 2;
      continue;
    }
    if (p + 4 > b.length) throw new Error("jpeg: cut short");
    const len = u16be(b, p + 2);
    const end = p + 2 + len;
    if (len < 2 || end > b.length) throw new Error("jpeg: bad segment length");
    const body = b.subarray(p + 4, end);
    const drop =
      marker === 0xe1 || // EXIF, XMP
      marker === 0xed || // Photoshop, IPTC
      marker === 0xfe || // comment
      (marker === 0xe2 && ascii(body, 0, 4) === "MPF\0"); // index of the images after this one
    if (marker === 0xe1 && orientation == null) orientation = exifOrientation(body);
    if (!drop) out.push(b.subarray(p, end));
    p = end;
    if (marker === 0xda) {
      // Picture data runs to the next marker that isn't a stuffed byte or a restart marker.
      let q = p;
      while (q + 1 < b.length && !(b[q] === 0xff && b[q + 1] !== 0x00 && b[q + 1] !== 0xff && !(b[q + 1] >= 0xd0 && b[q + 1] <= 0xd7))) q++;
      if (q + 1 >= b.length) q = b.length;
      out.push(b.subarray(p, q));
      p = q;
    }
  }
  // A file cut short before its end marker still loses its metadata.
  // Right after SOI (and JFIF, which must come first when present).
  if (orientation && orientation !== 1) {
    const at = out.length > 1 && out[1][1] === 0xe0 ? 2 : 1;
    out.splice(at, 0, orientationApp1(orientation));
  }
  return concat(out);
}

/* ---------------------------------------------------------------- PNG */

const PNG_DROP = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

function stripPng(b: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [b.subarray(0, 8)];
  let p = 8;
  for (;;) {
    if (p + 12 > b.length) throw new Error("png: cut short");
    const len = u32be(b, p);
    const type = ascii(b, p + 4, p + 8);
    const end = p + 12 + len;
    if (end > b.length) throw new Error("png: bad chunk length");
    if (!PNG_DROP.has(type)) out.push(b.subarray(p, end));
    p = end;
    if (type === "IEND") break;
  }
  return concat(out);
}

/* ---------------------------------------------------------------- WebP */

function stripWebp(b: Uint8Array): Uint8Array {
  const riffEnd = Math.min(b.length, 8 + u32le(b, 4));
  const chunks: Uint8Array[] = [];
  let p = 12;
  while (p + 8 <= riffEnd) {
    const type = ascii(b, p, p + 4);
    const size = u32le(b, p + 4);
    const end = p + 8 + size + (size & 1);
    if (p + 8 + size > riffEnd) throw new Error("webp: bad chunk length");
    if (type !== "EXIF" && type !== "XMP ") {
      const chunk = b.slice(p, Math.min(end, riffEnd));
      if (type === "VP8X" && chunk.length > 8) chunk[8] &= ~(0x08 | 0x04); // no EXIF, no XMP
      chunks.push(chunk);
    }
    p = end;
  }
  const body = concat(chunks);
  const head = new Uint8Array(12);
  head.set(b.subarray(0, 12));
  const size = body.length + 4;
  head[4] = size & 0xff;
  head[5] = (size >> 8) & 0xff;
  head[6] = (size >> 16) & 0xff;
  head[7] = (size >>> 24) & 0xff;
  return concat([head, body]);
}
