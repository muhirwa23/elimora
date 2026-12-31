import { describe, expect, it } from "vitest";
import { exifOrientation, stripImageMetadata } from "@/lib/ingest/image-meta";
import { imageMimeOf } from "@/lib/ingest/vision";

const bytes = (...parts: (number[] | string | Uint8Array)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : [...p])));
const has = (b: Uint8Array, s: string) => Buffer.from(b).includes(Buffer.from(s, "latin1"));
const seg = (marker: number, body: number[] | string) => {
  const b = typeof body === "string" ? [...Buffer.from(body, "latin1")] : body;
  return [0xff, marker, (b.length + 2) >> 8, (b.length + 2) & 0xff, ...b];
};

/** EXIF with an orientation and a GPS pointer (little-endian), padded with a place name. */
function exif(orientation: number) {
  const tiff = [0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x02, 0x00];
  tiff.push(0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orientation, 0x00, 0x00, 0x00); // Orientation
  tiff.push(0x25, 0x88, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00, 0x26, 0x00, 0x00, 0x00); // GPS IFD pointer
  tiff.push(0, 0, 0, 0);
  return [...Buffer.from("Exif\0\0", "latin1"), ...tiff, ...Buffer.from("GPS Kigali -1.9441 30.0619", "latin1")];
}

describe("photo metadata", () => {
  it("cuts EXIF, XMP, IPTC, comments and trailing data out of a JPEG, keeping the picture and its orientation", () => {
    const scan = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78]; // stuffed byte and a restart marker inside
    const jpeg = bytes(
      [0xff, 0xd8],
      seg(0xe0, "JFIF\0\x01\x01\0\0\x01\0\x01\0\0"),
      seg(0xe1, exif(6)),
      seg(0xe1, "http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>Owner Name</x:xmpmeta>"),
      seg(0xed, "Photoshop 3.0\0IPTC City Kigali"),
      seg(0xfe, "taken at home"),
      seg(0xdb, [0, ...new Array(64).fill(1)]),
      seg(0xda, [1, 1, 0, 0, 63, 0]),
      scan,
      [0xff, 0xd9],
      "SECOND IMAGE WITH GPS",
    );
    expect(exifOrientation(new Uint8Array(exif(6)))).toBe(6);
    const out = stripImageMetadata(jpeg);
    expect(imageMimeOf(out)).toBe("image/jpeg");
    for (const s of ["Kigali", "Owner Name", "taken at home", "SECOND IMAGE"]) expect(has(out, s)).toBe(false);
    expect(has(out, "JFIF")).toBe(true);
    // The picture data comes through byte for byte, and the file ends at its end marker.
    expect(Buffer.from(out).includes(Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, ...scan, 0xff, 0xd9]))).toBe(true);
    expect([...out.subarray(-2)]).toEqual([0xff, 0xd9]);
    // A new EXIF with only the orientation, right after JFIF.
    const app1At = Buffer.from(out).indexOf(Buffer.from("Exif\0\0", "latin1")) - 4;
    expect(app1At).toBe(2 + 18);
    expect(exifOrientation(out.subarray(app1At + 4, app1At + 4 + u16(out, app1At + 2) - 2))).toBe(6);
  });

  it("leaves a JPEG without metadata as it was, and adds no EXIF for an upright photo", () => {
    const plain = bytes([0xff, 0xd8], seg(0xe0, "JFIF\0\x01\x01\0\0\x01\0\x01\0\0"), seg(0xda, [1, 1, 0, 0, 63, 0]), [1, 2, 3], [0xff, 0xd9]);
    expect([...stripImageMetadata(plain)]).toEqual([...plain]);
    const upright = bytes([0xff, 0xd8], seg(0xe1, exif(1)), seg(0xda, [1, 1, 0, 0, 63, 0]), [1, 2, 3], [0xff, 0xd9]);
    expect(has(stripImageMetadata(upright), "Exif")).toBe(false);
  });

  it("cuts text, EXIF and time chunks out of a PNG", () => {
    const chunk = (type: string, data: string) => {
      const d = Buffer.from(data, "latin1");
      return [...u32(d.length), ...Buffer.from(type, "latin1"), ...d, 0, 0, 0, 0];
    };
    const png = bytes(
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      chunk("IHDR", "\0\0\0\x01\0\0\0\x01\x08\x00\0\0\0"),
      chunk("tEXt", "Author\0Student Name"),
      chunk("iTXt", "XML:com.adobe.xmp\0\0\0\0\0GPS here"),
      chunk("zTXt", "Comment\0\0zzz"),
      chunk("eXIf", "MM\0*GPS"),
      chunk("tIME", "\x07\xea\x0c\x1f\0\0\0"),
      chunk("IDAT", "pixels"),
      chunk("IEND", ""),
      "trailing",
    );
    const out = stripImageMetadata(png);
    expect(imageMimeOf(out)).toBe("image/png");
    for (const s of ["Student Name", "GPS", "zzz", "tIME", "trailing"]) expect(has(out, s)).toBe(false);
    for (const s of ["IHDR", "IDAT", "pixels", "IEND"]) expect(has(out, s)).toBe(true);
  });

  it("cuts EXIF and XMP chunks out of a WebP and fixes its sizes and flags", () => {
    const chunk = (type: string, data: number[] | string) => {
      const d = typeof data === "string" ? [...Buffer.from(data, "latin1")] : data;
      return [...Buffer.from(type, "latin1"), ...le32(d.length), ...d, ...(d.length & 1 ? [0] : [])];
    };
    const body = [...chunk("VP8X", [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...chunk("VP8 ", "frame"), ...chunk("EXIF", "GPS Kigali"), ...chunk("XMP ", "<x>Owner</x>")];
    const webp = bytes("RIFF", le32(body.length + 4), "WEBP", body);
    const out = stripImageMetadata(webp);
    expect(imageMimeOf(out)).toBe("image/webp");
    expect(has(out, "Kigali")).toBe(false);
    expect(has(out, "Owner")).toBe(false);
    expect(has(out, "frame")).toBe(true);
    expect(Buffer.from(out).readUInt32LE(4)).toBe(out.length - 8);
    expect(out[20] & 0x0c).toBe(0); // VP8X flags: no EXIF, no XMP
  });

  it("gives back a file it can't follow unchanged", () => {
    const broken = bytes([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]);
    expect(stripImageMetadata(broken)).toBe(broken);
    const other = bytes("%PDF-1.4");
    expect(stripImageMetadata(other)).toBe(other);
  });
});

function u16(b: Uint8Array, at: number) {
  return (b[at] << 8) | b[at + 1];
}
function u32(n: number) {
  return [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}
function le32(n: number) {
  return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
}
