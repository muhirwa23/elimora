import { inflateSync } from "node:zlib";

/**
 * Cuts a few pages out of a PDF into a small PDF of their own, so a scanned book is sent to the AI part by part
 * (each request pays for its own pages only) instead of whole with every request.
 *
 * Only what a page draws is copied: its content, resources (images, fonts) and inherited page settings. Links and
 * notes on a page (/Annots) are left out, because they point at other pages and would pull those in too. Objects
 * kept in object streams and cross-reference streams (Flate, with PNG predictors) are read; an encrypted PDF, or one
 * this reader can't follow, gives null, and the caller sends the whole file instead.
 */

type Val =
  | { t: "num"; raw: string }
  | { t: "ref"; n: number }
  | { t: "name"; raw: string }
  | { t: "str"; raw: Buffer }
  | { t: "arr"; items: Val[] }
  | { t: "dict"; map: Map<string, Val> }
  | { t: "kw"; raw: string };

interface PdfObject {
  value: Val;
  /** A stream's bytes, still encoded as in the file. */
  stream?: Buffer;
}

type XrefEntry = { kind: 1; offset: number } | { kind: 2; stream: number; index: number };

const isWs = (c: number) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
const isDelim = (c: number) => c === 0x28 || c === 0x29 || c === 0x3c || c === 0x3e || c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d || c === 0x2f || c === 0x25;
const isRegular = (c: number) => !isWs(c) && !isDelim(c);

class Lexer {
  constructor(
    readonly buf: Buffer,
    public pos = 0,
  ) {}

  skipWs(): void {
    const b = this.buf;
    while (this.pos < b.length) {
      const c = b[this.pos];
      if (isWs(c)) this.pos++;
      else if (c === 0x25) {
        while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
      } else break;
    }
  }

  word(): string {
    const start = this.pos;
    while (this.pos < this.buf.length && isRegular(this.buf[this.pos])) this.pos++;
    return this.buf.toString("latin1", start, this.pos);
  }

  startsWith(s: string): boolean {
    return this.buf.toString("latin1", this.pos, this.pos + s.length) === s;
  }

  value(depth = 0): Val {
    if (depth > 64) throw new Error("pdf: nested too deep");
    this.skipWs();
    const b = this.buf;
    if (this.pos >= b.length) throw new Error("pdf: unexpected end");
    const c = b[this.pos];
    if (c === 0x2f) {
      const start = this.pos++;
      while (this.pos < b.length && isRegular(b[this.pos])) this.pos++;
      return { t: "name", raw: b.toString("latin1", start, this.pos) };
    }
    if (c === 0x28) return { t: "str", raw: this.literal() };
    if (c === 0x3c && b[this.pos + 1] === 0x3c) return this.dict(depth);
    if (c === 0x3c) {
      const end = b.indexOf(0x3e, this.pos);
      if (end < 0) throw new Error("pdf: open hex string");
      const raw = b.subarray(this.pos, end + 1);
      this.pos = end + 1;
      return { t: "str", raw: Buffer.from(raw) };
    }
    if (c === 0x5b) {
      this.pos++;
      const items: Val[] = [];
      for (;;) {
        this.skipWs();
        if (this.pos >= b.length) throw new Error("pdf: open array");
        if (b[this.pos] === 0x5d) {
          this.pos++;
          break;
        }
        items.push(this.value(depth + 1));
      }
      return { t: "arr", items };
    }
    const w = this.word();
    if (!w) throw new Error("pdf: bad token");
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      if (/^\d+$/.test(w)) {
        // "12 0 R" is a reference.
        const save = this.pos;
        this.skipWs();
        const g = this.word();
        if (/^\d+$/.test(g)) {
          this.skipWs();
          if (b[this.pos] === 0x52 && (this.pos + 1 >= b.length || !isRegular(b[this.pos + 1]))) {
            this.pos++;
            return { t: "ref", n: Number(w) };
          }
        }
        this.pos = save;
      }
      return { t: "num", raw: w };
    }
    return { t: "kw", raw: w };
  }

  dict(depth: number): Val {
    this.pos += 2;
    const map = new Map<string, Val>();
    for (;;) {
      this.skipWs();
      if (this.pos >= this.buf.length) throw new Error("pdf: open dictionary");
      if (this.buf[this.pos] === 0x3e && this.buf[this.pos + 1] === 0x3e) {
        this.pos += 2;
        break;
      }
      const key = this.value(depth + 1);
      if (key.t !== "name") throw new Error("pdf: dictionary key is not a name");
      map.set(key.raw, this.value(depth + 1));
    }
    return { t: "dict", map };
  }

  literal(): Buffer {
    const b = this.buf;
    const start = this.pos++;
    let depth = 1;
    while (this.pos < b.length && depth > 0) {
      const c = b[this.pos++];
      if (c === 0x5c) this.pos++;
      else if (c === 0x28) depth++;
      else if (c === 0x29) depth--;
    }
    if (depth) throw new Error("pdf: open string");
    return Buffer.from(b.subarray(start, this.pos));
  }
}

const get = (v: Val | undefined, key: string): Val | undefined => (v?.t === "dict" ? v.map.get(key) : undefined);
const num = (v: Val | undefined): number | null => (v?.t === "num" ? Number(v.raw) : null);
const nameIs = (v: Val | undefined, name: string) => v?.t === "name" && v.raw === name;

/** PNG row filters (predictors 10-15), as used by cross-reference and object streams. */
function unpredict(data: Buffer, columns: number, colors: number, bpc: number): Buffer {
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((columns * colors * bpc) / 8);
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = Buffer.alloc(rows * rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)];
    const src = r * (rowLen + 1) + 1;
    const dst = r * rowLen;
    for (let i = 0; i < rowLen; i++) {
      const x = data[src + i];
      const left = i >= bpp ? out[dst + i - bpp] : 0;
      const up = r > 0 ? out[dst - rowLen + i] : 0;
      const upLeft = r > 0 && i >= bpp ? out[dst - rowLen + i - bpp] : 0;
      let v: number;
      if (type === 0) v = x;
      else if (type === 1) v = x + left;
      else if (type === 2) v = x + up;
      else if (type === 3) v = x + ((left + up) >> 1);
      else if (type === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        v = x + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
      } else throw new Error("pdf: unknown PNG filter");
      out[dst + i] = v & 0xff;
    }
  }
  return out;
}

class PdfReader {
  private readonly xref = new Map<number, XrefEntry>();
  private readonly cache = new Map<number, PdfObject | null>();
  private readonly objStreams = new Map<number, { data: Buffer; offsets: Map<number, number>; first: number }>();
  trailer: Val = { t: "dict", map: new Map() };

  constructor(readonly buf: Buffer) {
    try {
      this.readXrefChain();
      if (!get(this.trailer, "/Root")) throw new Error("pdf: no root");
    } catch {
      this.xref.clear();
      this.cache.clear();
      this.rebuild();
    }
  }

  /** Follows startxref and every /Prev back through the file's updates; the newest entry for an object wins. */
  private readXrefChain(): void {
    const tail = this.buf.toString("latin1", Math.max(0, this.buf.length - 2048));
    const m = /startxref\s+(\d+)/g;
    let last: RegExpExecArray | null = null;
    for (let x = m.exec(tail); x; x = m.exec(tail)) last = x;
    if (!last) throw new Error("pdf: no startxref");
    let offset: number | null = Number(last[1]);
    const seen = new Set<number>();
    let first = true;
    while (offset != null && !seen.has(offset) && offset < this.buf.length) {
      seen.add(offset);
      const lx = new Lexer(this.buf, offset);
      lx.skipWs();
      let trailer: Val;
      if (lx.startsWith("xref")) {
        lx.pos += 4;
        trailer = this.readXrefTable(lx);
        const hybrid = num(get(trailer, "/XRefStm"));
        if (hybrid != null) this.readXrefStream(hybrid);
      } else trailer = this.readXrefStream(offset);
      if (first) this.trailer = trailer;
      first = false;
      offset = num(get(trailer, "/Prev"));
    }
  }

  private readXrefTable(lx: Lexer): Val {
    for (;;) {
      lx.skipWs();
      if (lx.startsWith("trailer")) {
        lx.pos += 7;
        return lx.value();
      }
      const start = Number(lx.word());
      lx.skipWs();
      const count = Number(lx.word());
      if (!Number.isInteger(start) || !Number.isInteger(count)) throw new Error("pdf: bad xref table");
      for (let i = 0; i < count; i++) {
        lx.skipWs();
        const off = Number(lx.word());
        lx.skipWs();
        lx.word();
        lx.skipWs();
        const type = lx.word();
        if (type === "n" && !this.xref.has(start + i)) this.xref.set(start + i, { kind: 1, offset: off });
        else if (type === "f" && !this.xref.has(start + i)) this.xref.set(start + i, { kind: 1, offset: -1 });
      }
    }
  }

  private readXrefStream(offset: number): Val {
    const obj = this.parseAt(offset);
    if (!obj?.stream || !nameIs(get(obj.value, "/Type"), "/XRef")) throw new Error("pdf: not an xref stream");
    const data = this.decode(obj);
    const w = get(obj.value, "/W");
    if (w?.t !== "arr" || w.items.length < 3) throw new Error("pdf: bad /W");
    const widths = w.items.map((x) => num(x) ?? 0);
    const size = num(get(obj.value, "/Size")) ?? 0;
    const index = get(obj.value, "/Index");
    const ranges = index?.t === "arr" ? index.items.map((x) => num(x) ?? 0) : [0, size];
    const rowLen = widths[0] + widths[1] + widths[2];
    let p = 0;
    const field = (width: number, dflt: number) => {
      if (!width) return dflt;
      let v = 0;
      for (let i = 0; i < width; i++) v = v * 256 + data[p++];
      return v;
    };
    for (let r = 0; r + 1 < ranges.length; r += 2) {
      for (let i = 0; i < ranges[r + 1]; i++) {
        if (p + rowLen > data.length) break;
        const type = field(widths[0], 1);
        const a = field(widths[1], 0);
        const b = field(widths[2], 0);
        const n = ranges[r] + i;
        if (this.xref.has(n)) continue;
        if (type === 1) this.xref.set(n, { kind: 1, offset: a });
        else if (type === 2) this.xref.set(n, { kind: 2, stream: a, index: b });
        else this.xref.set(n, { kind: 1, offset: -1 });
      }
    }
    return obj.value;
  }

  /** A file whose cross-reference is broken: find every "N G obj" and the trailer by scanning. */
  private rebuild(): void {
    const text = this.buf.toString("latin1");
    const re = /(?:^|[\r\n\s])(\d+)\s+\d+\s+obj\b/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const start = m.index + (m[0].length - m[0].trimStart().length);
      this.xref.set(Number(m[1]), { kind: 1, offset: start });
    }
    const t = text.lastIndexOf("trailer");
    if (t >= 0) {
      try {
        this.trailer = new Lexer(this.buf, t + 7).value();
      } catch {
        /* look for the catalog below */
      }
    }
    // Objects inside object streams, unless the file also has them on their own.
    for (const [n, e] of [...this.xref]) {
      if (e.kind !== 1) continue;
      const o = this.getObject(n);
      if (o?.stream && nameIs(get(o.value, "/Type"), "/ObjStm")) {
        try {
          for (const member of this.objStream(n).offsets.keys()) if (!this.xref.has(member)) this.xref.set(member, { kind: 2, stream: n, index: -1 });
        } catch {
          /* skip a stream we can't read */
        }
      }
      if (!get(this.trailer, "/Root") && o && nameIs(get(o.value, "/Type"), "/XRef") && get(o.value, "/Root")) this.trailer = o.value;
    }
    if (!get(this.trailer, "/Root")) {
      for (const n of this.xref.keys()) {
        const o = this.getObject(n);
        if (o && nameIs(get(o.value, "/Type"), "/Catalog")) {
          this.trailer = { t: "dict", map: new Map([["/Root", { t: "ref", n }]]) };
          break;
        }
      }
    }
  }

  private parseAt(offset: number): PdfObject | null {
    const lx = new Lexer(this.buf, offset);
    lx.skipWs();
    if (!/^\d+$/.test(lx.word())) return null;
    lx.skipWs();
    if (!/^\d+$/.test(lx.word())) return null;
    lx.skipWs();
    if (lx.word() !== "obj") return null;
    const value = lx.value();
    lx.skipWs();
    if (value.t !== "dict" || !lx.startsWith("stream")) return { value };
    lx.pos += 6;
    if (this.buf[lx.pos] === 13 && this.buf[lx.pos + 1] === 10) lx.pos += 2;
    else if (this.buf[lx.pos] === 10 || this.buf[lx.pos] === 13) lx.pos++;
    const start = lx.pos;
    const lenVal = get(value, "/Length");
    let length = lenVal?.t === "ref" ? num(this.getObject(lenVal.n)?.value) : num(lenVal);
    const fits = (len: number) => {
      const after = new Lexer(this.buf, start + len);
      after.skipWs();
      return after.startsWith("endstream");
    };
    if (length == null || length < 0 || start + length > this.buf.length || !fits(length)) {
      // A wrong /Length: the stream ends at "endstream", less the line break before it.
      const end = this.buf.indexOf("endstream", start, "latin1");
      if (end < 0) throw new Error("pdf: open stream");
      length = end - start;
      if (this.buf[start + length - 1] === 10) length--;
      if (this.buf[start + length - 1] === 13) length--;
    }
    return { value, stream: Buffer.from(this.buf.subarray(start, start + length)) };
  }

  /** Flate (with PNG predictors) only: enough for object and cross-reference streams. */
  decode(o: PdfObject): Buffer {
    const filter = get(o.value, "/Filter");
    const filters = filter?.t === "arr" ? filter.items : filter ? [filter] : [];
    let data = o.stream ?? Buffer.alloc(0);
    if (filters.length > 1 || (filters.length === 1 && !nameIs(filters[0], "/FlateDecode") && !nameIs(filters[0], "/Fl"))) throw new Error("pdf: filter not supported");
    if (filters.length) data = inflateSync(data);
    let parms = get(o.value, "/DecodeParms");
    if (parms?.t === "arr") parms = parms.items[0];
    const predictor = num(get(parms, "/Predictor")) ?? 1;
    if (predictor >= 10) data = unpredict(data, num(get(parms, "/Columns")) ?? 1, num(get(parms, "/Colors")) ?? 1, num(get(parms, "/BitsPerComponent")) ?? 8);
    else if (predictor !== 1) throw new Error("pdf: predictor not supported");
    return data;
  }

  private objStream(n: number) {
    let s = this.objStreams.get(n);
    if (s) return s;
    const o = this.getObject(n);
    if (!o?.stream) throw new Error("pdf: missing object stream");
    const data = this.decode(o);
    const count = num(get(o.value, "/N")) ?? 0;
    const first = num(get(o.value, "/First")) ?? 0;
    const lx = new Lexer(data, 0);
    const offsets = new Map<number, number>();
    for (let i = 0; i < count; i++) {
      lx.skipWs();
      const objNo = Number(lx.word());
      lx.skipWs();
      const off = Number(lx.word());
      if (!Number.isInteger(objNo) || !Number.isInteger(off)) break;
      offsets.set(objNo, off);
    }
    s = { data, offsets, first };
    this.objStreams.set(n, s);
    return s;
  }

  getObject(n: number): PdfObject | null {
    if (this.cache.has(n)) return this.cache.get(n)!;
    this.cache.set(n, null); // guards a reference loop while it is read
    const e = this.xref.get(n);
    let o: PdfObject | null = null;
    try {
      if (e?.kind === 1 && e.offset >= 0) o = this.parseAt(e.offset);
      else if (e?.kind === 2) {
        const s = this.objStream(e.stream);
        const off = s.offsets.get(n);
        if (off != null) o = { value: new Lexer(s.data, s.first + off).value() };
      }
    } catch {
      o = null;
    }
    this.cache.set(n, o);
    return o;
  }

  resolve(v: Val | undefined): Val | undefined {
    for (let i = 0; v?.t === "ref" && i < 16; i++) v = this.getObject(v.n)?.value;
    return v;
  }

  get encrypted(): boolean {
    return !!get(this.trailer, "/Encrypt");
  }
}

/** Settings a page takes from its parents in the page tree when it has none of its own. */
const INHERITED = ["/Resources", "/MediaBox", "/CropBox", "/Rotate"];
/** Keys left off a copied page: its place in the old tree, and things that point at other pages. */
const DROPPED = new Set(["/Parent", "/Annots", "/B", "/Thumb", "/StructParents", "/Tabs", "/AA", "/PieceInfo"]);

interface Leaf {
  n: number;
  dict: Map<string, Val>;
}

export interface PdfPager {
  pageCount: number;
  /** Pages `from`..`to` (1 is the first page) as a PDF of their own. */
  extract(from: number, to: number): Uint8Array;
}

/** Opens a PDF for cutting into parts, or null when it can't be (encrypted, or not a PDF this reader follows). */
export function openPdfPages(bytes: Uint8Array): PdfPager | null {
  try {
    const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (buf.toString("latin1", 0, 1024).indexOf("%PDF-") < 0) return null;
    const r = new PdfReader(buf);
    if (r.encrypted) return null;
    const root = r.resolve(get(r.trailer, "/Root"));
    const pagesRef = get(root, "/Pages");
    if (pagesRef?.t !== "ref") return null;
    const leaves: Leaf[] = [];
    const treeNodes = new Set<number>();
    const walk = (ref: Val, inherited: Map<string, Val>, depth: number) => {
      if (ref.t !== "ref" || treeNodes.has(ref.n) || depth > 32) return;
      treeNodes.add(ref.n);
      const node = r.getObject(ref.n)?.value;
      if (node?.t !== "dict") return;
      const kids = r.resolve(node.map.get("/Kids"));
      if (nameIs(node.map.get("/Type"), "/Pages") || kids?.t === "arr") {
        const next = new Map(inherited);
        for (const k of INHERITED) if (node.map.has(k)) next.set(k, node.map.get(k)!);
        if (kids?.t === "arr") for (const kid of kids.items) walk(kid, next, depth + 1);
        return;
      }
      const dict = new Map(node.map);
      for (const [k, v] of inherited) if (!dict.has(k)) dict.set(k, v);
      leaves.push({ n: ref.n, dict });
    };
    walk(pagesRef, new Map(), 0);
    if (!leaves.length) return null;
    return { pageCount: leaves.length, extract: (from, to) => writeSubset(r, leaves, treeNodes, from, to) };
  } catch {
    return null;
  }
}

function writeSubset(r: PdfReader, leaves: Leaf[], treeNodes: Set<number>, from: number, to: number): Uint8Array {
  if (!(from >= 1 && to <= leaves.length && from <= to)) throw new RangeError("pdf: pages out of range");
  const chosen = leaves.slice(from - 1, to);
  const renum = new Map<number, number>();
  let next = 3; // 1 is the catalog, 2 the page tree
  const queue: number[] = [];
  const pageNums = new Map(chosen.map((l) => [l.n, 0]));
  for (const l of chosen) {
    renum.set(l.n, next);
    pageNums.set(l.n, next++);
  }
  const remap = (v: Val): Val => {
    switch (v.t) {
      case "ref": {
        if (pageNums.has(v.n)) return { t: "ref", n: pageNums.get(v.n)! };
        // Another page, or a node of the old page tree: not copied.
        if (treeNodes.has(v.n)) return { t: "kw", raw: "null" };
        let m = renum.get(v.n);
        if (m == null) {
          if (!r.getObject(v.n)) return { t: "kw", raw: "null" };
          m = next++;
          renum.set(v.n, m);
          queue.push(v.n);
        }
        return { t: "ref", n: m };
      }
      case "arr":
        return { t: "arr", items: v.items.map(remap) };
      case "dict":
        return { t: "dict", map: new Map([...v.map].map(([k, x]) => [k, remap(x)])) };
      default:
        return v;
    }
  };
  const out = new Map<number, PdfObject>();
  for (const l of chosen) {
    const dict = new Map<string, Val>();
    for (const [k, v] of l.dict) if (!DROPPED.has(k)) dict.set(k, remap(k === "/Resources" ? ownResources(r, l.dict) : v));
    dict.set("/Parent", { t: "ref", n: 2 });
    out.set(pageNums.get(l.n)!, { value: { t: "dict", map: dict } });
  }
  while (queue.length) {
    const old = queue.shift()!;
    const o = r.getObject(old)!;
    let value = o.value;
    if (o.stream && value.t === "dict") {
      const map = new Map(value.map);
      map.set("/Length", { t: "num", raw: String(o.stream.length) });
      value = { t: "dict", map };
    }
    out.set(renum.get(old)!, { value: remap(value), stream: o.stream });
  }
  out.set(1, { value: { t: "dict", map: new Map<string, Val>([["/Type", { t: "name", raw: "/Catalog" }], ["/Pages", { t: "ref", n: 2 }]]) } });
  out.set(2, {
    value: {
      t: "dict",
      map: new Map<string, Val>([
        ["/Type", { t: "name", raw: "/Pages" }],
        ["/Kids", { t: "arr", items: chosen.map((l) => ({ t: "ref", n: pageNums.get(l.n)! }) as Val) }],
        ["/Count", { t: "num", raw: String(chosen.length) }],
      ]),
    },
  });
  return serialize(out, next);
}

/**
 * A page's resources with only the images and forms its content draws (some scanners give every page one shared
 * list of all the book's images, which would put the whole book in every part). Unchanged when the content can't
 * be read.
 */
function ownResources(r: PdfReader, page: Map<string, Val>): Val {
  const res = page.get("/Resources")!;
  const resDict = r.resolve(res);
  const xobjects = r.resolve(get(resDict, "/XObject"));
  if (resDict?.t !== "dict" || xobjects?.t !== "dict") return res;
  const contents = r.resolve(page.get("/Contents"));
  const streams = contents?.t === "arr" ? contents.items : page.get("/Contents") ? [page.get("/Contents")!] : [];
  const used = new Set<string>();
  for (const s of streams) {
    if (s.t !== "ref") return res;
    const o = r.getObject(s.n);
    if (!o?.stream) return res;
    let text: string;
    try {
      text = r.decode(o).toString("latin1");
    } catch {
      return res;
    }
    for (const m of text.matchAll(/(\/[^\s/[\]<>(){}%]+)\s*Do\b/g)) used.add(m[1]);
  }
  const kept = new Map([...xobjects.map].filter(([k]) => used.has(k)));
  if (kept.size === xobjects.map.size) return res;
  const map = new Map(resDict.map);
  map.set("/XObject", { t: "dict", map: kept });
  return { t: "dict", map };
}

function write(v: Val, parts: Buffer[]): void {
  switch (v.t) {
    case "num":
    case "name":
    case "kw":
      parts.push(Buffer.from(v.raw, "latin1"));
      return;
    case "ref":
      parts.push(Buffer.from(`${v.n} 0 R`, "latin1"));
      return;
    case "str":
      parts.push(v.raw);
      return;
    case "arr":
      parts.push(Buffer.from("["));
      v.items.forEach((x, i) => {
        if (i) parts.push(Buffer.from(" "));
        write(x, parts);
      });
      parts.push(Buffer.from("]"));
      return;
    case "dict":
      parts.push(Buffer.from("<<"));
      for (const [k, x] of v.map) {
        parts.push(Buffer.from(k + " ", "latin1"));
        write(x, parts);
        parts.push(Buffer.from(" "));
      }
      parts.push(Buffer.from(">>"));
      return;
  }
}

function serialize(objects: Map<number, PdfObject>, size: number): Uint8Array {
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let length = parts[0].length;
  const offsets: number[] = [];
  const push = (b: Buffer) => {
    parts.push(b);
    length += b.length;
  };
  for (let n = 1; n < size; n++) {
    const o = objects.get(n);
    offsets[n] = length;
    const body: Buffer[] = [];
    if (o) write(o.value, body);
    else body.push(Buffer.from("null"));
    push(Buffer.from(`${n} 0 obj\n`, "latin1"));
    for (const b of body) push(b);
    if (o?.stream) {
      push(Buffer.from("\nstream\n", "latin1"));
      push(o.stream);
      push(Buffer.from("\nendstream", "latin1"));
    }
    push(Buffer.from("\nendobj\n", "latin1"));
  }
  const xrefAt = length;
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n++) xref += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  xref += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  push(Buffer.from(xref, "latin1"));
  return new Uint8Array(Buffer.concat(parts));
}
