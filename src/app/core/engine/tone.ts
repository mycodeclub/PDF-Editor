/**
 * Turns a page into black and white for printing.
 *
 * Plain gray keeps brightness only, so coloured panels print as gray blocks and yellow or pale text nearly vanishes.
 * "Clear" looks at the page the way a reader does: large flat areas are background, everything on them is content.
 * The paper turns white, panels turn into a light tint with an outline, and content is darkened by how much it
 * stands out from what is behind it in any colour, not just in brightness.
 */
export type Tone = 'gray' | 'clear' | 'mono';

/** Neighbouring pixels this close in colour belong to the same area, which also follows soft gradients. */
const STEP = 7;
/** An area must cover this share of the page to count as background. */
const MIN_AREA = 0.002;
/** Smaller pale areas can be background too: a highlighter mark, or a white label with words on it. */
const MIN_PATCH = 0.0002;
const PALE = 185;
const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** `rgba` is the drawn page. Returns one byte per pixel: 0 is black, 255 is white. */
export function toTone(rgba: Uint8ClampedArray, w: number, h: number, tone: Tone): Uint8Array {
  if (tone === 'gray') {
    const out = new Uint8Array(w * h);
    for (let i = 0, k = 0; i < out.length; i++, k += 4) out[i] = lum(rgba[k], rgba[k + 1], rgba[k + 2]) + 0.5;
    return out;
  }
  const out = clear(rgba, w, h);
  if (tone === 'mono') for (let i = 0; i < out.length; i++) out[i] = out[i] < 150 ? 0 : 255;
  return out;
}

function clear(px: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const n = w * h,
    area = label(px, w, h),
    size = new Int32Array(n);
  for (let i = 0; i < n; i++) size[area[i]]++;
  // The area that touches most of the page edge is the paper.
  const edge = new Map<number, number>();
  const touch = (i: number) => edge.set(area[i], (edge.get(area[i]) ?? 0) + 1);
  for (let x = 0; x < w; x++) {
    touch(x);
    touch(n - w + x);
  }
  for (let y = 0; y < h; y++) {
    touch(y * w);
    touch(y * w + w - 1);
  }
  const paper = [...edge].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const patches = findPatches(px, w, h, area, size);
  const edges = countEdges(area, w, h),
    thin = Math.max(4, h * 0.005);
  // A long thick line can cover as much paper as a panel, so size alone is not enough: panels are also deep.
  const isBack = (i: number) => {
    const a = area[i],
      s = size[a];
    return s >= n * 0.05 || (s >= n * MIN_AREA && (2 * s) / edges[a] >= thin) || patches.has(a);
  };
  let covered = 0;
  for (let i = 0; i < n; i++) if (isBack(i)) covered++;
  if (covered < n * 0.25) return levels(px, w, h); // a scan or a photo: no flat areas to work from

  const from = nearest(n, w, h, isBack),
    out = new Uint8Array(n);
  for (let i = 0, k = 0; i < n; i++, k += 4) {
    const b = from[i] * 4,
      home = area[from[i]];
    const back = home === paper ? 255 : 255 - 0.2 * (255 - lum(px[b], px[b + 1], px[b + 2]));
    if (from[i] === i) {
      // Outline a panel where it meets another area directly.
      const right = (i + 1) % w ? area[from[i + 1]] : home,
        below = i + w < n ? area[from[i + w]] : home;
      out[i] = right !== home || below !== home ? 120 : back;
      continue;
    }
    const dr = Math.abs(px[k] - px[b]),
      dg = Math.abs(px[k + 1] - px[b + 1]),
      db = Math.abs(px[k + 2] - px[b + 2]);
    const stands = Math.min(1, (0.75 * Math.max(dr, dg, db) + 0.4 * lum(dr, dg, db)) / 255);
    out[i] = back * (1 - stands);
  }
  return out;
}

/** Length of each area's outline. Twice the size divided by this is how deep the area is on average. */
function countEdges(area: Int32Array, w: number, h: number): Int32Array {
  const edges = new Int32Array(area.length);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      if (x + 1 < w && area[i] !== area[i + 1]) {
        edges[area[i]]++;
        edges[area[i + 1]]++;
      }
      if (y + 1 < h && area[i] !== area[i + w]) {
        edges[area[i]]++;
        edges[area[i + w]]++;
      }
    }
  return edges;
}

/**
 * Tells pale patches apart from pale letters. Treating a patch as content would bury the words on it in black;
 * treating a white letter on a dark title as background would erase it.
 */
function findPatches(px: Uint8ClampedArray, w: number, h: number, area: Int32Array, size: Int32Array): Set<number> {
  const n = w * h,
    found = new Map<number, { x0: number; x1: number; y0: number; y1: number }>();
  for (let i = 0; i < n; i++) {
    const a = area[i];
    if (size[a] < n * MIN_PATCH || size[a] >= n * 0.05) continue;
    const x = i % w,
      y = (i / w) | 0,
      b = found.get(a);
    if (!b) found.set(a, { x0: x, x1: x, y0: y, y1: y });
    else {
      b.x0 = Math.min(b.x0, x);
      b.x1 = Math.max(b.x1, x);
      b.y1 = y;
    }
  }
  const bright = (i: number) => lum(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]),
    out = new Set<number>();
  for (const [a, b] of found) {
    if (bright(a) < PALE) continue;
    const bw = b.x1 - b.x0 + 1,
      bh = b.y1 - b.y0 + 1,
      solid = size[a] / (bw * bh);
    if (bh < Math.max(4, h * 0.008) || solid < 0.55) continue; // letters are thin and full of gaps, patches are not
    const label = bw > 2.2 * bh;
    // `a` is the area's topmost pixel, so just above it is whatever surrounds it.
    const above = Math.max(0, b.y0 - Math.ceil(h * 0.004)) * w + (a % w);
    if (label || bright(above) > bright(a) + 4) out.add(a);
  }
  return out;
}

/** Joins neighbouring pixels of nearly the same colour. Returns the root pixel of each pixel's area. */
function label(px: Uint8ClampedArray, w: number, h: number): Int32Array {
  const root = new Int32Array(w * h);
  const find = (i: number) => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  const close = (a: number, b: number) =>
    Math.abs(px[a * 4] - px[b * 4]) <= STEP &&
    Math.abs(px[a * 4 + 1] - px[b * 4 + 1]) <= STEP &&
    Math.abs(px[a * 4 + 2] - px[b * 4 + 2]) <= STEP;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      root[i] = i;
      if (x && close(i, i - 1)) root[i] = find(i - 1);
      if (y && close(i, i - w)) {
        const a = find(i),
          b = find(i - w);
        if (a !== b) root[Math.max(a, b)] = Math.min(a, b);
      }
    }
  for (let i = 0; i < root.length; i++) root[i] = find(i);
  return root;
}

/** For every pixel, the closest background pixel (two-pass distance transform). */
function nearest(n: number, w: number, h: number, isBack: (i: number) => boolean): Int32Array {
  const from = new Int32Array(n),
    dist = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const b = isBack(i);
    from[i] = i;
    dist[i] = b ? 0 : 1 << 28;
  }
  const look = (i: number, j: number, cost: number) => {
    if (dist[j] + cost < dist[i]) {
      dist[i] = dist[j] + cost;
      from[i] = from[j];
    }
  };
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      if (x) look(i, i - 1, 3);
      if (y) {
        look(i, i - w, 3);
        if (x) look(i, i - w - 1, 4);
        if (x < w - 1) look(i, i - w + 1, 4);
      }
    }
  for (let y = h - 1, i = n - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--, i--) {
      if (x < w - 1) look(i, i + 1, 3);
      if (y < h - 1) {
        look(i, i + w, 3);
        if (x < w - 1) look(i, i + w + 1, 4);
        if (x) look(i, i + w - 1, 4);
      }
    }
  return from;
}

/** Scans: stretch so that the paper becomes white and the ink black. */
function levels(px: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = toTone(px, w, h, 'gray'),
    count = new Int32Array(256);
  for (const v of out) count[v]++;
  const at = (share: number) => {
    let sum = 0,
      v = 0;
    while (v < 255 && (sum += count[v]) < share * out.length) v++;
    return v;
  };
  const dark = at(0.02),
    light = Math.max(at(0.75) - 8, dark + 40);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(255, ((out[i] - dark) * 255) / (light - dark)));
  return out;
}

/** Share of the page a printer would cover with black, 0 to 100. */
export function inkCoverage(gray: Uint8Array): number {
  let sum = 0;
  for (const v of gray) sum += 255 - v;
  return (100 * sum) / (255 * gray.length);
}

/** Every eight pixels into one byte, most significant bit first, as PDF expects. */
export function packBits(gray: Uint8Array, w: number, h: number): Uint8Array {
  const row = (w + 7) >> 3,
    out = new Uint8Array(row * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (gray[i] >= 128) out[y * row + (x >> 3)] |= 128 >> (x & 7);
  return out;
}
