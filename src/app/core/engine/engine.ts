import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import { packBits, toTone } from './tone';
import { concat, removeOperators, type Removal } from './content-stream';
import {
  PasswordNeeded,
  at,
  uid,
  type Family,
  type ImageItem,
  type Line,
  type LineEdit,
  type Matrix,
  type PageChar,
  type PageInfo,
  type PageState,
  type RGB,
  type TextItem,
} from './model';

export interface Asset {
  id: string;
  bytes: Uint8Array;
  kind: 'png' | 'jpeg';
  w: number;
  h: number;
}
export interface Bitmap {
  data: Uint8ClampedArray<ArrayBuffer>;
  w: number;
  h: number;
}
export interface PageCheck {
  page: number;
  changed: number;
  ok: boolean;
}
export interface ExportResult {
  bytes: Uint8Array;
  checks: PageCheck[];
}

type FontFiles = (name: string) => Uint8Array | Promise<Uint8Array>;
/** The parts of the WebAssembly runtime this class needs. */
interface Native {
  HEAPU8: Uint8Array;
  wasmExports: { malloc(size: number): number; free(ptr: number): void };
  UTF8ToString(ptr: number): string;
  UTF16ToString(ptr: number): string;
}
interface Source {
  id: string;
  bytes: Uint8Array;
  ptr: number;
  doc: number;
  password: string;
}
interface PrintPage {
  pw: number;
  ph: number;
  w: number;
  h: number;
  bits: 1 | 8;
  data: Uint8Array;
  jpeg?: Uint8Array;
}
interface Glyph {
  ch: string;
  x: number;
  y: number;
  adv: number;
  st: Look;
}
interface Look {
  font: number;
  size: number;
  m: [number, number, number, number];
  color: number[];
  mode: number;
}
interface ObjInfo {
  ptr: number;
  text: number;
  m: Matrix;
  size: number;
  font: number;
  color: number[];
  mode: number;
  chars: number[];
}
interface Analysis {
  info: PageInfo;
  chars: PageChar[];
  objs: Map<number, ObjInfo>;
}

const LIGATURES: Record<string, string> = { ff: '\ufb00', fi: '\ufb01', fl: '\ufb02', ffi: '\ufb03', ffl: '\ufb04' };
const MAX_PRINT_PIXELS = 14_000_000; // about A3 at 200 dots per inch; A4 gets the full 300
const TEXT = 1,
  IMAGE = 3;
/** Scripts whose letters join or reorder. PDFium places glyphs one by one, so editing these would corrupt them. */
const COMPLEX = /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0fff\u1000-\u109f\u1780-\u17ff]/;

export class PdfEngine {
  private p!: WrappedPdfiumModule;
  private sources = new Map<string, Source>();
  private cache = new Map<string, Analysis>();
  private fonts = new Map<string, number>();
  private fontBytes = new Map<string, Uint8Array>();
  private glyphs = new Map<string, boolean>();
  readonly assets = new Map<string, Asset>();
  /** Characters the original font did not contain on the last render, by page id. */
  readonly substituted = new Map<string, string>();

  constructor(
    private wasm: () => Promise<ArrayBuffer>,
    private fontFile: FontFiles,
    /** Packs gray pixels as JPEG. Optional, because it needs a browser. */
    private jpeg?: (gray: Uint8Array, w: number, h: number) => Promise<Uint8Array>,
  ) {}

  async start() {
    this.p = await init({ wasmBinary: await this.wasm() } as never);
    this.p.PDFiumExt_Init();
  }

  // ---------- memory helpers ----------
  private get native(): Native {
    return this.p.pdfium as unknown as Native;
  }
  private get heap(): Uint8Array {
    return this.native.HEAPU8;
  }
  private get view() {
    return new DataView(this.heap.buffer);
  }
  private malloc(n: number): number {
    return this.native.wasmExports.malloc(n);
  }
  private free(ptr: number) {
    this.native.wasmExports.free(ptr);
  }
  private put(b: Uint8Array): number {
    const ptr = this.malloc(b.length || 1);
    this.heap.set(b, ptr);
    return ptr;
  }
  private floats(n: number, f: (ptr: number) => unknown): number[] {
    const ptr = this.malloc(n * 4);
    f(ptr);
    const v = this.view,
      r = Array.from({ length: n }, (_, i) => v.getFloat32(ptr + i * 4, true));
    this.free(ptr);
    return r;
  }
  private ints(n: number, f: (ptr: number) => unknown): number[] {
    const ptr = this.malloc(n * 4);
    this.heap.fill(0, ptr, ptr + n * 4);
    f(ptr);
    const v = this.view,
      r = Array.from({ length: n }, (_, i) => v.getInt32(ptr + i * 4, true));
    this.free(ptr);
    return r;
  }
  private setMatrix(obj: number, m: Matrix) {
    const ptr = this.malloc(24),
      v = this.view;
    m.forEach((x, i) => v.setFloat32(ptr + i * 4, x, true));
    this.p.FPDFPageObj_SetMatrix(obj, ptr);
    this.free(ptr);
  }
  private getMatrix(obj: number) {
    return this.floats(6, (q) => this.p.FPDFPageObj_GetMatrix(obj, q)) as Matrix;
  }

  // ---------- opening ----------
  open(bytes: Uint8Array, password = ''): { src: string; pages: PageState[] } {
    const { ptr, doc } = this.load(bytes, password);
    const perms = this.p.FPDF_GetDocPermissions(doc) >>> 0;
    if (!(perms & 8)) {
      this.p.FPDF_CloseDocument(doc);
      this.free(ptr);
      throw new PasswordNeeded('owner');
    }
    const src = uid();
    this.sources.set(src, { id: src, bytes, ptr, doc, password });
    const count = this.p.FPDF_GetPageCount(doc);
    return { src, pages: Array.from({ length: count }, (_, i) => this.fresh(src, i)) };
  }
  /** Opens a file again under the name its pages already know it by. */
  reopen(src: string, bytes: Uint8Array) {
    if (!this.sources.has(src)) this.sources.set(src, { id: src, bytes, password: '', ...this.load(bytes, '') });
  }
  source(src: string): { bytes: Uint8Array; locked: boolean } {
    const { bytes, password } = this.sources.get(src)!;
    return { bytes, locked: password !== '' };
  }
  private load(bytes: Uint8Array, password: string) {
    const ptr = this.put(bytes),
      doc = this.p.FPDF_LoadMemDocument(ptr, bytes.length, password);
    if (!doc) {
      const err = this.p.FPDF_GetLastError();
      this.free(ptr);
      if (err === 4) throw new PasswordNeeded('open');
      throw new Error('This file could not be read as a PDF.');
    }
    return { ptr, doc };
  }
  blank(w: number, h: number): PageState {
    const doc = this.p.FPDF_CreateNewDocument();
    this.p.FPDF_ClosePage(this.p.FPDFPage_New(doc, 0, w, h));
    const src = uid();
    this.sources.set(src, { id: src, bytes: this.save(doc), ptr: 0, doc, password: '' });
    return this.fresh(src, 0);
  }
  private fresh(src: string, index: number): PageState {
    return { id: uid(), src, index, rot: 0, lines: {}, texts: [], images: [], removedImages: [] };
  }
  /** Lets go of every file and picture that is no longer in use. */
  keepOnly(srcs: Set<string>, assets: Set<string>) {
    for (const id of [...this.sources.keys()]) if (!srcs.has(id)) this.close(id);
    this.cache.clear();
    this.glyphs.clear();
    for (const id of [...this.assets.keys()]) if (!assets.has(id)) this.assets.delete(id);
    this.substituted.clear();
  }
  close(src: string) {
    const s = this.sources.get(src);
    if (!s) return;
    this.dropFonts(s.doc);
    this.p.FPDF_CloseDocument(s.doc);
    if (s.ptr) this.free(s.ptr);
    this.sources.delete(src);
    for (const key of [...this.cache.keys()]) if (key.startsWith(`${src}/`)) this.cache.delete(key);
  }
  isSigned(src: string) {
    return this.p.FPDF_GetSignatureCount(this.sources.get(src)!.doc) > 0;
  }
  size(s: PageState): { w: number; h: number } {
    const [w, h] = this.floats(2, (q) => this.p.FPDF_GetPageSizeByIndexF(this.sources.get(s.src)!.doc, s.index, q));
    return s.rot % 2 ? { w: h, h: w } : { w, h };
  }

  // ---------- reading a page ----------
  info(s: PageState): PageInfo {
    const a = this.analyse(s.src, s.index);
    return { ...a.info, ...this.size(s), toView: this.toView(s) };
  }
  private toView(s: PageState): Matrix {
    const page = this.p.FPDF_LoadPage(this.sources.get(s.src)!.doc, s.index),
      { w, h } = this.size(s),
      k = 1000;
    const dev = (x: number, y: number) =>
      this.ints(2, (q) => this.p.FPDF_PageToDevice(page, 0, 0, Math.round(w * k), Math.round(h * k), s.rot, x, y, q, q + 4)).map(
        (v) => v / k,
      );
    const o = dev(0, 0),
      x = dev(1000, 0),
      y = dev(0, 1000);
    this.p.FPDF_ClosePage(page);
    return [(x[0] - o[0]) / 1000, (x[1] - o[1]) / 1000, (y[0] - o[0]) / 1000, (y[1] - o[1]) / 1000, o[0], o[1]];
  }
  private objects(page: number) {
    const all: { ptr: number; type: number }[] = [];
    for (let i = 0, n = this.p.FPDFPage_CountObjects(page); i < n; i++) {
      const ptr = this.p.FPDFPage_GetObject(page, i);
      all.push({ ptr, type: this.p.FPDFPageObj_GetType(ptr) });
    }
    return { texts: all.filter((o) => o.type === TEXT).map((o) => o.ptr), images: all.filter((o) => o.type === IMAGE).map((o) => o.ptr) };
  }
  private describe(ptr: number, text: number): ObjInfo {
    return {
      ptr,
      text,
      m: this.getMatrix(ptr),
      size: this.floats(1, (q) => this.p.FPDFTextObj_GetFontSize(ptr, q))[0],
      font: this.p.FPDFTextObj_GetFont(ptr),
      mode: this.p.FPDFTextObj_GetTextRenderMode(ptr),
      chars: [],
      color: this.ints(4, (q) => this.p.FPDFPageObj_GetFillColor(ptr, q, q + 4, q + 8, q + 12)),
    };
  }
  private analyse(src: string, index: number): Analysis {
    const key = `${src}/${index}`,
      hit = this.cache.get(key);
    if (hit) return hit;
    this.glyphs.clear();
    const P = this.p,
      page = P.FPDF_LoadPage(this.sources.get(src)!.doc, index),
      tp = P.FPDFText_LoadPage(page);
    const { texts, images } = this.objects(page);
    const byPtr = new Map(texts.map((ptr, i) => [ptr, i])),
      objs = new Map<number, ObjInfo>();
    texts.forEach((ptr, i) => objs.set(i, this.describe(ptr, i)));
    const chars: PageChar[] = [],
      foreign = new Map<number, number>();
    for (let i = 0, n = P.FPDFText_CountChars(tp); i < n; i++) {
      if (P.FPDFText_IsGenerated(tp, i) === 1) continue;
      let code = P.FPDFText_GetUnicode(tp, i);
      const ptr = P.FPDFText_GetTextObject(tp, i);
      if (!ptr || code < 32) continue;
      if (code >= 0xd800 && code < 0xdc00 && i + 1 < n)
        code = ((code - 0xd800) << 10) + (P.FPDFText_GetUnicode(tp, ++i) - 0xdc00) + 0x10000;
      let obj = byPtr.get(ptr);
      if (obj === undefined) {
        // text inside a nested form: visible, but not editable here
        if (!foreign.has(ptr)) {
          const id = -1 - foreign.size;
          foreign.set(ptr, id);
          objs.set(id, this.describe(ptr, id));
        }
        obj = foreign.get(ptr)!;
      }
      const o = objs.get(obj)!,
        ch = String.fromCodePoint(code === 0xa0 ? 32 : code);
      const ptrs = this.malloc(16);
      P.FPDFText_GetCharOrigin(tp, i, ptrs, ptrs + 8);
      const x = this.view.getFloat64(ptrs, true),
        y = this.view.getFloat64(ptrs + 8, true);
      this.free(ptrs);
      const prev = chars[chars.length - 1];
      if (prev && prev.obj === obj && ch !== ' ' && Math.hypot(prev.x - x, prev.y - y) < 1e-3) {
        prev.ch += ch;
        continue;
      }
      o.chars.push(chars.length);
      chars.push({ ch, x, y, adv: this.width(o.font, ch, o.size) * Math.hypot(o.m[0], o.m[1]), obj, virtual: false });
    }
    this.joined(chars, objs);
    const lines = this.lines(chars, objs);
    const info: PageInfo = {
      w: 0,
      h: 0,
      toView: [1, 0, 0, 1, 0, 0],
      lines,
      images: images.map((ptr, idx) => ({ idx, m: this.getMatrix(ptr) })),
    };
    P.FPDFText_ClosePage(tp);
    P.FPDF_ClosePage(page);
    const a: Analysis = { info, chars, objs };
    this.cache.set(key, a);
    return a;
  }

  /** Resolves joined letters: use the font's own joined glyph if it can be addressed, otherwise spread the letters out. */
  private joined(chars: PageChar[], objs: Map<number, ObjInfo>) {
    if (!chars.some((c) => (c.ch.length > 1 && LIGATURES[c.ch] !== undefined) || Array.from(c.ch).length > 1)) return;
    const flat: PageChar[] = [];
    for (const o of objs.values()) o.chars = [];
    const push = (c: PageChar) => {
      objs.get(c.obj)!.chars.push(flat.length);
      flat.push(c);
    };
    for (const c of chars) {
      const letters = Array.from(c.ch),
        o = objs.get(c.obj)!,
        draw = LIGATURES[c.ch],
        k = Math.hypot(o.m[0], o.m[1]);
      if (letters.length === 1) push(c);
      else if (draw && this.has(o.font, draw)) push({ ...c, draw, adv: this.width(o.font, draw, o.size) * k });
      else {
        let x = c.x,
          y = c.y;
        for (const ch of letters) {
          const w = this.width(o.font, ch, o.size);
          push({ ...c, ch, x, y, adv: w * k });
          x += w * o.m[0];
          y += w * o.m[1];
        }
      }
    }
    chars.splice(0, chars.length, ...flat);
  }

  /** Groups characters that sit on one baseline without a column-sized gap. */
  private lines(chars: PageChar[], objs: Map<number, ObjInfo>): Line[] {
    const items = chars.map((c, i) => {
      const o = objs.get(c.obj)!,
        len = Math.hypot(o.m[0], o.m[1]) || 1,
        ux = o.m[0] / len,
        uy = o.m[1] / len;
      return {
        i,
        c,
        em: o.size * Math.hypot(o.m[2], o.m[3]) || 1,
        ux,
        uy,
        along: c.x * ux + c.y * uy,
        across: -c.x * uy + c.y * ux,
        dir: Math.round(Math.atan2(uy, ux) * 100),
      };
    });
    const buckets: (typeof items)[] = [];
    for (const it of [...items].sort((a, b) => a.dir - b.dir || a.across - b.across)) {
      const b = buckets[buckets.length - 1],
        q = b?.[b.length - 1];
      if (q && q.dir === it.dir && Math.abs(q.across - it.across) < 0.05 * Math.min(q.em, it.em)) b.push(it);
      else buckets.push([it]);
    }
    const out: Line[] = [];
    for (const b of buckets) {
      b.sort((x, y) => x.along - y.along || x.i - y.i);
      let run: typeof items = [];
      const flush = () => {
        while (run.length && run[run.length - 1].c.ch === ' ') run.pop();
        while (run.length && run[0].c.ch === ' ') run.shift();
        if (run.length) out.push(this.makeLine(out.length, run, objs));
        run = [];
      };
      for (const it of b) {
        const q = run[run.length - 1];
        if (q && it.along - (q.along + q.c.adv) > 0.9 * Math.max(q.em, it.em)) flush();
        run.push(it);
      }
      flush();
    }
    return out;
  }
  private makeLine(
    id: number,
    run: { i: number; c: PageChar; em: number; ux: number; uy: number; along: number }[],
    objs: Map<number, ObjInfo>,
  ): Line {
    const list: PageChar[] = [];
    run.forEach((it, k) => {
      const q = run[k - 1];
      if (q && q.c.ch !== ' ' && it.c.ch !== ' ') {
        const gap = it.along - (q.along + q.c.adv);
        if (gap > 0.15 * it.em)
          list.push({ ch: ' ', x: q.c.x + q.ux * q.c.adv, y: q.c.y + q.uy * q.c.adv, adv: gap, obj: q.c.obj, virtual: true });
      }
      list.push(it.c);
    });
    const f = run[0],
      l = run[run.length - 1],
      o = objs.get(f.c.obj)!,
      text = list.map((c) => c.ch).join('');
    const w = l.along + l.c.adv - f.along,
      h = Math.max(...run.map((r) => r.em)),
      d = 0.24 * h;
    const name = this.str16((q) => this.p.FPDFFont_GetBaseFontName(o.font, q, q ? 256 : 0), true),
      flags = this.p.FPDFFont_GetFlags(o.font);
    const locked = COMPLEX.test(text)
      ? 'complex'
      : run.some((r) => r.c.obj < 0)
        ? 'nested'
        : run.some((r) => objs.get(r.c.obj)!.mode === 3)
          ? 'scan'
          : /[\ufffd\ufffe\uffff]/.test(text)
            ? 'nomap'
            : null;
    return {
      id,
      order: Math.min(...run.map((r) => r.i)),
      chars: list,
      text,
      w,
      h: h * 1.2,
      box: [f.ux, f.uy, -f.uy, f.ux, f.c.x + f.uy * d, f.c.y - f.ux * d],
      size: Math.round(h * 100) / 100,
      color: o.color.slice(0, 3) as RGB,
      fontName: name.replace(/^[A-Z]{6}\+/, ''),
      locked,
      bold: /bold|black|heavy|semibold|cmbx/i.test(name) || !!(flags & 0x40000),
      italic: /italic|oblique|cmti/i.test(name) || !!(flags & 64),
      family:
        flags & 1 || /mono|courier|consol|cmtt/i.test(name)
          ? 'mono'
          : flags & 2 || (/serif|times|roman|georgia|garamond|cambria|cmr|cmbx|cmti|lmroman/i.test(name) && !/sans/i.test(name))
            ? 'serif'
            : 'sans',
    };
  }
  private str16(f: (ptr: number) => number, utf8 = false) {
    const ptr = this.malloc(512);
    this.heap.fill(0, ptr, ptr + 512);
    f(ptr);
    const s = utf8 ? this.native.UTF8ToString(ptr) : this.native.UTF16ToString(ptr);
    this.free(ptr);
    return s as string;
  }

  // ---------- fonts ----------
  private width(font: number, ch: string, size: number) {
    return this.floats(1, (q) => {
      this.view.setFloat32(q, 0, true);
      this.p.FPDFFont_GetGlyphWidth(font, ch.codePointAt(0)!, size, q);
    })[0];
  }
  private shape(font: number, code: number): string {
    const path = this.p.FPDFFont_GetGlyphPath(font, code, 100);
    if (!path) return '';
    const n = this.p.FPDFGlyphPath_CountGlyphSegments(path);
    let s = n > 0 ? String(n) : '';
    for (let i = 0; i < Math.min(n, 6); i++)
      s +=
        '|' +
        this.floats(2, (q) => this.p.FPDFPathSegment_GetPoint(this.p.FPDFGlyphPath_GetGlyphPathSegment(path, i), q, q + 4)).map((v) =>
          v.toFixed(1),
        );
    return s;
  }
  /** Does this font really contain the letter? Embedded fonts usually hold only the letters the file already uses. */
  private has(font: number, ch: string): boolean {
    const key = `${font}/${ch}`;
    let ok = this.glyphs.get(key);
    if (ok === undefined) {
      if (ch === ' ') ok = this.width(font, ch, 100) > 0;
      else {
        const s = this.shape(font, ch.codePointAt(0)!);
        ok = s !== '' && s !== this.shape(font, 0xe123) && this.width(font, ch, 100) > 0;
      }
      this.glyphs.set(key, ok);
    }
    return ok;
  }
  private fallback(doc: number, family: Family, bold: boolean, italic: boolean): number {
    const file = fontFileName(family, bold, italic),
      key = `${doc}/${file}`;
    let f = this.fonts.get(key);
    if (!f) {
      const bytes = this.fontBytes.get(file);
      if (!bytes) throw new Error(`font ${file} not loaded`);
      const ptr = this.put(bytes);
      f = this.p.FPDFText_LoadFont(doc, ptr, bytes.length, 2, true);
      this.free(ptr);
      this.fonts.set(key, f);
    }
    return f;
  }
  /** Fetches only the replacement fonts a page may need. */
  async prepare(pages: PageState[]) {
    const need = new Set<string>();
    for (const s of pages) {
      for (const t of s.texts) need.add(fontFileName(t.family, t.bold, t.italic));
      const lines = this.analyse(s.src, s.index).info.lines;
      for (const [id, e] of Object.entries(s.lines)) {
        const l = lines[+id];
        need.add(fontFileName(e.style.family ?? l.family, e.style.bold ?? l.bold, e.style.italic ?? l.italic));
      }
    }
    await Promise.all([...need].filter((f) => !this.fontBytes.has(f)).map(async (f) => this.fontBytes.set(f, await this.fontFile(f))));
  }

  // ---------- applying edits to an open page ----------
  private layout(
    s: PageState,
    a: Analysis,
    doc: number,
    objs: Map<number, ObjInfo>,
  ): { glyphs: Glyph[]; removed: Set<number>; missing: Set<string> } {
    const missing = new Set<string>(),
      removed = new Set<number>(),
      target = new Map<PageChar, Glyph | null>(),
      extra: Glyph[] = [];
    const look = (c: PageChar): Look => {
      const o = objs.get(c.obj)!;
      return { font: o.font, size: o.size, m: o.m.slice(0, 4) as Look['m'], color: o.color, mode: o.mode };
    };
    for (const [id, e] of Object.entries(s.lines)) {
      const line = a.info.lines[+id],
        old = line.chars,
        now = Array.from(e.text),
        st = e.style;
      const first = old[0],
        [ux, uy] = line.box;
      const pos = (c: PageChar) => (c.x - first.x) * ux + (c.y - first.y) * uy;
      const reface = st.family !== undefined || st.bold !== undefined || st.italic !== undefined || st.size !== undefined;
      // pre/suf count unchanged drawn letters; preN/sufN count the typed characters they cover.
      let pre = 0,
        suf = 0,
        preN = 0,
        sufN = 0;
      if (!reface) {
        const len = (c: PageChar) => Array.from(c.ch).length,
          part = (a: number, b: number) => now.slice(a, b).join('');
        while (pre < old.length && part(preN, preN + len(old[pre])) === old[pre].ch) preN += len(old[pre++]);
        for (; suf < old.length - pre; suf++) {
          const c = old[old.length - 1 - suf],
            end = now.length - sufN;
          if (end - len(c) < preN || part(end - len(c), end) !== c.ch) break;
          sufN += len(c);
        }
      }
      const dress = (l: Look): Look => {
        const color = st.color ? [...st.color, l.color[3]] : l.color;
        if (!reface) return { ...l, color };
        const k = st.size !== undefined ? st.size / line.size : 1;
        const kept = st.family === undefined && st.bold === undefined && st.italic === undefined;
        return {
          ...l,
          color,
          size: l.size * k,
          font: kept ? l.font : this.fallback(doc, st.family ?? line.family, st.bold ?? line.bold, st.italic ?? line.italic),
        };
      };
      const lastPos = pos(old[old.length - 1]) + old[old.length - 1].adv;
      const cells: { ch: string; at: number; adv: number; st: Look; from: PageChar | null }[] = [];
      for (let i = 0; i < pre; i++)
        cells.push({ ch: old[i].draw ?? old[i].ch, at: pos(old[i]), adv: old[i].adv, st: dress(look(old[i])), from: old[i] });
      let cur = pre < old.length ? pos(old[pre]) : lastPos;
      for (let i = preN; i < now.length - sufN; i++) {
        const like =
          old[
            Math.min(
              reface
                ? Math.floor((i * old.length) / Math.max(now.length, 1))
                : pre + i - preN < old.length - suf
                  ? pre + i - preN
                  : Math.max(0, old.length - suf - 1),
              Math.max(0, old.length - suf - 1),
              old.length - 1,
            )
          ] ?? first;
        const l = dress(look(like)),
          ch = now[i];
        const fnt = this.fit(l.font, ch, doc, st, line, missing);
        const adv = this.width(fnt, ch, l.size) * Math.hypot(l.m[0], l.m[1]) || 0.25 * line.size;
        cells.push({ ch, at: cur, adv, st: { ...l, font: fnt }, from: null });
        cur += adv;
      }
      const shift = suf ? cur - pos(old[old.length - suf]) : 0;
      for (let i = old.length - suf; i < old.length; i++)
        cells.push({ ch: old[i].draw ?? old[i].ch, at: pos(old[i]) + shift, adv: old[i].adv, st: dress(look(old[i])), from: old[i] });
      const last = cells[cells.length - 1],
        width = last ? last.at + last.adv : 0;
      const k = e.fit && width > lastPos ? lastPos / width : 1;
      const slack = lastPos - width * k,
        move = e.anchor === 'right' ? slack : e.anchor === 'center' ? slack / 2 : 0;
      const kept = new Set<PageChar>();
      for (const c of cells) {
        const to = c.at * k + move,
          stl: Look = k === 1 ? c.st : { ...c.st, m: [c.st.m[0] * k, c.st.m[1] * k, c.st.m[2], c.st.m[3]] };
        const g: Glyph = { ch: c.ch, x: first.x + ux * to, y: first.y + uy * to, adv: c.adv * k, st: stl };
        if (c.from) {
          kept.add(c.from);
          if (!c.from.virtual) {
            target.set(c.from, g);
            if (Math.abs(to - pos(c.from)) > 1e-3 || k !== 1 || st.color) removed.add(c.from.obj);
          }
        } else extra.push(g);
      }
      for (const c of old)
        if (!kept.has(c) && !c.virtual) {
          target.set(c, null);
          removed.add(c.obj);
        }
    }
    // An object goes as a whole, so its untouched letters are put back exactly where they were.
    const glyphs: Glyph[] = [];
    for (const obj of removed)
      for (const i of a.objs.get(obj)!.chars) {
        const c = a.chars[i],
          g = target.has(c) ? target.get(c)! : { ch: c.draw ?? c.ch, x: c.x, y: c.y, adv: c.adv, st: look(c) };
        if (g) glyphs.push({ ...g, st: { ...g.st, font: this.fit(g.st.font, g.ch, doc, {}, null, missing) } });
      }
    glyphs.push(...extra);
    return { glyphs, removed, missing };
  }
  private fit(font: number, ch: string, doc: number, st: LineEdit['style'], line: Line | null, missing: Set<string>): number {
    if (this.has(font, ch) || ch === ' ') return font;
    missing.add(ch);
    return line ? this.fallback(doc, st.family ?? line.family, st.bold ?? line.bold, st.italic ?? line.italic) : font;
  }
  private addRun(doc: number, page: number, text: string, l: Look, x: number, y: number) {
    const P = this.p,
      obj = P.FPDFPageObj_CreateTextObj(doc, l.font, l.size);
    const ptr = this.malloc(text.length * 2 + 2),
      v = this.view;
    for (let i = 0; i < text.length; i++) v.setUint16(ptr + i * 2, text.charCodeAt(i), true);
    v.setUint16(ptr + text.length * 2, 0, true);
    P.FPDFText_SetText(obj, ptr);
    this.free(ptr);
    this.setMatrix(obj, [...l.m, x, y] as Matrix);
    P.FPDFPageObj_SetFillColor(obj, l.color[0], l.color[1], l.color[2], l.color[3]);
    if (l.mode > 0) P.FPDFTextObj_SetTextRenderMode(obj, l.mode);
    P.FPDFPage_InsertObject(page, obj);
  }
  private apply(s: PageState, doc: number, page: number): Set<number> {
    const a = this.analyse(s.src, s.index),
      { texts } = this.objects(page);
    this.glyphs.clear(); // font handles are only valid while their page is open
    const objs = new Map<number, ObjInfo>();
    if (Object.keys(s.lines).length) texts.forEach((ptr, i) => objs.set(i, this.describe(ptr, i)));
    const { glyphs, removed, missing } = this.layout(s, a, doc, objs);
    const same = (x: Look, y: Look) =>
      x.font === y.font &&
      x.size === y.size &&
      x.mode === y.mode &&
      x.m.every((v, i) => v === y.m[i]) &&
      x.color.every((v, i) => v === y.color[i]);
    // Letters are joined into one run only while the font's own spacing puts them exactly in place.
    glyphs.sort((p, q) => p.y - q.y || p.x - q.x);
    for (let i = 0; i < glyphs.length;) {
      const g = glyphs[i],
        len = Math.hypot(g.st.m[0], g.st.m[1]) || 1,
        ux = g.st.m[0] / len,
        uy = g.st.m[1] / len;
      if (g.ch === ' ' && !this.has(g.st.font, ' ')) {
        i++;
        continue;
      }
      let text = g.ch,
        w = this.width(g.st.font, g.ch, g.st.size) * len,
        j = i + 1;
      for (; j < glyphs.length; j++) {
        const h = glyphs[j];
        if (!same(g.st, h.st) || (h.ch === ' ' && !this.has(h.st.font, ' ')) || Math.hypot(h.x - g.x - ux * w, h.y - g.y - uy * w) > 0.008)
          break;
        text += h.ch;
        w += this.width(h.st.font, h.ch, h.st.size) * len;
      }
      if (text.trim()) this.addRun(doc, page, text, g.st, g.x, g.y);
      i = j;
    }
    for (const t of s.texts) {
      const base = this.fallback(doc, t.family, t.bold, t.italic);
      this.rows(base, t).forEach((row, i) => {
        if (!row.trim()) return;
        for (const ch of row) if (ch !== ' ' && !this.has(base, ch)) missing.add(ch);
        const [x, y] = at(t.m, 0, -i * t.size * 1.2);
        this.addRun(doc, page, row, { font: base, size: t.size, m: t.m.slice(0, 4) as Look['m'], color: [...t.color, 255], mode: 0 }, x, y);
      });
    }
    for (const im of s.images) this.addImage(doc, page, im);
    if (missing.size) this.substituted.set(s.id, [...missing].join(' '));
    else this.substituted.delete(s.id);
    return removed;
  }
  private addImage(doc: number, page: number, im: ImageItem) {
    const P = this.p,
      as = this.assets.get(im.assetId)!,
      obj = P.FPDFPageObj_NewImageObj(doc),
      ptr = this.put(as.bytes);
    const arr = this.malloc(4);
    this.view.setUint32(arr, page, true);
    const ok =
      as.kind === 'jpeg'
        ? P.EPDFImageObj_SetJpeg(arr, 1, obj, ptr, as.bytes.length)
        : P.EPDFImageObj_SetPng(arr, 1, obj, ptr, as.bytes.length);
    this.free(arr);
    this.free(ptr);
    if (!ok) throw new Error('image could not be added');
    this.setMatrix(obj, im.m);
    P.FPDFPage_InsertObject(page, obj);
  }

  /** Width of an added text box, for its on-screen handle. */
  async measure(s: PageState, t: TextItem): Promise<{ w: number; h: number }> {
    await this.prepare([s]);
    const doc = this.sources.get(s.src)!.doc,
      f = this.fallback(doc, t.family, t.bold, t.italic),
      rows = this.rows(f, t);
    return {
      w: t.wrap ?? Math.max(...rows.map((r) => Array.from(r).reduce((n, c) => n + this.width(f, c, t.size), 0)), t.size),
      h: rows.length * t.size * 1.2,
    };
  }

  // ---------- drawing ----------
  /** Breaks text into rows at its wrap width, keeping the line breaks the user typed. */
  private rows(font: number, t: TextItem): string[] {
    const long = (s: string) => Array.from(s).reduce((n, c) => n + this.width(font, c, t.size), 0);
    if (!t.wrap) return t.text.split('\n');
    const limit = t.wrap,
      out: string[] = [];
    for (const para of t.text.split('\n')) {
      let row = '';
      for (let word of para.split(' ')) {
        if (row && long(`${row} ${word}`) > limit) {
          out.push(row);
          row = '';
        }
        while (!row && word.length > 1 && long(word) > limit) {
          // a single word longer than the row
          let n = word.length - 1;
          while (n > 1 && long(word.slice(0, n)) > limit) n--;
          out.push(word.slice(0, n));
          word = word.slice(n);
        }
        row = row ? `${row} ${word}` : word;
      }
      out.push(row);
    }
    return out;
  }
  async rowsOf(s: PageState, t: TextItem): Promise<string[]> {
    await this.prepare([{ ...s, texts: [t] }]);
    return this.rows(this.fallback(this.sources.get(s.src)!.doc, t.family, t.bold, t.italic), t);
  }
  /** How far down the page anything is drawn, in points from the top. */
  async contentBottom(s: PageState): Promise<number> {
    const { lines, images, toView } = this.info(s),
      ends = [0];
    const low = (m: Matrix, ...pts: [number, number][]) => ends.push(...pts.map(([x, y]) => at(toView, ...at(m, x, y))[1]));
    for (const l of lines) if (s.lines[l.id]?.text !== '') low(l.box, [0, 0], [l.w, 0]);
    for (const i of [...images.filter((q) => !s.removedImages.includes(q.idx)), ...s.images]) low(i.m, [0, 0], [1, 0], [0, 1], [1, 1]);
    for (const t of s.texts) {
      const { h } = await this.measure(s, t);
      low(t.m, [0, t.size - h]);
    }
    return Math.max(...ends);
  }

  async render(s: PageState, scale: number): Promise<Bitmap> {
    await this.prepare([s]);
    return this.renderNow(s, scale);
  }
  private renderNow(s: PageState, scale: number): Bitmap {
    const doc = this.sources.get(s.src)!.doc,
      page = this.p.FPDF_LoadPage(doc, s.index);
    try {
      if (edited(s)) {
        const before = this.objects(page),
          removedObjs = this.apply(s, doc, page);
        for (const i of removedObjs) this.p.FPDFPageObj_SetIsActive(before.texts[i], false);
        for (const i of s.removedImages) this.p.FPDFPageObj_SetIsActive(before.images[i], false);
      }
      const bmp = this.paint(page, this.size(s), s.rot, scale);
      if (s.tone) {
        const gray = toTone(bmp.data, bmp.w, bmp.h, s.tone);
        for (let i = 0; i < gray.length; i++) bmp.data.fill(gray[i], i * 4, i * 4 + 3);
      }
      return bmp;
    } finally {
      this.p.FPDF_ClosePage(page);
    }
  }
  private paint(page: number, size: { w: number; h: number }, rot: number, scale: number): Bitmap {
    const P = this.p,
      w = Math.max(1, Math.round(size.w * scale)),
      h = Math.max(1, Math.round(size.h * scale));
    const bmp = P.FPDFBitmap_Create(w, h, 0);
    P.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
    P.FPDF_RenderPageBitmap(bmp, page, 0, 0, w, h, rot, 0x01 | 0x10); // annotations on, RGBA order
    const ptr = P.FPDFBitmap_GetBuffer(bmp),
      data = new Uint8ClampedArray(this.heap.slice(ptr, ptr + w * h * 4).buffer as ArrayBuffer);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    P.FPDFBitmap_Destroy(bmp);
    return { data, w, h };
  }

  // ---------- saving ----------
  private save(doc: number): Uint8Array {
    const P = this.p,
      w = P.PDFiumExt_OpenFileWriter();
    P.PDFiumExt_SaveAsCopy(doc, w);
    const n = P.PDFiumExt_GetFileWriterSize(w),
      ptr = this.malloc(n);
    P.PDFiumExt_GetFileWriterData(w, ptr, n);
    const out = this.heap.slice(ptr, ptr + n);
    this.free(ptr);
    P.PDFiumExt_CloseFileWriter(w);
    return out;
  }

  async export(pages: PageState[], mainSrc: string): Promise<ExportResult> {
    await this.prepare(pages);
    let bytes = await this.build(pages, mainSrc, new Set());
    let checks = this.check(bytes, pages);
    const bad = checks.filter((c) => !c.ok).map((c) => pages[c.page].id);
    if (bad.length) {
      // fall back to PDFium's own page writer for pages the precise route could not handle, keep it only if better
      const alt = await this.build(pages, mainSrc, new Set(bad)),
        altChecks = this.check(alt, pages);
      if (altChecks.reduce((n, c) => n + c.changed, 0) < checks.reduce((n, c) => n + c.changed, 0)) {
        bytes = alt;
        checks = altChecks;
      }
    }
    return { bytes, checks };
  }

  private async build(pages: PageState[], mainSrc: string, regen: Set<string>): Promise<Uint8Array> {
    const P = this.p,
      main = this.sources.get(mainSrc)!,
      { ptr, doc } = this.load(main.bytes, main.password);
    const removals: (Removal | null)[] = [];
    try {
      if (P.EPDF_IsEncrypted(doc)) P.EPDF_RemoveEncryption(doc);
      // Work on the opened document itself so bookmarks, links, forms and metadata survive.
      const used = new Set<number>(),
        order: number[] = [];
      for (const s of pages) {
        if (s.src === mainSrc && !used.has(s.index)) {
          used.add(s.index);
          order.push(s.index);
          continue;
        }
        const idx = P.FPDF_GetPageCount(doc),
          q = this.malloc(4);
        this.view.setInt32(q, s.index, true);
        P.FPDF_ImportPagesByIndex(doc, this.sources.get(s.src)!.doc, q, 1, idx);
        this.free(q);
        order.push(idx);
      }
      const total = P.FPDF_GetPageCount(doc);
      if (order.some((v, i) => v !== i)) {
        const q = this.malloc(order.length * 4);
        order.forEach((v, i) => this.view.setInt32(q + i * 4, v, true));
        if (!P.FPDF_MovePages(doc, q, order.length, 0)) throw new Error('pages could not be reordered');
        this.free(q);
      }
      for (let i = total - 1; i >= order.length; i--) P.FPDFPage_Delete(doc, i);
      this.dropFonts(doc);
      pages.forEach((s, i) => {
        removals.push(null);
        if (s.tone || (!edited(s) && !s.rot)) return; // converted pages are replaced as a whole below
        const page = P.FPDF_LoadPage(doc, i);
        if (edited(s)) {
          const before = this.objects(page),
            info = before.texts.map((t, k) => this.describe(t, k));
          const removedObjs = this.apply(s, doc, page);
          if (regen.has(s.id)) {
            for (const k of removedObjs) P.FPDFPage_RemoveObject(page, before.texts[k]);
            for (const k of s.removedImages) P.FPDFPage_RemoveObject(page, before.images[k]);
          } else if (removedObjs.size || s.removedImages.length) {
            const text = new Map<number, number>();
            for (const k of removedObjs) {
              const a = info[k],
                b = info[k + 1],
                len = Math.hypot(a.m[0], a.m[1]) || 1;
              text.set(k, b ? (-1000 * ((b.m[4] - a.m[4]) * a.m[0] + (b.m[5] - a.m[5]) * a.m[1])) / (len * len * a.size) : 0);
            }
            removals[i] = { text, images: new Set(s.removedImages), textCount: before.texts.length };
          }
          if (!P.FPDFPage_GenerateContent(page)) throw new Error('page could not be written');
        }
        if (s.rot) P.FPDFPage_SetRotation(page, (P.FPDFPage_GetRotation(page) + s.rot) % 4);
        P.FPDF_ClosePage(page);
      });
      const out = this.save(doc);
      const toned = pages.map((s) => (s.tone ? () => this.printPage(s) : null));
      return removals.some((r) => r) || toned.some((t) => t) || this.fonts.size ? await cut(out, removals, toned) : out;
    } finally {
      this.dropFonts(doc);
      P.FPDF_CloseDocument(doc);
      this.free(ptr);
      this.glyphs.clear();
    }
  }
  /** A converted page at printer sharpness, as true 8-bit gray, or 1 bit per pixel for black and white. */
  private async printPage(s: PageState): Promise<PrintPage> {
    const { w: pw, h: ph } = this.size(s),
      scale = Math.min(300 / 72, Math.sqrt(MAX_PRINT_PIXELS / (pw * ph)));
    const { data, w, h } = this.renderNow({ ...s, tone: undefined }, scale),
      gray = toTone(data, w, h, s.tone!);
    if (s.tone === 'mono') return { pw, ph, w, h, bits: 1, data: packBits(gray, w, h) };
    return { pw, ph, w, h, bits: 8, data: gray, jpeg: await this.jpeg?.(gray, w, h) };
  }
  private dropFonts(doc: number) {
    for (const [k, f] of this.fonts)
      if (k.startsWith(`${doc}/`)) {
        this.p.FPDFFont_Close(f);
        this.fonts.delete(k);
      }
  }

  /** Re-opens the finished file and compares each edited page, pixel by pixel, with what the user saw on screen. */
  private check(bytes: Uint8Array, pages: PageState[]): PageCheck[] {
    const { ptr, doc } = this.load(bytes, ''),
      out: PageCheck[] = [],
      scale = 2;
    pages.forEach((s, i) => {
      if (!edited(s) || s.tone) return;
      const page = this.p.FPDF_LoadPage(doc, i),
        size = this.size(s);
      const got = this.paint(page, size, 0, scale);
      this.p.FPDF_ClosePage(page);
      const shown = this.renderNow(s, scale);
      let changed = 0;
      for (let k = 0; k < got.data.length; k += 4) {
        if (!near(got.data, shown.data, k)) changed++;
      }
      out.push({ page: i, changed, ok: changed === 0 });
    });
    this.p.FPDF_CloseDocument(doc);
    this.free(ptr);
    return out;
  }
}

const near = (a: Uint8ClampedArray, b: Uint8ClampedArray, k: number) =>
  Math.abs(a[k] - b[k]) <= 2 && Math.abs(a[k + 1] - b[k + 1]) <= 2 && Math.abs(a[k + 2] - b[k + 2]) <= 2;
export const edited = (s: PageState) => !!(Object.keys(s.lines).length || s.texts.length || s.images.length || s.removedImages.length);
export const fontFileName = (f: Family, b: boolean, i: boolean) =>
  `Liberation${{ sans: 'Sans', serif: 'Serif', mono: 'Mono' }[f]}-${b ? (i ? 'BoldItalic' : 'Bold') : i ? 'Italic' : 'Regular'}.ttf`;

/** Final step: take the removed operators out of the saved file, touching only those pages' content. */
async function cut(bytes: Uint8Array, removals: (Removal | null)[], toned: ((() => Promise<PrintPage>) | null)[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false }),
    ctx = pdf.context;
  removals.forEach((r, i) => {
    if (!r) return;
    const node = pdf.getPage(i).node,
      contents = node.lookup(PDFName.of('Contents'));
    const list = contents instanceof PDFArray ? contents.asArray().map((c) => ctx.lookup(c)) : [contents];
    const parts: Uint8Array[] = [],
      nl = new Uint8Array([10]);
    for (const st of list)
      if (st instanceof PDFStream) parts.push(st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getContents(), nl);
    const xo = node.Resources()?.lookup(PDFName.of('XObject'));
    const isImage = (name: string) => {
      const x = xo instanceof PDFDict ? xo.lookup(PDFName.of(decodeName(name))) : undefined;
      return x instanceof PDFStream && x.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Image');
    };
    node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(removeOperators(concat(parts), r, isImage))));
  });
  for (const [i, make] of toned.entries()) if (make) replacePage(pdf, i, await make());
  sweep(pdf);
  // Added fonts are written raw by PDFium; compress them.
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (o instanceof PDFRawStream && !o.dict.has(PDFName.of('Filter')) && o.contents.length > 4096) {
      const s = ctx.flateStream(o.contents);
      for (const [k, v] of o.dict.entries()) if (k !== PDFName.of('Length')) s.dict.set(k, v);
      ctx.assign(ref as PDFRef, s);
    }
  }
  return pdf.save({ useObjectStreams: true, updateFieldAppearances: false } as never);
}
const decodeName = (s: string) => s.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

/** Swaps everything on a page for one picture of it. */
function replacePage(pdf: PDFDocument, index: number, p: PrintPage) {
  const ctx = pdf.context,
    node = pdf.getPage(index).node,
    common = { Type: 'XObject', Subtype: 'Image', Width: p.w, Height: p.h };
  let image: PDFStream = ctx.flateStream(p.bits === 1 ? p.data : upRows(p.data, p.w, p.h), {
    ...common,
    ColorSpace: 'DeviceGray',
    BitsPerComponent: p.bits,
    ...(p.bits === 8 ? { DecodeParms: { Predictor: 15, Colors: 1, BitsPerComponent: 8, Columns: p.w } } : {}),
  });
  // Photos are far smaller as JPEG; drawings and text are smaller, and exact, as they are.
  if (p.jpeg && p.jpeg.length < image.getContentsSize() * 0.5)
    image = ctx.stream(p.jpeg, { ...common, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' });
  for (const key of ['CropBox', 'BleedBox', 'TrimBox', 'ArtBox', 'Annots', 'StructParents', 'Group']) node.delete(PDFName.of(key));
  node.set(PDFName.of('MediaBox'), ctx.obj([0, 0, p.pw, p.ph]));
  node.set(PDFName.of('CropBox'), ctx.obj([0, 0, p.pw, p.ph]));
  node.set(PDFName.of('Rotate'), ctx.obj(0));
  node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Page: ctx.register(image) } }));
  node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(`q ${p.pw} 0 0 ${p.ph} 0 0 cm /Page Do Q`)));
}
/** PNG "up" filter: stores each row as its difference from the one above, which packs far better. */
function upRows(gray: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array((w + 1) * h);
  for (let y = 0, i = 0, o = 0; y < h; y++) {
    out[o++] = 2;
    for (let x = 0; x < w; x++, i++) out[o++] = y ? gray[i] - gray[i - w] : gray[i];
  }
  return out;
}
/** Drops everything the finished file no longer refers to, so removed content is really gone. */
function sweep(pdf: PDFDocument) {
  const ctx = pdf.context,
    seen = new Set<string>(),
    todo: unknown[] = Object.values(ctx.trailerInfo);
  while (todo.length) {
    const o = todo.pop();
    if (o instanceof PDFRef) {
      if (seen.has(o.toString())) continue;
      seen.add(o.toString());
      todo.push(ctx.lookup(o));
    } else if (o instanceof PDFStream) todo.push(o.dict);
    else if (o instanceof PDFDict) todo.push(...o.values());
    else if (o instanceof PDFArray) todo.push(...o.asArray());
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.toString())) ctx.delete(ref);
}
