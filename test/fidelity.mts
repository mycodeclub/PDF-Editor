import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { PdfEngine } from '../src/app/core/engine/engine';
import type { PageState } from '../src/app/core/engine/model';
const e = new PdfEngine(
  async () => {
    const b = readFileSync('public/pdfium.wasm');
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;
  },
  (n) => new Uint8Array(readFileSync('public/fonts/' + n)),
);
await e.start();
mkdirSync('/tmp/out', { recursive: true });
let failed = 0;
const plain = { style: {}, anchor: 'left' as const, fit: false };
for (const f of readdirSync('test/pdfs')) {
  const { src, pages } = e.open(new Uint8Array(readFileSync('test/pdfs/' + f)));
  const lines = e.info(pages[0]).lines;
  if (process.argv[2])
    console.log(
      f,
      lines.map((l) => `${l.id}:${l.text}${l.locked ? '[' + l.locked + ']' : ''}<${l.fontName} ${l.size}>`),
    );
  let bad = 0,
    n = 0;
  const subs = new Set<string>();
  // Edit every line, one at a time, in three ways; each finished file must match the preview outside and inside the edit.
  for (const l of lines) {
    if (l.locked || l.fontName === 'CMEX10') continue; // tall maths symbols overflow the test band
    if (l.text.length > 12 && Math.abs(l.box[1]) < 0.01 && !e.info(pages[0]).toView[1]) {
      // letters before the edit must not move
      const st = { ...pages[0], lines: { [l.id]: { ...plain, text: l.text.slice(0, -1) } } },
        A = await e.render(st, 2),
        B = await e.render(pages[0], 2);
      const v = e.info(pages[0]).toView,
        x0 = 2 * (v[0] * l.box[4] + v[4]),
        y1 = 2 * (v[3] * l.box[5] + v[5]);
      let d = 0;
      for (let y = Math.floor(y1 - 2 * l.h); y < y1; y++)
        for (let x = Math.floor(x0); x < x0 + 2 * l.w - 4 * l.size; x++) {
          const i = 4 * (y * A.w + x);
          if (Math.abs(A.data[i] - B.data[i]) > 2) d++;
        }
      if (d) {
        bad++;
        console.log('  PREFIX MOVED', f, l.text.slice(0, 30), d);
      }
    }
    const mid = Math.floor(l.text.length / 2);
    for (const [k, ed] of Object.entries({
      same: { ...plain, text: l.text },
      insert: { ...plain, text: l.text.slice(0, mid) + 'ZQ7' + l.text.slice(mid) },
      remove: { ...plain, text: '' },
      bold: { ...plain, text: l.text, style: { bold: true, color: [200, 0, 0] as [number, number, number] } },
      fit: { text: l.text + ' extra words here', style: {}, anchor: 'right' as const, fit: true },
    })) {
      const s: PageState = { ...pages[0], lines: { [l.id]: ed } };
      const r = await e.export([s, ...pages.slice(1)], src);
      n++;
      if (!r.checks[0].ok) {
        bad++;
        console.log('  DIFF', f, k, l.text.slice(0, 30), r.checks[0].changed);
      }
      // independent check: rows of the page away from this line must equal the untouched original
      const back = e.open(r.bytes),
        a = await e.render(back.pages[0], 2),
        b = await e.render(pages[0], 2);
      const v = e.info(pages[0]).toView,
        y = v[1] * l.box[4] + v[3] * l.box[5] + v[5];
      if (Math.abs(l.box[1]) < 0.01) {
        let d = 0;
        for (let i = 0; i < a.data.length; i += 4) {
          const row = Math.floor(i / 4 / a.w) / 2;
          if (row > y - l.h * 1.3 && row < y + l.h * 0.4) continue;
          if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) d++;
        }
        if (d) {
          bad++;
          console.log('  LEAK', f, k, l.text.slice(0, 30), d);
        }
      }
      if (
        k === 'remove' &&
        e.info(back.pages[0]).lines.some((q) => q.text === l.text) &&
        lines.filter((q) => q.text === l.text).length < 2
      ) {
        bad++;
        console.log('  STILL THERE', l.text);
      }
      if (k === 'insert') {
        writeFileSync(`/tmp/out/${f}-${l.id}.pdf`, r.bytes);
        (e.substituted.get(s.id) ?? '').split(' ').forEach((c) => c && subs.add(c));
        if (!e.info(back.pages[0]).lines.some((q) => q.text.replace(/ /g, '').includes('ZQ7'))) {
          console.log('  INSERT UNREADABLE', f, l.text, l.fontName);
        }
      }
    }
  }
  failed += bad;
  console.log(f, 'pages', pages.length, 'edits', n, 'failures', bad, 'substituted', [...subs].join(''));
}
process.exit(failed ? 1 : 0);
