/**
 * Removes chosen text or image operators from a PDF content stream and leaves every other byte as it was.
 * This is what keeps the rest of the page identical: nothing is re-generated, only the edited operators go.
 */
interface Tok {
  t: 'num' | 'str' | 'other' | 'arr' | 'name' | 'dict';
  s: number;
  e: number;
  kids?: Tok[];
}
interface Op {
  name: string;
  args: Tok[];
  s: number;
  e: number;
}

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));

export function* operators(b: Uint8Array): Generator<Op> {
  let i = 0;
  const skip = () => {
    for (; i < b.length; i++) {
      if (b[i] === 37) {
        while (i < b.length && b[i] !== 10 && b[i] !== 13) i++;
      } else if (!WS.has(b[i])) return;
    }
  };
  const word = () => {
    while (i < b.length && !WS.has(b[i]) && !DELIM.has(b[i])) i++;
  };
  const text = (s: number, e: number) => {
    let r = '';
    for (let k = s; k < e; k++) r += String.fromCharCode(b[k]);
    return r;
  };
  const operand = (): Tok | null => {
    const s = i,
      c = b[i];
    if (c === 40) {
      let depth = 0;
      for (; i < b.length; i++) {
        if (b[i] === 92) i++;
        else if (b[i] === 40) depth++;
        else if (b[i] === 41 && --depth === 0) {
          i++;
          break;
        }
      }
      return { t: 'str', s, e: i };
    }
    if (c === 60 && b[i + 1] !== 60) {
      while (i < b.length && b[i] !== 62) i++;
      i++;
      return { t: 'str', s, e: i };
    }
    if (c === 60 || c === 91) {
      const dict = c === 60,
        kids: Tok[] = [];
      i += dict ? 2 : 1;
      for (;;) {
        skip();
        if (i >= b.length) break;
        if (dict ? b[i] === 62 : b[i] === 93) {
          i += dict ? 2 : 1;
          break;
        }
        const before = i,
          k = operand();
        if (k) kids.push(k);
        else {
          word();
          if (i === before) i++;
        }
      }
      return { t: dict ? 'dict' : 'arr', s, e: i, kids };
    }
    if (c === 47) {
      i++;
      word();
      return { t: 'name', s, e: i };
    }
    if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) {
      word();
      return { t: 'num', s, e: i };
    }
    return null;
  };
  let args: Tok[] = [];
  while (true) {
    skip();
    if (i >= b.length) return;
    const s = i,
      a = operand();
    if (a) {
      args.push(a);
      continue;
    }
    word();
    if (i === s) {
      i++;
      continue;
    }
    const name = text(s, i);
    if (name === 'true' || name === 'false' || name === 'null') {
      args.push({ t: 'other', s, e: i });
      continue;
    }
    if (name === 'BI') {
      // Inline image: skip its dictionary, then the raw data up to a free-standing EI.
      while (i < b.length && !(b[i] === 73 && b[i + 1] === 68 && WS.has(b[i - 1]) && WS.has(b[i + 2]))) i++;
      i += 3;
      while (
        i < b.length &&
        !(b[i] === 69 && b[i + 1] === 73 && WS.has(b[i - 1]) && (i + 2 >= b.length || WS.has(b[i + 2])) && looksLikeText(b, i + 2))
      )
        i++;
      i += 2;
    }
    yield { name, args, s: args.length ? args[0].s : s, e: i };
    args = [];
  }
}
const looksLikeText = (b: Uint8Array, i: number) => {
  for (let k = i; k < Math.min(i + 12, b.length); k++) if (b[k] > 126 || (b[k] < 32 && !WS.has(b[k]))) return false;
  return true;
};

export interface Removal {
  /** text object number -> distance to the next text object, in thousandths of the font size */
  text: Map<number, number>;
  images: Set<number>;
  textCount: number;
}

export function removeOperators(b: Uint8Array, r: Removal, isImage: (name: string) => boolean): Uint8Array {
  const dec = (t: Tok) => {
    let s = '';
    for (let k = t.s; k < t.e; k++) s += String.fromCharCode(b[k]);
    return s;
  };
  const cuts: { s: number; e: number; put: string; from?: number }[] = [];
  let shows = 0,
    imgs = 0;
  let pending: { cut: (typeof cuts)[number]; pre: string; n: number } | null = null;
  const settle = (adjust: number | null) => {
    if (pending) pending.cut.put = `${pending.pre}[${(adjust === null ? 0 : pending.n - adjust).toFixed(3)}] TJ`;
    pending = null;
  };
  for (const op of operators(b)) {
    const n = op.name;
    if (n === 'Tj' || n === 'TJ' || n === "'" || n === '"') {
      const last = op.args[op.args.length - 1];
      if (!last) continue;
      const strs = last.t === 'arr' ? last.kids!.filter((k) => k.t === 'str') : [last];
      const empty = last.t === 'arr' ? !strs.length : strs[0].e - strs[0].s <= 2;
      if (n === "'" || n === '"') settle(null);
      if (empty) continue;
      let lead = 0;
      if (last.t === 'arr')
        for (const k of last.kids!) {
          if (k.t !== 'num') break;
          lead += parseFloat(dec(k));
        }
      settle(lead);
      const idx = shows++;
      if (idx < r.textCount && r.text.has(idx)) {
        const pre = n === "'" ? 'T* ' : n === '"' ? `${dec(op.args[0])} Tw ${dec(op.args[1])} Tc T* ` : '';
        const cut = { s: op.s, e: op.e, put: '' };
        cuts.push(cut);
        pending = { cut, pre, n: lead + r.text.get(idx)! };
      }
    } else if (n === 'Tm' || n === 'Td' || n === 'TD' || n === 'T*' || n === 'ET' || n === 'BT') settle(null);
    else if (n === 'BI' || (n === 'Do' && op.args[0] && isImage(dec(op.args[0]).slice(1)))) {
      if (r.images.has(imgs++)) cuts.push({ s: op.s, e: op.e, put: '' });
    }
  }
  settle(null);
  if (shows < r.textCount) throw new Error(`text operators ${shows} < objects ${r.textCount}`);
  const parts: Uint8Array[] = [];
  let p = 0;
  const enc = new TextEncoder();
  for (const c of cuts) {
    parts.push(b.subarray(p, c.s), enc.encode(c.put));
    p = c.e;
  }
  parts.push(b.subarray(p));
  return concat(parts);
}
export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, x) => a + x.length, 0));
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}
