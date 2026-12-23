import type { Bitmap } from '../../../core/engine/engine';

/** An area of the page the visitor edited, in pixels. */
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PageDiff {
  /** Pixels that differ from the original. */
  changed: number;
  /** Of those, how many lie outside every edited area. */
  outside: number;
  /** Share of each horizontal strip that changed, from the top of the page down, 0 to 100. */
  strips: number[];
  mask: Uint8Array;
}

/** Compares two drawings of the same page. `bottom` is how much of the page height the strips cover. */
export function comparePages(before: Bitmap, after: Bitmap, edited: Area[], strips: number, bottom = 1): PageDiff {
  const { w, h } = before,
    mask = new Uint8Array(w * h),
    rows = new Array<number>(strips).fill(0);
  const a = new Uint32Array(before.data.buffer),
    b = new Uint32Array(after.data.buffer),
    covered = h * bottom;
  let changed = 0,
    outside = 0;
  for (let y = 0, i = 0; y < h; y++) {
    let inRow = 0;
    for (let x = 0; x < w; x++, i++) {
      if (a[i] === b[i]) continue;
      mask[i] = 1;
      inRow++;
      if (!edited.some((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h)) outside++;
    }
    changed += inRow;
    if (y < covered) rows[Math.floor((y / covered) * strips)] += inRow;
  }
  const size = (w * covered) / strips;
  return { changed, outside, strips: rows.map((n) => (100 * n) / size), mask };
}
